import { identifyMember } from "@refref/api-contracts/v1";
import { schema } from "@refref/coredb";
import { referralIdentifierSchema } from "@refref/types";
import { and, eq, gte, isNull, sql } from "drizzle-orm";
import { factParties, type Participant } from "./participants.js";
import { enrollAtSignup } from "./signup-enrollment.js";
import {
  fail,
  operation,
  principalRef,
  ReferralError,
  type Principal,
  type Transaction,
} from "./service.js";

/**
 * The handle of the Project, without a lock, and whether it is open (has no
 * identification). Undefined for an unknown handle or one of another Project.
 */
export async function findHandle(
  tx: Transaction,
  projectId: string,
  handleId: string,
) {
  const [handle] = await tx
    .select({
      id: schema.handle.id,
      replacesHandleId: schema.handle.replacesHandleId,
      identificationId: schema.identification.id,
    })
    .from(schema.handle)
    .leftJoin(
      schema.identification,
      and(
        eq(schema.identification.projectId, schema.handle.projectId),
        eq(schema.identification.handleId, schema.handle.id),
      ),
    )
    .where(
      and(
        eq(schema.handle.projectId, projectId),
        eq(schema.handle.id, handleId),
      ),
    );
  return (
    handle && {
      id: handle.id,
      replacesHandleId: handle.replacesHandleId,
      open: handle.identificationId === null,
    }
  );
}

/**
 * Lock rule R5: locks the handle of the Project `FOR UPDATE`, then reads its
 * identification, so an attach and an identification of one handle run one
 * after the other. Undefined for an unknown handle or one of another Project.
 */
export async function lockHandle(
  tx: Transaction,
  projectId: string,
  handleId: string,
) {
  const [handle] = await tx
    .select({ id: schema.handle.id })
    .from(schema.handle)
    .where(
      and(
        eq(schema.handle.projectId, projectId),
        eq(schema.handle.id, handleId),
      ),
    )
    .for("update");
  if (!handle) return undefined;
  const [identification] = await tx
    .select()
    .from(schema.identification)
    .where(
      and(
        eq(schema.identification.projectId, projectId),
        eq(schema.identification.handleId, handle.id),
      ),
    );
  return { id: handle.id, identification };
}

type Identification = typeof schema.identification.$inferSelect;
type Reference = typeof schema.reference.$inferSelect;

/**
 * The participant of an identification: its own, or the participant to which
 * its reference resolved. Null while the reference is unresolved.
 */
async function identifiedParticipant(
  tx: Transaction,
  identification: Identification,
) {
  if (identification.referenceId === null) return identification.participantId;
  const [reference] = await tx
    .select({ participantId: schema.reference.participantId })
    .from(schema.reference)
    .where(
      and(
        eq(schema.reference.projectId, identification.projectId),
        eq(schema.reference.id, identification.referenceId),
      ),
    );
  return reference?.participantId ?? null;
}

/** The clock leeway of `observedAt`, as in token checks. */
const clockAllowance = "5 minutes";

/**
 * Inserts the identification of an open handle that the caller locked.
 * The identity moment is `observedAt`, or the receipt when `observedAt` is
 * later or missing. The receipt is the time of the insert, after the locks of
 * the caller (`statement_timestamp()`, the column default), as for a fact: the
 * receipts of one participant follow the order of its writes, so a fact
 * counts exactly the identifications that exist when it is recorded. An
 * identification wakes no fact.
 *
 * The caller's clock is not the database clock: an `observedAt` up to
 * `clockAllowance` after the receipt is a clock that runs ahead, and a later
 * one is an error.
 */
async function insertIdentification(
  tx: Transaction,
  principal: Principal,
  projectId: string,
  handleId: string,
  target: { participantId: string } | { referenceId: string },
  observedAt?: string,
) {
  if (observedAt) {
    const [clock] = await tx.execute<{ future: boolean }>(
      sql`SELECT ${observedAt}::timestamptz > statement_timestamp() + ${clockAllowance}::interval AS future`,
    );
    if (clock?.future)
      fail(
        "invalid",
        `observedAt is more than ${clockAllowance} after the receipt.`,
      );
  }
  const [created] = await tx
    .insert(schema.identification)
    .values({
      projectId,
      handleId,
      ...target,
      identifiedAt: observedAt
        ? sql`least(${observedAt}::timestamptz, statement_timestamp())`
        : sql`statement_timestamp()`,
      principal: principalRef(principal),
    })
    .returning();
  if (!created) throw new Error("Identification insert returned no row.");
  return created;
}

/**
 * Identifies a handle to `party`: "this browser belongs to
 * the participant". The caller holds the party lock; this locks the
 * handle next, so a capture of the same handle attaches its click first
 * or sees the identification. A handle is identified once: the same
 * participant again, directly or through a reference resolved to it, returns
 * the first identification, and another target gets `conflict`.
 */
export async function identifyParty(
  tx: Transaction,
  principal: Principal,
  party: Participant,
  input: { handle: string; observedAt?: string },
) {
  const { projectId } = party;
  const handle = await lockHandle(tx, projectId, input.handle);
  if (!handle) fail("not_found", "Handle not found.");
  const existing = handle.identification;
  if (existing) {
    if ((await identifiedParticipant(tx, existing)) !== party.id)
      fail("conflict", "The handle is already identified.");
    return existing;
  }
  return insertIdentification(
    tx,
    principal,
    projectId,
    handle.id,
    { participantId: party.id },
    input.observedAt,
  );
}

/**
 * The reference of the key in the Project, locked `FOR UPDATE`: the last lock
 * of an identification or a resolve. A call that names an unknown key
 * creates its reference, which `resolveTo` resolves at once; the row is kept,
 * so a key is never used again. The expiry of a new reference is after the
 * receipt and at most 90 days after it; the default is 24 hours after it.
 */
async function lockReference(
  tx: Transaction,
  projectId: string,
  input: { key: string; expiresAt?: string },
  resolveTo?: string,
) {
  const select = () =>
    tx
      .select()
      .from(schema.reference)
      .where(
        and(
          eq(schema.reference.projectId, projectId),
          eq(schema.reference.key, input.key),
        ),
      )
      .for("update");
  const [found] = await select();
  if (found) return found;
  if (input.expiresAt) {
    const [bound] = await tx.execute<{ valid: boolean }>(
      sql`SELECT ${input.expiresAt}::timestamptz > statement_timestamp() AND ${input.expiresAt}::timestamptz <= statement_timestamp() + interval '90 days' AS valid`,
    );
    if (!bound?.valid)
      fail(
        "invalid",
        "expiresAt is after the receipt and at most 90 days after it.",
      );
  }
  const [created] = await tx
    .insert(schema.reference)
    .values({
      projectId,
      key: input.key,
      expiresAt: input.expiresAt
        ? new Date(input.expiresAt)
        : sql`statement_timestamp() + interval '24 hours'`,
      ...(resolveTo && {
        participantId: resolveTo,
        resolvedAt: sql`statement_timestamp()`,
      }),
    })
    .onConflictDoNothing({
      target: [schema.reference.projectId, schema.reference.key],
    })
    .returning();
  if (created) return created;
  // A concurrent call created the key first.
  const [raced] = await select();
  if (!raced) throw new Error("Reference insert conflicted with no row.");
  return raced;
}

/**
 * Identifies a handle to a reference: the handle belongs to
 * the person of a flow that started in its browser. Lock rule R5: the handle,
 * then the reference. A handle is identified once: the same reference again
 * returns the first identification, and another target gets `conflict`. An
 * expired reference takes no handle (`conflict`).
 */
async function identifyReference(
  tx: Transaction,
  principal: Principal,
  input: {
    projectId: string;
    handle: string;
    reference: { key: string; expiresAt?: string };
    observedAt?: string;
  },
) {
  const { projectId } = input;
  const handle = await lockHandle(tx, projectId, input.handle);
  if (!handle) fail("not_found", "Handle not found.");
  const reference = await lockReference(tx, projectId, input.reference);
  const existing = handle.identification;
  if (existing) {
    if (existing.referenceId !== reference.id)
      fail("conflict", "The handle is already identified.");
    return { identification: existing, reference };
  }
  const [clock] = await tx.execute<{ expired: boolean }>(
    sql`SELECT ${reference.expiresAt.toISOString()}::timestamptz < statement_timestamp() AS expired`,
  );
  if (clock?.expired) fail("conflict", "The reference has expired.");
  const identification = await insertIdentification(
    tx,
    principal,
    projectId,
    handle.id,
    { referenceId: reference.id },
    input.observedAt,
  );
  return { identification, reference };
}

/**
 * Resolves a reference once to `party`, atomically under the
 * party lock and the reference lock. The handles identified to
 * the reference then belong to the participant. The same participant again
 * returns the first resolution; another participant, or a reference that
 * expired before it resolved, gets `conflict`. An unknown key creates a
 * resolved reference, so a handle can still be identified to it before it
 * expires. A resolve wakes no fact.
 */
async function resolveReference(
  tx: Transaction,
  party: Participant,
  input: { key: string; expiresAt?: string },
) {
  const reference = await lockReference(tx, party.projectId, input, party.id);
  if (reference.participantId === null) {
    const [resolved] = await tx
      .update(schema.reference)
      .set({ participantId: party.id, resolvedAt: sql`statement_timestamp()` })
      .where(
        and(
          eq(schema.reference.projectId, party.projectId),
          eq(schema.reference.id, reference.id),
          isNull(schema.reference.resolvedAt),
          gte(schema.reference.expiresAt, sql`statement_timestamp()`),
        ),
      )
      .returning();
    if (!resolved) fail("conflict", "The reference has expired.");
    return resolved;
  }
  if (reference.participantId !== party.id)
    fail("conflict", "The reference is resolved to another participant.");
  return reference;
}

const identificationResult = (identification: Identification) => ({
  identificationId: identification.id,
  handle: identification.handleId,
  identifiedAt: identification.identifiedAt.toISOString(),
});
const referenceResult = (reference: Reference) => ({
  key: reference.key,
  expiresAt: reference.expiresAt.toISOString(),
  resolvedAt: reference.resolvedAt?.toISOString() ?? null,
});

/**
 * The inline identification of a fact never fails the fact:
 * a value that is not a handle, an unknown handle, a handle identified to
 * another participant, or a time after the receipt returns false and writes
 * nothing.
 */
export async function identifyWithFact(
  tx: Transaction,
  principal: Principal,
  party: Participant,
  input: { handle: string; observedAt?: string },
) {
  if (!referralIdentifierSchema.safeParse(input.handle).success) return false;
  try {
    await identifyParty(tx, principal, party, input);
    return true;
  } catch (error) {
    if (error instanceof ReferralError) return false;
    throw error;
  }
}

/**
 * Whether the handle is identified to `party`, directly or through a resolved
 * reference; reads only.
 */
export async function identifiedTo(
  tx: Transaction,
  party: Participant,
  handle: string,
) {
  const [identification] = await tx
    .select()
    .from(schema.identification)
    .where(
      and(
        eq(schema.identification.projectId, party.projectId),
        eq(schema.identification.handleId, handle),
      ),
    );
  return (
    identification !== undefined &&
    (await identifiedParticipant(tx, identification)) === party.id
  );
}

/**
 * `POST /v1/identify` in its three forms: the handle of a
 * browser belongs to the participant; the handle belongs to the person of a
 * flow (a reference); or the reference resolves to the participant. A form
 * that names a participant creates it when the Project does not have it,
 * and enrolls it at sign-up (`enrollAtSignup`): the call
 * marks the identity moment, the creation of the account.
 */
export const identifyHandle = (principal: Principal, input: unknown) =>
  operation(identifyMember(input), principal, input, async (tx, body) => {
    if (!("handle" in body)) {
      const { party } = await factParties(
        tx,
        principal,
        body.projectId,
        "resolveReference",
        body.participant,
      );
      // The account exists now: its identity moment.
      await enrollAtSignup(tx, body.projectId, party.id);
      const reference = await resolveReference(tx, party, body.reference);
      return { reference: referenceResult(reference), participantId: party.id };
    }
    if ("reference" in body) {
      const { identification, reference } = await identifyReference(
        tx,
        principal,
        body,
      );
      return {
        ...identificationResult(identification),
        reference: referenceResult(reference),
      };
    }
    const { party } = await factParties(
      tx,
      principal,
      body.projectId,
      "identifyHandle",
      body.participant,
    );
    // Before the handle lock, as at a signup.
    await enrollAtSignup(tx, body.projectId, party.id);
    const identification = await identifyParty(tx, principal, party, body);
    return { ...identificationResult(identification), participantId: party.id };
  });

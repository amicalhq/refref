import { schema } from "@refref/coredb";
import {
  rekeyParticipantSchema,
  type ParticipantRef,
} from "@refref/api-contracts/v1";
import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { LockStrength } from "drizzle-orm/pg-core";
import {
  binaryCompare,
  fail,
  operation,
  principalRef,
  type Principal,
  type Transaction,
} from "./service.js";
import { recordParticipantsCreated } from "./webhook-events.js";

export type Participant = typeof schema.participant.$inferSelect;

/**
 * Resolves each participant that `refs` names, and creates each one that the
 * Project does not have. It returns the rows in the order of `refs`. RefRef
 * never matches or merges: the tenant's `(kind, externalId)` is the only key,
 * so every participant has an external ID. An ID that a rekey retired names
 * the participant of the rekey and is never created again. The row records
 * the principal and `operation` as its provenance, and each created
 * participant records `participant.created`. Nothing here writes `name` or
 * `email`.
 *
 * Lock order rule R1 (README): call this before the transaction takes any
 * row lock other than the foreign-key `FOR KEY SHARE` on the Project row. It
 * first takes the external-ID locks of `refs`; then one multi-row insert
 * takes the rows in binary `(kind, externalId)` order, so two transactions
 * that create the same participants wait in one order. The insert takes that
 * `FOR KEY SHARE`, so no transaction that holds the Project row `FOR UPDATE`
 * (policy or terms publication) may create a participant.
 */
export async function ensureParticipants(
  tx: Transaction,
  principal: Principal,
  projectId: string,
  operation: string,
  refs: [ParticipantRef, ...ParticipantRef[]],
): Promise<[Participant, ...Participant[]]> {
  const ordered = await lockExternalIds(tx, projectId, refs);
  const rekey = schema.participantRekey;
  const retired = await tx
    .select({
      kind: rekey.kind,
      externalId: rekey.previousExternalId,
      participantId: rekey.participantId,
    })
    .from(rekey)
    .where(
      and(
        eq(rekey.projectId, projectId),
        or(
          ...ordered.map((ref) =>
            and(
              eq(rekey.kind, ref.kind),
              eq(rekey.previousExternalId, ref.externalId),
            ),
          ),
        ),
      ),
    );
  const retiredFrom = (ref: ParticipantRef) =>
    retired.find(
      (row) => row.kind === ref.kind && row.externalId === ref.externalId,
    );
  const unknown = ordered.filter((ref) => !retiredFrom(ref));
  if (unknown.length > 0) {
    const provenance = { principal: principalRef(principal), operation };
    const created = await tx
      .insert(schema.participant)
      .values(unknown.map((ref) => ({ projectId, ...ref, provenance })))
      .onConflictDoNothing({
        target: [
          schema.participant.projectId,
          schema.participant.kind,
          schema.participant.externalId,
        ],
        where: sql`${schema.participant.externalId} IS NOT NULL`,
      })
      .returning();
    await recordParticipantsCreated(tx, projectId, created);
  }
  const rows = await tx
    .select()
    .from(schema.participant)
    .where(or(...ordered.map((ref) => namedParticipant(projectId, ref))));
  const resolved = (ref: ParticipantRef) => {
    const rename = retiredFrom(ref);
    const row = rows.find((candidate) =>
      rename
        ? candidate.id === rename.participantId
        : candidate.kind === ref.kind &&
          candidate.externalId === ref.externalId,
    );
    if (row) return row;
    throw new Error("An ensured participant has no row.");
  };
  const [first, ...rest] = refs;
  return [resolved(first), ...rest.map(resolved)];
}

/**
 * Lock order rule R1 (README): the transaction locks of the external IDs that
 * `refs` name, in binary `(kind, externalId)` order in one statement. The
 * rekey and retired-ID guards of the database take the same locks, so a
 * read after them sees a rekey of these IDs that committed first. Returns
 * the distinct refs in that order.
 */
async function lockExternalIds(
  tx: Transaction,
  projectId: string,
  refs: readonly ParticipantRef[],
) {
  const ordered = [
    ...new Map(
      refs.map((ref) => [`${ref.kind}\u0000${ref.externalId}`, ref]),
    ).values(),
  ].sort(
    (a, b) =>
      binaryCompare(a.kind, b.kind) ||
      binaryCompare(a.externalId, b.externalId),
  );
  await tx.execute(
    sql`SELECT ${sql.join(
      ordered.map(
        (ref) =>
          sql`lock_participant_external_id(${projectId}, ${ref.kind}, ${ref.externalId})`,
      ),
      sql`, `,
    )}`,
  );
  return ordered;
}

/** The participant that the tenant names, with no lock, if the Project has it. */
export async function participantByRef(
  tx: Transaction,
  projectId: string,
  ref: ParticipantRef,
) {
  const [row] = await tx
    .select()
    .from(schema.participant)
    .where(namedParticipant(projectId, ref));
  return row;
}

/**
 * The participant that `ref` names in the Project: the one with this
 * current external ID, or the one whose rekey retired it. The retired ID is
 * unique in its Project and kind
 * (`participant_rekey_previous_unique`), so the subquery gives at most one
 * ID, and the primary key serves it.
 */
const namedParticipant = (projectId: string, ref: ParticipantRef) => {
  const rekey = schema.participantRekey;
  return and(
    eq(schema.participant.projectId, projectId),
    eq(schema.participant.kind, ref.kind),
    or(
      eq(schema.participant.externalId, ref.externalId),
      eq(
        schema.participant.id,
        sql`(SELECT ${rekey.participantId} FROM ${rekey} WHERE ${rekey.projectId} = ${projectId} AND ${rekey.kind} = ${ref.kind} AND ${rekey.previousExternalId} = ${ref.externalId})`,
      ),
    ),
  );
};

async function lockedParticipant(
  tx: Transaction,
  where: SQL | undefined,
  strength: LockStrength,
) {
  const [row] = await tx
    .select()
    .from(schema.participant)
    .where(where)
    .for(strength);
  if (!row) fail("not_found", "Participant not found.");
  return row;
}

const lockParticipant = (
  tx: Transaction,
  projectId: string,
  id: string,
  strength: LockStrength,
) =>
  lockedParticipant(
    tx,
    and(
      eq(schema.participant.projectId, projectId),
      eq(schema.participant.id, id),
    ),
    strength,
  );

/**
 * Lock order rule R2 (README): the party lock on the participant of a fact.
 * `no key update` serializes intake, evidence, paid history, and the
 * attribution pass of one participant; `share` keeps its history stable while
 * earning reads it. It is the first participant lock of the transaction.
 */
export const lockParty = (
  tx: Transaction,
  projectId: string,
  id: string,
  strength: "no key update" | "share",
) => lockParticipant(tx, projectId, id, strength);

/**
 * The party lock on the participant that the tenant names, after the lock of
 * its external ID. Evidence completion and paid history name a known
 * participant, so they create none.
 */
export async function lockPartyByRef(
  tx: Transaction,
  projectId: string,
  ref: ParticipantRef,
) {
  await lockExternalIds(tx, projectId, [ref]);
  return lockedParticipant(
    tx,
    namedParticipant(projectId, ref),
    "no key update",
  );
}

/**
 * `POST /v1/participants/rekey`: renames the participant that
 * the tenant names by its current external ID to `newExternalId`. The kind
 * stays. A `participantRekey` row records the principal and retires the old
 * ID: it keeps naming this participant and never names another one. A
 * participant or a rekey of the Project and kind that holds the new ID makes
 * it a `conflict`, and so does a name that is no longer the current ID. A
 * retry that names the retired ID finds the participant with the new ID and
 * changes nothing. An unknown participant is `not_found`.
 *
 * Lock order: the locks of both external IDs, then the party lock,
 * which serializes the rename with the facts of the participant. The rekey
 * guards of the database check the IDs again.
 */
export function rekeyParticipant(principal: Principal, input: unknown) {
  return operation(
    rekeyParticipantSchema,
    principal,
    input,
    async (tx, body) => {
      const { projectId, participant: named, newExternalId } = body;
      await lockExternalIds(tx, projectId, [
        named,
        { kind: named.kind, externalId: newExternalId },
      ]);
      let party = await lockedParticipant(
        tx,
        namedParticipant(projectId, named),
        "no key update",
      );
      if (party.externalId !== newExternalId) {
        if (party.externalId !== named.externalId)
          fail(
            "conflict",
            "The participant has another external ID now. Name it by its current external ID.",
          );
        const rekey = schema.participantRekey;
        const [holder] = await tx
          .select({ id: schema.participant.id })
          .from(schema.participant)
          .where(
            and(
              eq(schema.participant.projectId, projectId),
              eq(schema.participant.kind, named.kind),
              eq(schema.participant.externalId, newExternalId),
            ),
          )
          .unionAll(
            tx
              .select({ id: rekey.participantId })
              .from(rekey)
              .where(
                and(
                  eq(rekey.projectId, projectId),
                  eq(rekey.kind, named.kind),
                  eq(rekey.previousExternalId, newExternalId),
                ),
              ),
          );
        if (holder)
          fail(
            "conflict",
            "A participant holds or retired the new external ID. A retired ID is never used again.",
          );
        await tx.insert(rekey).values({
          projectId,
          participantId: party.id,
          kind: party.kind,
          previousExternalId: named.externalId,
          newExternalId,
          principal: principalRef(principal),
        });
        const [renamed] = await tx
          .update(schema.participant)
          .set({ externalId: newExternalId, updatedAt: sql`now()` })
          .where(
            and(
              eq(schema.participant.projectId, projectId),
              eq(schema.participant.id, party.id),
            ),
          )
          .returning();
        if (!renamed) throw new Error("Participant rename returned no row.");
        party = renamed;
      }
      return {
        participantId: party.id,
        kind: party.kind,
        externalId: newExternalId,
        name: party.name,
        email: party.email,
      };
    },
  );
}

/**
 * Lock order rules R1 and R2 (README) for an intake fact: creates the
 * participant of the fact and the actor when the Project does not have them,
 * then takes the party lock on the participant of the fact. The actor gets no
 * lock; it is the locked party when both name the same participant.
 */
export async function factParties(
  tx: Transaction,
  principal: Principal,
  projectId: string,
  operation: string,
  participant: ParticipantRef,
  actor?: ParticipantRef,
) {
  const [named, actorRow] = await ensureParticipants(
    tx,
    principal,
    projectId,
    operation,
    actor ? [participant, actor] : [participant],
  );
  const party = await lockParty(tx, projectId, named.id, "no key update");
  return { party, actor: actorRow?.id === party.id ? party : actorRow };
}

/**
 * Lock order rule R2 (README): the Program write lock on an enrollee or a code
 * owner. A transaction that takes it takes no other participant lock.
 */
export const lockProgramParticipant = (
  tx: Transaction,
  projectId: string,
  id: string,
) => lockParticipant(tx, projectId, id, "update");

/**
 * Lock order rule R3 (README): the code owners of the touches that an
 * attribution pass or a capture reads, and the referrer of the decision that
 * reward evaluation reads, `FOR KEY SHARE` in binary ID order in one
 * statement, after the party lock. Only a Program write conflicts, so an
 * enrollment cannot start or end between the enrollment checks and the
 * commit.
 */
export async function lockCodeOwners(
  tx: Transaction,
  projectId: string,
  ids: string[],
) {
  const unique = [...new Set(ids)];
  if (!unique.length) return;
  const rows = await tx
    .select({ id: schema.participant.id })
    .from(schema.participant)
    .where(
      and(
        eq(schema.participant.projectId, projectId),
        inArray(schema.participant.id, unique),
      ),
    )
    // "C" orders by bytes, as `binaryCompare` does.
    .orderBy(sql`${schema.participant.id} COLLATE "C"`)
    .for("key share");
  if (rows.length !== unique.length)
    fail("not_found", "Participant not found.");
}

/**
 * Update a resolved Participant profile within its Project; a field that
 * `profile` leaves out stays. This never matches by email.
 */
export async function updateParticipantProfile(
  tx: Transaction,
  projectId: string,
  participantId: string,
  profile: { name?: string | null; email?: string | null },
) {
  const rows = await tx
    .update(schema.participant)
    .set({ ...profile, updatedAt: new Date() })
    .where(
      and(
        eq(schema.participant.projectId, projectId),
        eq(schema.participant.id, participantId),
      ),
    )
    .returning({ id: schema.participant.id });
  if (rows.length === 0)
    fail("not_found", "Participant is not in this Project.");
}

import { schema } from "@refref/coredb";
import {
  recordReferralSchema,
  type ParticipantRef,
} from "@refref/api-contracts/v1";
import { and, eq } from "drizzle-orm";
import { hasReferrers } from "@refref/types";
import { createReferral, policyAt } from "./attribution.js";
import {
  ensureParticipants,
  lockCodeOwners,
  lockParty,
  participantByRef,
} from "./participants.js";
import {
  enrollmentContains,
  programActiveAt,
  referralCodeOf,
  serverNow,
} from "./programs.js";
import {
  fail,
  operation,
  principalRef,
  type Principal,
  type Transaction,
} from "./service.js";

/** The referrer of a recorded referral. */
type RecordedReferrer = { participant: ParticipantRef } | { refCode: string };

interface RecordReferralInput {
  projectId: string;
  programId: string;
  /** The referee, which the caller locked with the party lock (`lockParty`). */
  refereeParticipantId: string;
  referrer: RecordedReferrer;
  /** Kept on the touch: the note of the caller. */
  evidence: Record<string, string>;
}

/** The referrer participant and its code in the Program. */
async function referrerCode(
  tx: Transaction,
  { projectId, programId, referrer }: RecordReferralInput,
) {
  const code = schema.referralCode;
  if ("refCode" in referrer) {
    const [owned] = await tx
      .select()
      .from(code)
      .where(
        and(eq(code.projectId, projectId), eq(code.code, referrer.refCode)),
      );
    if (!owned) fail("not_found", "Referral code not found.");
    if (owned.programId !== programId)
      fail("invalid", "The referral code belongs to another Program.");
    return owned;
  }
  const participantId = (
    await participantByRef(tx, projectId, referrer.participant)
  )?.id;
  if (!participantId) fail("not_found", "Referrer not found.");
  const owned = await referralCodeOf(tx, projectId, participantId, programId);
  if (!owned)
    fail(
      "conflict",
      "The referrer has no referral code in this Program. Enroll it first.",
    );
  return owned;
}

/**
 * Records a referral that the tenant knows: a
 * `recorded` touch with the principal and the evidence, and a `referral`
 * with no binding fact, bound now (`referral_binding_check`). Facts that
 * RefRef receives after it use it; a fact received before it never does
 * (`resolveBinding`). The Program is active and has referrers; the
 * referrer is enrolled in it now. A referee that has a referral is a
 * `conflict`, and so is a referee with a purchase when the policy needs new
 * referees (`refereeMustBeNew`).
 *
 * Lock order: the caller took the party lock on the referee; this takes
 * the code-owner lock of the referrer, which keeps its enrollment open
 * until the commit. `referral_referee_unique` refuses a second referral of
 * the referee also when two calls race.
 */
async function recordReferralLocked(
  tx: Transaction,
  principal: Principal,
  input: RecordReferralInput,
) {
  const { projectId, programId, refereeParticipantId } = input;
  // The party lock on the referee keeps this answer until the commit.
  const [existing] = await tx
    .select({ id: schema.referral.id })
    .from(schema.referral)
    .where(
      and(
        eq(schema.referral.projectId, projectId),
        eq(schema.referral.refereeParticipantId, refereeParticipantId),
      ),
    );
  if (existing) fail("conflict", "The referee already has a referral.");
  const [program] = await tx
    .select()
    .from(schema.program)
    .where(
      and(
        eq(schema.program.projectId, projectId),
        eq(schema.program.id, programId),
      ),
    );
  if (!program) fail("not_found", "Program not found.");
  if (!hasReferrers(program.kind))
    fail("invalid", "A loyalty Program has no referrals.");
  const now = await serverNow(tx);
  if (!programActiveAt(program, now))
    fail("conflict", "The Program is not active.");
  const code = await referrerCode(tx, input);
  if (code.participantId === refereeParticipantId)
    fail("invalid", "The referrer and the referee are the same participant.");
  await lockCodeOwners(tx, projectId, [code.participantId]);
  const [enrollment] = await tx
    .select()
    .from(schema.programEnrollment)
    .where(
      and(
        eq(schema.programEnrollment.projectId, projectId),
        eq(schema.programEnrollment.participantId, code.participantId),
        eq(schema.programEnrollment.programId, programId),
        enrollmentContains(now),
      ),
    );
  if (!enrollment)
    fail("conflict", "The referrer is not enrolled in the Program.");
  const policy = await policyAt(tx, projectId, now);
  if (!policy) fail("conflict", "The Project has no attribution policy.");
  // A recorded referral has no fact with a first-order index, so a referee
  // with a purchase in the Project is an existing customer, as a later order
  // is for a click or a code (`existing_customer_excluded`). The party lock
  // on the referee keeps this answer until the commit.
  if (policy.refereeMustBeNew) {
    const [purchase] = await tx
      .select({ id: schema.purchase.id })
      .from(schema.purchase)
      .where(
        and(
          eq(schema.purchase.projectId, projectId),
          eq(schema.purchase.participantId, refereeParticipantId),
        ),
      )
      .limit(1);
    if (purchase)
      fail(
        "conflict",
        "The referee is an existing customer, and the attribution policy accepts only new customers.",
      );
  }
  const [touch] = await tx
    .insert(schema.touch)
    .values({
      projectId,
      kind: "recorded",
      refCodeId: code.id,
      enrollmentId: enrollment.id,
      participantId: code.participantId,
      programId,
      occurredAt: now,
      receivedAt: now,
      evidence: input.evidence,
      principal: principalRef(principal),
    })
    .returning();
  if (!touch) throw new Error("Touch insert returned no row.");
  const referral = await createReferral(tx, {
    projectId,
    programId,
    enrollmentId: enrollment.id,
    referrerParticipantId: code.participantId,
    refereeParticipantId,
    touchId: touch.id,
    touchKind: "recorded",
    bindingOccurredAt: now,
    policyVersionId: policy.id,
  });
  return {
    referralId: referral.id,
    programId,
    referrerParticipantId: referral.referrerParticipantId,
    refereeParticipantId,
    touchId: touch.id,
    touchKind: referral.touchKind,
    boundAt: referral.bindingOccurredAt.toISOString(),
  };
}

/**
 * Creates the referee when the Project does not know it, then takes the
 * party lock on it. Call it before any other row lock.
 */
async function lockReferee(
  tx: Transaction,
  principal: Principal,
  projectId: string,
  referee: ParticipantRef,
) {
  const [named] = await ensureParticipants(
    tx,
    principal,
    projectId,
    "recordReferral",
    [referee],
  );
  return lockParty(tx, projectId, named.id, "no key update");
}

/**
 * `POST /v1/referrals` and the Console `referrals.record`: one operation
 * records a referral that the tenant knows.
 */
export function recordReferral(principal: Principal, input: unknown) {
  return operation(recordReferralSchema, principal, input, async (tx, body) => {
    const referee = await lockReferee(
      tx,
      principal,
      body.projectId,
      body.referee,
    );
    return recordReferralLocked(tx, principal, {
      projectId: body.projectId,
      programId: body.programId,
      refereeParticipantId: referee.id,
      referrer:
        body.refCode !== undefined
          ? { refCode: body.refCode }
          : // The schema requires one of them.
            { participant: body.referrer ?? fail("invalid", "No referrer.") },
      evidence: body.note === undefined ? {} : { note: body.note },
    });
  });
}

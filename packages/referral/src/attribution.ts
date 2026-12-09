import { schema } from "@refref/coredb";
import type { AttributionReason } from "@refref/types";
import { and, desc, eq, inArray, lte, or, sql, type SQL } from "drizzle-orm";
import { lockCodeOwners, type Participant } from "./participants.js";
import { programActiveAt } from "./programs.js";
import { referralVoided } from "./referral-void.js";
import type { Transaction } from "./service.js";
import { recordReferralCreated } from "./webhook-events.js";

type Referral = typeof schema.referral.$inferSelect;
type Policy = typeof schema.attributionPolicyVersion.$inferSelect;
type Inputs = typeof schema.conversionAttribution.$inferInsert.inputs;
/**
 * `party` is the participant of the fact, which the caller locked with the
 * party lock (`lockParty`, `no key update`).
 */
type BindingTarget = {
  party: Participant;
  occurredAt: Date;
} & (
  | { eventId: string; subscriptionFactId?: never }
  | { subscriptionFactId: string; eventId?: never }
);
type FinalAttribution = {
  state: "final";
  referral: Referral | null;
  /**
   * Null for a fact before the first attribution policy, and for a
   * Subscription purchase whose origin has no policy version.
   */
  policyVersionId: string | null;
  method: string;
  reason: AttributionReason;
  inputs: Inputs;
};
type PendingReason = "fact_in_future" | "subscription_origin_unresolved";
export type AttributionResult<Wait extends PendingReason = PendingReason> =
  { state: "pending"; reason: Wait } | FinalAttribution;

/**
 * The eligibility of a touch for conversion attribution: the touch is at
 * most `windowDays` before `at`, and the enrollment of the touch contains
 * both instants. `at` is the identification of the click's handle, or the
 * time of a code touch.
 */
function touchEligibleAt(
  touch: Pick<typeof schema.touch.$inferSelect, "occurredAt">,
  enrollment: Pick<
    typeof schema.programEnrollment.$inferSelect,
    "startsAt" | "endsAt"
  >,
  at: Date,
  windowDays: number,
) {
  const instant = at.getTime();
  const touched = touch.occurredAt.getTime();
  const start = enrollment.startsAt.getTime();
  const end = enrollment.endsAt?.getTime() ?? Infinity;
  return (
    touched <= instant &&
    instant <= touched + windowDays * 86400000 &&
    start <= touched &&
    touched < end &&
    start <= instant &&
    instant < end
  );
}

/**
 * The event types whose first fact with an eligible touch creates a referral.
 * A `subscription.started` fact qualifies with `purchase`.
 * Intake reads the list and stores on each fact whether it qualifies, so a
 * fact is decided with the list of its arrival.
 */
export async function qualifyingEventTypes(tx: Transaction, projectId: string) {
  const [project] = await tx
    .select({ types: schema.project.qualifyingEventTypes })
    .from(schema.project)
    .where(eq(schema.project.id, projectId));
  if (!project) throw new Error("Project not found.");
  return project.types;
}

export async function policyAt(
  tx: Transaction,
  projectId: string,
  occurredAt: Date,
): Promise<Policy | undefined> {
  // Publication takes UPDATE on this same row, so a selected historical policy
  // cannot change while a binding is being finalized.
  await tx
    .select({ id: schema.project.id })
    .from(schema.project)
    .where(eq(schema.project.id, projectId))
    .for("share");
  const [policy] = await tx
    .select()
    .from(schema.attributionPolicyVersion)
    .where(
      and(
        eq(schema.attributionPolicyVersion.projectId, projectId),
        lte(schema.attributionPolicyVersion.effectiveAt, occurredAt),
      ),
    )
    .orderBy(desc(schema.attributionPolicyVersion.effectiveAt))
    .limit(1);
  return policy;
}

/**
 * The identifications of handles to `party`: directly, or to
 * a reference that resolved to it. With `receipt`, only those that a fact
 * received at `receipt` uses: the identification and the resolve were
 * received at or before it.
 */
const identifiedToParty = (party: Participant, receipt?: SQL) =>
  and(
    eq(schema.identification.projectId, party.projectId),
    or(
      eq(schema.identification.participantId, party.id),
      and(
        eq(schema.reference.participantId, party.id),
        receipt && sql`${schema.reference.resolvedAt} <= ${receipt}`,
      ),
    ),
    receipt && sql`${schema.identification.receivedAt} <= ${receipt}`,
  );
/** The reference of an identification, for `identifiedToParty`. */
const identificationReference = and(
  eq(schema.reference.projectId, schema.identification.projectId),
  eq(schema.reference.id, schema.identification.referenceId),
);

/** The receipt of one fact, as a subquery. */
const receivedAt = (
  table: typeof schema.event | typeof schema.subscriptionFact,
  projectId: string,
  id: string,
) =>
  sql`(SELECT ${table.receivedAt} FROM ${table} WHERE ${table.projectId} = ${projectId} AND ${table.id} = ${id})`;

/**
 * The caller holds the party lock throughout selection and persistence, and
 * took the code-owner locks of the candidate touches with
 * `lockCandidateCodeOwners` before it.
 */
export async function resolveBinding(
  tx: Transaction,
  target: BindingTarget,
): Promise<FinalAttribution> {
  const { party } = target;
  const { projectId } = party;
  const policy = await policyAt(tx, projectId, target.occurredAt);
  // A policy takes effect at or after its publication, so none can cover this
  // fact later.
  if (!policy)
    return {
      state: "final",
      referral: null,
      policyVersionId: null,
      method: "policy_lookup",
      reason: "predates_attribution_policy",
      inputs: { occurredAt: target.occurredAt.toISOString() },
    };
  // The receipt of the fact, as a subquery.
  const receipt =
    target.eventId !== undefined
      ? receivedAt(schema.event, projectId, target.eventId)
      : receivedAt(
          schema.subscriptionFact,
          projectId,
          target.subscriptionFactId,
        );
  const [found] = await tx
    .select({ referral: schema.referral, voidId: schema.referralVoid.id })
    .from(schema.referral)
    .leftJoin(
      schema.referralVoid,
      and(
        eq(schema.referralVoid.projectId, schema.referral.projectId),
        eq(schema.referralVoid.referralId, schema.referral.id),
      ),
    )
    .where(
      and(
        eq(schema.referral.projectId, projectId),
        eq(schema.referral.refereeParticipantId, party.id),
      ),
    );
  const existing = found?.referral;
  if (existing) {
    // A voided referral is final: later facts get no referral, and no new
    // referral forms for the referee.
    if (found.voidId !== null)
      return {
        state: "final",
        referral: null,
        policyVersionId: policy.id,
        method: "preserved_referral",
        reason: "referral_voided",
        inputs: { referralId: existing.id },
      };
    // A fact cannot inherit a later lead, and it uses only
    // the referral that exists when it arrives: a fact
    // received before the binding fact of the referral never uses it, also
    // when it waited as a future fact until after the binding.
    const binding = existing.bindingEventId
      ? receivedAt(schema.event, projectId, existing.bindingEventId)
      : existing.bindingSubscriptionFactId
        ? receivedAt(
            schema.subscriptionFact,
            projectId,
            existing.bindingSubscriptionFactId,
          )
        : // A recorded referral has no binding fact: it exists from its insert.
          sql`(SELECT ${schema.referral.createdAt} FROM ${schema.referral} WHERE ${schema.referral.id} = ${existing.id})`;
    // At the precision of the pass order, which sorts receipts as dates
    // (`processParticipant`): a fact that the pass handles after the binding
    // fact is never received before it.
    const [order] = await tx.execute<{ fact: string; binding: string }>(
      sql`SELECT ${receipt} AS fact, ${binding} AS binding`,
    );
    if (!order) throw new Error("Attribution receipts are unavailable.");
    const receivedBeforeBinding =
      new Date(order.fact).getTime() < new Date(order.binding).getTime();
    // A recorded referral has no binding fact, so only the receipt
    // counts: a fact that RefRef receives after the record uses it, also
    // when it occurred earlier.
    const occurredBeforeBinding =
      existing.touchKind !== "recorded" &&
      existing.bindingOccurredAt > target.occurredAt;
    if (occurredBeforeBinding || receivedBeforeBinding)
      return {
        state: "final",
        referral: null,
        policyVersionId: policy.id,
        method: "preserved_referral",
        reason: "predates_recorded_lead",
        inputs: {
          referralId: existing.id,
          bindingOccurredAt: existing.bindingOccurredAt.toISOString(),
          occurredAt: target.occurredAt.toISOString(),
          receivedBeforeBinding,
        },
      };
    return {
      state: "final",
      referral: existing,
      policyVersionId: policy.id,
      method: "preserved_referral",
      reason: "recorded_lead_preserved",
      inputs: {
        referralId: existing.id,
        occurredAt: target.occurredAt.toISOString(),
      },
    };
  }
  // An established Referral takes precedence over the type and customer
  // checks below. A commencement has no Event.
  const [fact] = target.eventId
    ? await tx
        .select({
          type: schema.event.type,
          facts: schema.event.normalizedFacts,
          qualifying: schema.event.qualifying,
          namespaceCreatedAt: schema.sourceNamespace.createdAt,
        })
        .from(schema.event)
        .innerJoin(
          schema.sourceNamespace,
          and(
            eq(schema.sourceNamespace.projectId, schema.event.projectId),
            eq(schema.sourceNamespace.id, schema.event.sourceNamespaceId),
          ),
        )
        .where(
          and(
            eq(schema.event.projectId, projectId),
            eq(schema.event.id, target.eventId),
          ),
        )
    : [];
  if (target.eventId && !fact)
    throw new Error("Attribution Event is unavailable.");
  const [commencement] = target.subscriptionFactId
    ? await tx
        .select({ qualifying: schema.subscriptionFact.qualifying })
        .from(schema.subscriptionFact)
        .where(
          and(
            eq(schema.subscriptionFact.projectId, projectId),
            eq(schema.subscriptionFact.id, target.subscriptionFactId),
          ),
        )
    : [];
  // Only a type that qualified at the arrival of the fact creates a referral;
  // a commencement qualifies with `purchase`. Intake stored
  // the result, so a later change of the list does not change it.
  const type = fact?.type ?? "purchase";
  const arrival = fact ?? commencement;
  if (!arrival) throw new Error("Attribution commencement is unavailable.");
  if (!arrival.qualifying)
    return {
      state: "final",
      referral: null,
      policyVersionId: policy.id,
      method: "qualifying_type",
      reason: "not_qualifying_type",
      inputs: { type, occurredAt: target.occurredAt.toISOString() },
    };
  // The one referral code that the referee entered on the fact.
  const refCode = fact?.facts.refCode;
  if (fact) {
    // A signup before its source existed is an existing user's, sent later.
    //
    if (fact.type === "signup" && target.occurredAt < fact.namespaceCreatedAt)
      return {
        state: "final",
        referral: null,
        policyVersionId: policy.id,
        method: "customer_eligibility",
        reason: "predates_source_namespace",
        inputs: {
          occurredAt: target.occurredAt.toISOString(),
          sourceNamespaceCreatedAt: fact.namespaceCreatedAt.toISOString(),
        },
      };
    // Only a new purchase binding needs source-attested first-order proof;
    // signup and Subscription origin stay unchanged.
    if (
      policy.refereeMustBeNew &&
      "purchase" in fact.facts &&
      fact.facts.purchase.sourceOrderIndex !== 1
    )
      return {
        state: "final",
        referral: null,
        policyVersionId: policy.id,
        method: "customer_eligibility",
        reason: "existing_customer_excluded",
        inputs: {
          occurredAt: target.occurredAt.toISOString(),
          sourceOrderIndex: fact.facts.purchase.sourceOrderIndex ?? null,
        },
      };
  }
  // The candidates are the clicks on the handles identified to the
  // participant of the fact by its receipt, directly or
  // through a reference resolved to it, and the code on the fact. Each fact
  // is decided once, with the identifications and resolves that exist when
  // it arrives. The database compares the receipts at full precision, so an
  // identification made just before a fact in one transaction counts for it.
  const identifications = await tx
    .select({
      id: schema.identification.id,
      handleId: schema.identification.handleId,
      identifiedAt: schema.identification.identifiedAt,
    })
    .from(schema.identification)
    .leftJoin(schema.reference, identificationReference)
    .where(identifiedToParty(party, receipt));
  const identifiedAt = new Map(
    identifications.map((row) => [row.handleId, row.identifiedAt]),
  );
  const clicks = identifiedAt.size
    ? await tx
        .select()
        .from(schema.touch)
        .where(
          and(
            eq(schema.touch.projectId, projectId),
            inArray(schema.touch.handleId, [...identifiedAt.keys()]),
          ),
        )
    : [];
  // Intake recorded at most one code touch for the Event
  // (`touch_ref_code_event_unique`).
  const { eventId } = target;
  const codeTouches =
    refCode !== undefined && eventId
      ? await tx
          .select()
          .from(schema.touch)
          .where(
            and(
              eq(schema.touch.projectId, projectId),
              eq(schema.touch.kind, "code"),
              eq(schema.touch.eventId, eventId),
            ),
          )
      : [];
  const touches = [...codeTouches, ...clicks];
  // The caller holds the code-owner locks of these touches, so a
  // concurrent enrollment start or end cannot escape the checks.
  const enrollmentIds = [...new Set(touches.map((t) => t.enrollmentId))];
  // Each enrollment with the lifecycle of its Program: only a live Program
  // takes new referrals, at the touch's instant and at the fact.
  const enrollments = enrollmentIds.length
    ? await tx
        .select({
          enrollment: schema.programEnrollment,
          program: {
            status: schema.program.status,
            startDate: schema.program.startDate,
            endDate: schema.program.endDate,
          },
        })
        .from(schema.programEnrollment)
        .innerJoin(
          schema.program,
          and(
            eq(schema.program.projectId, schema.programEnrollment.projectId),
            eq(schema.program.id, schema.programEnrollment.programId),
          ),
        )
        .where(
          and(
            eq(schema.programEnrollment.projectId, projectId),
            inArray(schema.programEnrollment.id, enrollmentIds),
          ),
        )
    : [];
  const byEnrollment = new Map(
    enrollments.map((row) => [row.enrollment.id, row]),
  );
  // A click's window ends at the identification of its handle, and the
  // enrollment interval contains the click and the identification. A code
  // occurs with its fact, and the enrollment contains that time.
  const passing = touches.filter((touch) => {
    const { enrollment, program } = byEnrollment.get(touch.enrollmentId) ?? {};
    const at =
      touch.kind === "code"
        ? touch.occurredAt
        : touch.handleId
          ? identifiedAt.get(touch.handleId)
          : undefined;
    return (
      enrollment &&
      program &&
      at &&
      programActiveAt(program, at) &&
      programActiveAt(program, target.occurredAt) &&
      touchEligibleAt(touch, enrollment, at, policy.windowDays)
    );
  });
  // A touch whose code owner is the participant of the fact is a self touch.
  // The actor, a group, or an email never makes one. A self
  // touch is ineligible and hides no other touch.
  const isSelf = (touch: (typeof touches)[number]) =>
    touch.participantId === party.id;
  // An eligible code on the fact wins; otherwise the latest
  // eligible click.
  const others = passing.filter((touch) => !isSelf(touch));
  const eligible = [
    ...others.filter((touch) => touch.kind === "code"),
    ...others
      .filter((touch) => touch.kind === "click")
      .sort(
        (a, b) =>
          b.occurredAt.getTime() - a.occurredAt.getTime() ||
          (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
      ),
  ];
  const inputs: Inputs = {
    identificationIds: identifications.map((row) => row.id).sort(),
    handleIds: [...identifiedAt.keys()].sort(),
    ...(refCode !== undefined && { refCode }),
    candidateTouchIds: touches.map((touch) => touch.id).sort(),
    eligibleTouchIds: eligible.map((touch) => touch.id),
    selfExcludedTouchIds: passing
      .filter(isSelf)
      .map((touch) => touch.id)
      .sort(),
    occurredAt: target.occurredAt.toISOString(),
    windowDays: policy.windowDays,
  };
  const selected = eligible[0];
  if (!selected)
    return {
      state: "final",
      referral: null,
      policyVersionId: policy.id,
      method: "last_touch",
      reason: passing.length ? "self_touch_excluded" : "no_eligible_touch",
      inputs,
    };
  // referral_touch_fk keeps these equal to the touch's enrollment, so the
  // referrer is the enrolled code owner.
  const referral = await createReferral(tx, {
    projectId,
    referrerParticipantId: selected.participantId,
    refereeParticipantId: party.id,
    programId: selected.programId,
    enrollmentId: selected.enrollmentId,
    touchId: selected.id,
    touchKind: selected.kind,
    bindingEventId: target.eventId,
    bindingSubscriptionFactId: target.subscriptionFactId,
    bindingOccurredAt: target.occurredAt,
    policyVersionId: policy.id,
  });
  return {
    state: "final",
    referral,
    policyVersionId: policy.id,
    method: "last_touch",
    reason:
      selected.kind === "code"
        ? "referral_code_on_fact"
        : "latest_eligible_touch",
    inputs,
  };
}

/**
 * Inserts a referral with its `referral.created` webhook event. Attribution
 * and a recorded referral both create one here.
 */
export async function createReferral(
  tx: Transaction,
  values: typeof schema.referral.$inferInsert,
) {
  const [referral] = await tx
    .insert(schema.referral)
    .values(values)
    .returning();
  if (!referral) throw new Error("Referral insert returned no row.");
  await recordReferralCreated(tx, referral);
  return referral;
}

/**
 * Locks every code owner of a candidate touch of the party, right after the
 * party lock and before the first binding: the clicks on the handles
 * identified to the party, directly or through a resolved reference, and the
 * code touches of its Events. The locks stay until the commit, so each
 * savepoint of the pass reads stable enrollments. After a Referral exists,
 * binding reads no touch and this locks no code owner.
 */
export async function lockCandidateCodeOwners(
  tx: Transaction,
  party: Participant,
) {
  const { projectId } = party;
  const [referral] = await tx
    .select({ id: schema.referral.id })
    .from(schema.referral)
    .where(
      and(
        eq(schema.referral.projectId, projectId),
        eq(schema.referral.refereeParticipantId, party.id),
      ),
    );
  if (referral) return;
  const owners = await tx
    .selectDistinct({ id: schema.touch.participantId })
    .from(schema.touch)
    .where(
      and(
        eq(schema.touch.projectId, projectId),
        or(
          inArray(
            schema.touch.handleId,
            tx
              .select({ id: schema.identification.handleId })
              .from(schema.identification)
              .leftJoin(schema.reference, identificationReference)
              .where(identifiedToParty(party)),
          ),
          inArray(
            schema.touch.eventId,
            tx
              .select({ id: schema.event.id })
              .from(schema.event)
              .where(
                and(
                  eq(schema.event.projectId, projectId),
                  eq(schema.event.participantId, party.id),
                ),
              ),
          ),
        ),
      ),
    );
  await lockCodeOwners(
    tx,
    projectId,
    owners.map((owner) => owner.id),
  );
}

export async function resolveSubscriptionPurchase(
  tx: Transaction,
  projectId: string,
  subscriptionId: string,
  occurredAt: Date,
): Promise<AttributionResult> {
  const [subscription] = await tx
    .select()
    .from(schema.subscription)
    .where(
      and(
        eq(schema.subscription.projectId, projectId),
        eq(schema.subscription.id, subscriptionId),
      ),
    )
    .for("update");
  if (!subscription || subscription.originState === "unresolved")
    return { state: "pending", reason: "subscription_origin_unresolved" };
  const { commencedAt, startFactId, originPolicyVersionId } = subscription;
  // subscription_origin_check requires both on a resolved origin.
  if (!commencedAt || !startFactId)
    throw new Error("Resolved Subscription origin has no commencement.");
  const inputs = {
    subscriptionId,
    startFactId,
    originState: subscription.originState,
    occurredAt: occurredAt.toISOString(),
  };
  // A purchase before commencement cannot inherit the origin.
  if (occurredAt < commencedAt)
    return {
      state: "final",
      referral: null,
      policyVersionId: originPolicyVersionId,
      method: "subscription_origin",
      reason: "predates_subscription_commencement",
      inputs: { ...inputs, commencedAt: commencedAt.toISOString() },
    };
  const [referral] = subscription.originReferralId
    ? await tx
        .select()
        .from(schema.referral)
        .where(
          and(
            eq(schema.referral.projectId, projectId),
            eq(schema.referral.id, subscription.originReferralId),
          ),
        )
    : [];
  if (subscription.originState === "attributed" && !referral)
    throw new Error("Attributed Subscription has no Referral.");
  // A renewal of a Subscription whose referral is voided gets no referral.
  if (referral && (await referralVoided(tx, projectId, referral.id)))
    return {
      state: "final",
      referral: null,
      policyVersionId: originPolicyVersionId,
      method: "subscription_origin",
      reason: "referral_voided",
      inputs: { ...inputs, referralId: referral.id },
    };
  return {
    state: "final",
    referral: referral ?? null,
    policyVersionId: originPolicyVersionId,
    method: "subscription_origin",
    reason: "subscription_origin_preserved",
    inputs,
  };
}

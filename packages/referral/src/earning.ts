import { schema } from "@refref/coredb";
import { programRoles } from "@refref/types";
import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { Effect } from "effect";
import { z } from "zod";
import { applyPurchaseAdjustments } from "./adjustments.js";
import { takeCapSlot } from "./caps.js";
import { recordRewardEvent } from "./delivery.js";
import { createFulfillment } from "./fulfillment.js";
import { addUtcMonthsClamped } from "./calculations.js";
import { resolvePaidAnchor, type PaidHistoryWait } from "./history.js";
import { lockCodeOwners, lockParty } from "./participants.js";
import { referralVoided } from "./referral-void.js";
import {
  historicalTerms,
  qualify,
  type Rule,
  type Terms,
  type Purchase,
} from "./qualification.js";
import { enrollmentContains, openEnrollments, serverNow } from "./programs.js";
import {
  operation,
  retryAt,
  transaction,
  type Principal,
  type Transaction,
} from "./service.js";
import {
  addCounts,
  emptyCounts,
  runLockedItem,
  type BatchCounts,
} from "./queue.js";

type Event = typeof schema.event.$inferSelect;
type Decision = typeof schema.conversionAttribution.$inferSelect;
type Allowance = typeof schema.benefitAllowance.$inferSelect;
type Snapshot = typeof schema.rewardEvaluation.$inferInsert.calculationSnapshot;
type IntakeJsonObject = NonNullable<
  typeof schema.earnedReward.$inferInsert.typedBenefitSnapshot
>;

/**
 * The allowance of `participantId` for the rule and its role: the referee of
 * a referral rule, or the subject of a loyalty rule. Once and lifetime
 * policies have one allowance with the empty `periodKey`.
 */
async function allowanceFor(
  tx: Transaction,
  rule: Rule,
  participantId: string,
) {
  const identity = {
    projectId: rule.projectId,
    participantId,
    programId: rule.programId,
    ruleId: rule.id,
    beneficiaryRole: rule.beneficiaryRole,
    periodKey: "",
  };
  await tx
    .insert(schema.benefitAllowance)
    .values(identity)
    .onConflictDoNothing({
      target: [
        schema.benefitAllowance.projectId,
        schema.benefitAllowance.participantId,
        schema.benefitAllowance.ruleId,
        schema.benefitAllowance.beneficiaryRole,
        schema.benefitAllowance.periodKey,
      ],
    });
  const [allowance] = await tx
    .select()
    .from(schema.benefitAllowance)
    .where(
      and(
        eq(schema.benefitAllowance.projectId, rule.projectId),
        eq(schema.benefitAllowance.participantId, participantId),
        eq(schema.benefitAllowance.ruleId, rule.id),
        eq(schema.benefitAllowance.beneficiaryRole, rule.beneficiaryRole),
        eq(schema.benefitAllowance.periodKey, identity.periodKey),
      ),
    )
    .for("update");
  if (!allowance) throw new Error("Allowance insert returned no row.");
  return allowance;
}

/** The unit of custom terms, as a custom Reward keeps it. */
async function customUnitSnapshot(tx: Transaction, terms: Terms) {
  const [unit] = await tx
    .select()
    .from(schema.customUnit)
    .where(
      and(
        eq(schema.customUnit.projectId, terms.projectId),
        eq(schema.customUnit.id, terms.customUnitId!),
      ),
    )
    .for("share");
  if (!unit) throw new Error("Custom terms lost their unit.");
  return {
    customUnitId: unit.id,
    unitKey: unit.key,
    unitName: unit.name,
    unitNamePlural: unit.namePlural,
  };
}

/**
 * One rule for one Event. A referrer or referee rule evaluates the attributed
 * decision, `attribution`; a subject rule evaluates the Event alone and
 * records no decision. A referrer rule earns only when
 * `referrerEnrolled`; else it is `referrer_not_enrolled`
 * before the allowance, so it waits for no paid history.
 */
async function evaluateRule(
  tx: Transaction,
  event: Event,
  rule: Rule,
  attribution: Decision | null,
  versions: Terms[],
  referrerEnrolled: boolean,
  purchase?: Purchase,
): Promise<PaidHistoryWait | null> {
  const [existing] = await tx
    .select({ id: schema.rewardEvaluation.id })
    .from(schema.rewardEvaluation)
    .where(
      and(
        eq(schema.rewardEvaluation.projectId, event.projectId),
        eq(schema.rewardEvaluation.eventId, event.id),
        eq(schema.rewardEvaluation.ruleId, rule.id),
        eq(schema.rewardEvaluation.beneficiaryRole, rule.beneficiaryRole),
      ),
    );
  if (existing) return null;
  const terms = historicalTerms(versions, event.occurredAt);
  const qualification = qualify(terms, purchase);
  let reason = qualification.reason;
  if (!reason && rule.beneficiaryRole === "referrer" && !referrerEnrolled)
    reason = "referrer_not_enrolled";
  let allowance: Allowance | undefined;
  if (!reason) {
    allowance = await allowanceFor(tx, rule, event.participantId);
    // A finalized anchor is final: a later purchase reads no paid history, and
    // a late earlier purchase evaluates against it.
    if (allowance.anchorState === "unresolved" && purchase) {
      const anchor = await resolvePaidAnchor(
        tx,
        rule,
        versions,
        event.participantId,
        allowance.id,
        purchase.paidAt,
      );
      if ("pending" in anchor) return anchor.pending;
      allowance = anchor.allowance;
    } else if (allowance.anchorState === "unresolved") {
      const [anchored] = await tx
        .update(schema.benefitAllowance)
        .set({
          anchorState: "finalized",
          anchorEventId: event.id,
          anchorAt: event.occurredAt,
          anchorBasis: "event",
          anchorEvidence: {
            termsVersionId: terms.id,
            conversionAttributionId: attribution?.id ?? null,
          },
        })
        .where(eq(schema.benefitAllowance.id, allowance.id))
        .returning();
      if (!anchored) throw new Error("Event allowance update returned no row.");
      allowance = anchored;
    }
    // A discount is earned once: its duration is how long the code lasts,
    // not a time in which it is earned again.
    const once =
      terms.durationMode === "once" || terms.benefitKind === "discount";
    if (once && allowance.anchorEventId !== event.id)
      reason = "once_allowance_consumed";
    else if (
      !once &&
      terms.durationMode === "fixed" &&
      (event.occurredAt < allowance.anchorAt! ||
        event.occurredAt >=
          addUtcMonthsClamped(allowance.anchorAt!, terms.durationMonths!))
    )
      reason = "outside_reward_period";
    if (!reason && once) {
      if (allowance.onceClaimEventId && allowance.onceClaimEventId !== event.id)
        reason = "once_allowance_consumed";
      else if (!allowance.onceClaimEventId) {
        await tx
          .update(schema.benefitAllowance)
          .set({ onceClaimEventId: event.id })
          .where(eq(schema.benefitAllowance.id, allowance.id));
      }
    }
  }
  const benefit = qualification.benefit;
  if (
    !reason &&
    benefit.supported &&
    (benefit.amountMinor === 0n ||
      (benefit.typedBenefitSnapshot?.kind === "percentage_discount" &&
        benefit.typedBenefitSnapshot.rateBps === 0))
  )
    reason = "amount_zero";
  // The referrer of the Referral; or the participant of the Event, as its
  // referee or as the subject of a loyalty Program.
  const beneficiaryParticipantId =
    rule.beneficiaryRole === "referrer"
      ? attribution!.referrerParticipantId!
      : event.participantId;
  // A custom Reward keeps the key and the names of its unit at earning;
  // the share lock holds them until the Reward commits.
  let typedBenefitSnapshot: IntakeJsonObject | undefined = benefit.supported
    ? benefit.typedBenefitSnapshot
    : undefined;
  if (
    !reason &&
    benefit.supported &&
    benefit.typedBenefitSnapshot?.kind === "fixed_quantity"
  )
    typedBenefitSnapshot = {
      ...benefit.typedBenefitSnapshot,
      ...(await customUnitSnapshot(tx, terms)),
    };
  // The cap counts the Rewards of the beneficiary from the rule, across its
  // versions; its row lock serializes concurrent earning.
  if (!reason && benefit.supported) {
    const taken = await takeCapSlot(
      tx,
      {
        projectId: rule.projectId,
        ruleId: rule.id,
        beneficiaryParticipantId,
      },
      terms.maxRewardsPerBeneficiary,
    );
    if (!taken) reason = "beneficiary_cap_reached";
  }
  const snapshot: Snapshot = {
    conversionAttributionId: attribution?.id ?? null,
    policyVersionId: attribution?.policyVersionId ?? null,
    termsVersionId: terms.id,
    beneficiaryRole: rule.beneficiaryRole,
    beneficiaryParticipantId,
    terms: {
      calculation: terms.calculation,
      fixedAmountMinor: terms.fixedAmountMinor?.toString() ?? null,
      currency: terms.currency,
      currencyExponent: terms.currencyExponent,
      rateBps: terms.rateBps,
      durationMode: terms.durationMode,
      durationMonths: terms.durationMonths,
      roundingPolicy: terms.roundingPolicy,
      refundPolicy: terms.refundPolicy,
      enabled: terms.enabled,
    },
    purchase: purchase
      ? {
          id: purchase.id,
          commissionableAmountMinor:
            purchase.commissionableAmountMinor.toString(),
          paidAmountMinor: purchase.paidAmountMinor.toString(),
          currency: purchase.currency,
          currencyExponent: purchase.currencyExponent,
          paidAt: purchase.paidAt.toISOString(),
        }
      : null,
    allowanceId: allowance?.id ?? null,
    anchorEventId: allowance?.anchorEventId ?? null,
    anchorAt: allowance?.anchorAt?.toISOString() ?? null,
    calculation: !benefit.supported
      ? { unsupported: benefit.reason }
      : benefit.typedBenefitSnapshot
        ? // The fallback only narrows the type; the snapshot is set here.
          (typedBenefitSnapshot ?? benefit.typedBenefitSnapshot)
        : {
            amountMinor: benefit.amountMinor.toString(),
            currency: benefit.currency,
            currencyExponent: benefit.currencyExponent,
          },
  };
  const [evaluation] = await tx
    .insert(schema.rewardEvaluation)
    .values({
      projectId: event.projectId,
      eventId: event.id,
      participantId: event.participantId,
      conversionAttributionId: attribution?.id ?? null,
      programId: rule.programId,
      ruleId: rule.id,
      termsVersionId: terms.id,
      beneficiaryRole: rule.beneficiaryRole,
      allowanceId: allowance?.id,
      outcome: reason ? "no_reward" : "earned",
      reason: reason ?? "qualified",
      calculationSnapshot: snapshot,
    })
    .returning();
  if (!evaluation) throw new Error("Reward evaluation insert returned no row.");
  if (!reason && benefit.supported) {
    const [reward] = await tx
      .insert(schema.earnedReward)
      .values({
        projectId: event.projectId,
        evaluationId: evaluation.id,
        participantId: event.participantId,
        programId: rule.programId,
        ruleId: rule.id,
        termsVersionId: terms.id,
        allowanceId: allowance!.id,
        beneficiaryRole: rule.beneficiaryRole,
        beneficiaryParticipantId,
        benefitKind: terms.benefitKind,
        purchaseId: purchase?.id,
        amountMinor: benefit.amountMinor,
        currency: benefit.currency,
        currencyExponent: benefit.currencyExponent,
        typedBenefitSnapshot,
      })
      .returning({ id: schema.earnedReward.id });
    if (!reward) throw new Error("Earned Reward insert returned no row.");
    await createFulfillment(tx, {
      projectId: rule.projectId,
      id: reward.id,
      programId: rule.programId,
      benefitKind: terms.benefitKind,
    });
    await recordRewardEvent(tx, rule.projectId, reward.id, "reward.earned");
  }
  return null;
}

/**
 * One selected Event. The locks come first, in the order of attribution and
 * intake, then the Event is read. The evaluation runs in a savepoint
 * (`runLockedItem`).
 */
async function processRewardEvent(
  tx: Transaction,
  projectId: string,
  eventId: string,
  cutoff: Date,
  counts: BatchCounts,
) {
  // Intake, evidence completion, and paid history take the party lock of the
  // participant of the Event. Its read form keeps their accepted history
  // stable through evaluation; it is the first participant lock.
  const [owner] = await tx
    .select({ participantId: schema.event.participantId })
    .from(schema.event)
    .where(
      and(eq(schema.event.projectId, projectId), eq(schema.event.id, eventId)),
    );
  if (!owner) return;
  await lockParty(tx, projectId, owner.participantId, "share");
  // The attribution pass writes the decision under the party lock, so it
  // cannot change now. The code-owner lock on its referrer keeps the
  // referrer's enrollments until the commit.
  const [decision] = await tx
    .select()
    .from(schema.conversionAttribution)
    .where(
      and(
        eq(schema.conversionAttribution.projectId, projectId),
        eq(schema.conversionAttribution.eventId, eventId),
      ),
    );
  if (decision?.referrerParticipantId)
    await lockCodeOwners(tx, projectId, [decision.referrerParticipantId]);
  // A referral void takes the party lock of the referee, the participant of
  // the Event, so it cannot change now.
  const voided = decision?.referralId
    ? await referralVoided(tx, projectId, decision.referralId)
    : false;
  // New rule publication takes Project UPDATE, then timestamps its first terms.
  await tx
    .select({ id: schema.project.id })
    .from(schema.project)
    .where(eq(schema.project.id, projectId))
    .for("share");
  const [purchase] = await tx
    .select()
    .from(schema.purchase)
    .where(
      and(
        eq(schema.purchase.projectId, projectId),
        eq(schema.purchase.eventId, eventId),
      ),
    )
    .for("update");
  // Only a purchase has a Purchase row. An operation lock serializes duplicate
  // workers without taking an Event row ahead of the party lock of evidence
  // intake.
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["reward-event", projectId, eventId])}, 0))`,
  );
  const [event] = await tx
    .select()
    .from(schema.event)
    .where(
      and(eq(schema.event.projectId, projectId), eq(schema.event.id, eventId)),
    );
  if (
    !event ||
    event.processingState === "complete" ||
    event.nextAttemptAt > cutoff
  )
    return;
  await runLockedItem(tx, projectId, schema.event, event, counts, (sp) =>
    evaluateEvent(sp, event, decision, purchase, voided),
  );
}

/**
 * The rules that evaluate `event`, each with the decision it
 * evaluates: the referrer and referee rules of the Program of the attributed
 * decision, and the subject rules of every Program in which the participant
 * of the Event is enrolled at the Event, which need no decision. A decision
 * on a voided referral evaluates no referrer or referee rule.
 */
async function rulesFor(
  tx: Transaction,
  event: Event,
  decision: Decision | undefined,
  referralVoided: boolean,
): Promise<{ rule: Rule; attribution: Decision | null }[]> {
  const { projectId } = event;
  const current = and(
    eq(schema.benefitRule.projectId, projectId),
    eq(schema.benefitRule.eventType, event.type),
    lte(schema.benefitRule.initialEffectiveAt, event.occurredAt),
  );
  const referralRules =
    decision?.outcome === "attributed" && !referralVoided
      ? await tx
          .select()
          .from(schema.benefitRule)
          .where(
            and(
              current,
              eq(schema.benefitRule.programId, decision.programId!),
              inArray(schema.benefitRule.beneficiaryRole, [
                ...programRoles.referral,
              ]),
            ),
          )
          .orderBy(asc(schema.benefitRule.id))
          .for("share")
      : [];
  const subjectRules = await tx
    .select({ rule: schema.benefitRule })
    .from(schema.benefitRule)
    .innerJoin(
      schema.programEnrollment,
      and(
        eq(schema.programEnrollment.projectId, schema.benefitRule.projectId),
        eq(schema.programEnrollment.programId, schema.benefitRule.programId),
        eq(schema.programEnrollment.participantId, event.participantId),
        enrollmentContains(event.occurredAt),
      ),
    )
    .where(and(current, eq(schema.benefitRule.beneficiaryRole, "subject")))
    .orderBy(asc(schema.benefitRule.id))
    .for("share", { of: schema.benefitRule });
  const rules = [
    ...referralRules.map((rule) => ({ rule, attribution: decision! })),
    ...subjectRules.map(({ rule }) => ({ rule, attribution: null })),
  ];
  // An ended Program earns nothing from an Event at or after its end;
  // Rewards of earlier Events are kept. A paused Program keeps earning.
  const programIds = [...new Set(rules.map(({ rule }) => rule.programId))];
  if (programIds.length === 0) return rules;
  const ended = new Set(
    (
      await tx
        .select({
          id: schema.program.id,
          status: schema.program.status,
          endDate: schema.program.endDate,
        })
        .from(schema.program)
        .where(
          and(
            eq(schema.program.projectId, projectId),
            inArray(schema.program.id, programIds),
          ),
        )
    )
      .filter(
        (program) =>
          program.status === "ended" &&
          program.endDate &&
          program.endDate <= event.occurredAt,
      )
      .map((program) => program.id),
  );
  return rules.filter(({ rule }) => !ended.has(rule.programId));
}

/**
 * Evaluates each rule of the Event, then applies the adjustments. The subject
 * rules run as soon as the Event has occurred; the referrer and referee rules
 * run once its decision exists. A referrer earns only while it
 * holds an open enrollment in the Program of the decision when RefRef
 * evaluates the Event, not when the Event occurred. An Event
 * without its decision keeps the state of the attribution pass, which owns
 * its wait; every Event gets a decision.
 */
async function evaluateEvent(
  tx: Transaction,
  event: Event,
  decision: Decision | undefined,
  purchase: Purchase | undefined,
  referralVoided: boolean,
) {
  const { projectId } = event;
  const now = await serverNow(tx);
  const awaitsDecision = !decision;
  // A future Event waits until it occurs.
  if (event.occurredAt > now) {
    if (!awaitsDecision)
      await tx
        .update(schema.event)
        .set({
          processingReason: "fact_in_future",
          attemptCount: event.attemptCount + 1,
          nextAttemptAt: event.occurredAt,
        })
        .where(eq(schema.event.id, event.id));
    return "pending";
  }
  let pending: PaidHistoryWait | null = null;
  // The code-owner lock of `processRewardEvent` keeps the enrollments of the
  // referrer until the commit.
  const referrerEnrolled =
    decision?.outcome === "attributed" &&
    (
      await openEnrollments(tx, projectId, decision.referrerParticipantId!, now)
    ).some((row) => row.enrollment.programId === decision.programId);
  for (const { rule, attribution } of await rulesFor(
    tx,
    event,
    decision,
    referralVoided,
  )) {
    const versions = await tx
      .select()
      .from(schema.rewardTermsVersion)
      .where(
        and(
          eq(schema.rewardTermsVersion.projectId, projectId),
          eq(schema.rewardTermsVersion.ruleId, rule.id),
        ),
      )
      .orderBy(desc(schema.rewardTermsVersion.effectiveAt));
    const reason = await evaluateRule(
      tx,
      event,
      rule,
      attribution,
      versions,
      referrerEnrolled,
      purchase,
    );
    pending ??= reason;
  }
  if (purchase) await applyPurchaseAdjustments(tx, purchase);
  if (awaitsDecision) return "pending";
  await tx
    .update(schema.event)
    .set({
      processingState: pending ? "pending" : "complete",
      processingReason: pending,
      attemptCount: event.attemptCount + 1,
      nextAttemptAt: pending ? retryAt(now, event.attemptCount) : now,
    })
    .where(eq(schema.event.id, event.id));
  return pending ? "pending" : "finalized";
}

const batchSchema = z.strictObject({
  projectId: z.string().min(1),
  limit: z.number().int().min(1).max(500).default(100),
  now: z.date().optional(),
});

export const processRewardBatch = (principal: Principal, input: unknown) =>
  Effect.gen(function* () {
    const batch = yield* operation(
      batchSchema,
      principal,
      input,
      async (tx, body) => {
        const cutoff = body.now ?? (await serverNow(tx));
        // Every due pending Event: its subject rules do not wait for its
        // decision.
        const events = await tx
          .select({ id: schema.event.id })
          .from(schema.event)
          .where(
            and(
              eq(schema.event.projectId, body.projectId),
              eq(schema.event.processingState, "pending"),
              lte(schema.event.nextAttemptAt, cutoff),
            ),
          )
          // Events decided in one attribution pass share one time; take
          // them in occurrence order.
          .orderBy(
            asc(schema.event.nextAttemptAt),
            asc(schema.event.occurredAt),
            asc(schema.event.id),
          )
          .limit(body.limit);
        return { ...body, cutoff, events };
      },
    );
    const counts = emptyCounts();
    for (const event of batch.events)
      addCounts(
        counts,
        yield* transaction(principal, batch.projectId, async (tx) => {
          const own = emptyCounts();
          await processRewardEvent(
            tx,
            batch.projectId,
            event.id,
            batch.cutoff,
            own,
          );
          return own;
        }),
      );
    return counts;
  });

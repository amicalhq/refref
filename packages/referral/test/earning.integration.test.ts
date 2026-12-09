import { randomUUID } from "node:crypto";
import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { beneficiaryRoles, rulePurposes } from "@refref/types";
import { and, eq, like, sql } from "drizzle-orm";
import type { WebhookEventData } from "@refref/api-contracts/v1";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import {
  createLoyaltyProgram,
  createWorkspaceProject,
  migratedDatabase,
} from "../../coredb/test/tenant-world.js";
import { processRewardBatch } from "../src/earning.js";
import {
  intakePurchaseAdjustment,
  processAdjustmentBatch,
} from "../src/adjustments.js";
import { intakeEvent } from "../src/events.js";
import { identifyHandle } from "../src/identify.js";
import { submitPaidHistory } from "../src/evidence.js";
import { lockParty, lockProgramParticipant } from "../src/participants.js";
import { processAttributionBatch } from "../src/processing.js";
import { endEnrollment, enrollParticipant } from "../src/programs.js";
import {
  apiSourceKey,
  principalRef,
  type Principal,
  type ReferralError,
} from "../src/service.js";
import { rewardLedger } from "../src/ledger.js";
import { voidReward } from "../src/rewards.js";
import { intakeSubscriptionFact } from "../src/subscriptions.js";
import { hold, lockWaiters, waitingFor } from "./helpers.js";
import { processed } from "./tenant-facts.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let client: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
let sequence = 0;
const secret = "earning-integration-project-signing-secret";
const start = new Date("2024-01-01T00:00:00Z");
const date = (value: string) => new Date(`${value}T12:00:00.000Z`);
const cutoff = () => new Date(Date.now() + 86_400_000);
/** The referee of each fixture: a group participant. */
const referee = { kind: "group" as const, externalId: "referee" };

beforeAll(async () => {
  cluster = await startPostgres();
  client = await migratedDatabase(cluster, "earning");
  db = drizzle(client, { schema });
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});

async function accepted<A>(
  operation: Effect.Effect<A, ReferralError, Database>,
) {
  const result = await Effect.runPromise(
    operation.pipe(
      Effect.match({
        onFailure: (error) => ({ ok: false as const, error }),
        onSuccess: (value) => ({ ok: true as const, value }),
      }),
      Effect.provideService(Database, db),
    ),
  );
  if (!result.ok) throw result.error;
  return result.value;
}

/**
 * A Project where the group participant `referee` signs up through the code of
 * an individual referrer. With `selfReferral`, the code belongs to the referee.
 */
async function fixture({ selfReferral = false } = {}) {
  const key = `earning-${++sequence}`;
  const { workspaceId, projectId, programId } = await createWorkspaceProject(
    client,
    key,
    secret,
  );
  const referrerParticipantId = `${key}-referrer`;
  const enrollmentId = `${key}-enrollment`;
  const refCodeId = `${key}-code`;
  const touchId = `${key}-touch`;
  const handleId = `${key}-handle`;
  const principal: Principal = {
    workspaceId,
    kind: "api_key",
    id: "trusted-earning-backend",
    environment: "live",
  };
  // Historical records represent publication/capture at their original server
  // times. We never backdate a current operation or seed a financial allowance
  // or claim. The API source exists from the start of history.
  await db.insert(schema.sourceNamespace).values({
    projectId,
    ...apiSourceKey,
    createdAt: start,
  });
  await db.insert(schema.attributionPolicyVersion).values({
    projectId,
    version: 1,
    publishedAt: start,
    effectiveAt: start,
    windowDays: 90,
    selectionMode: "last_touch",
    preservationMode: "preserve_recorded_lead",
    author: principalRef(principal),
    changeNote: "Historical policy",
  });
  await db.insert(schema.participant).values({
    id: referrerParticipantId,
    projectId,
    ...(selfReferral
      ? referee
      : { kind: "individual", externalId: referrerParticipantId }),
    provenance: { principal: "system:seed", operation: "earning-test" },
  });
  await db.insert(schema.programEnrollment).values({
    id: enrollmentId,
    projectId,
    participantId: referrerParticipantId,
    programId,
    startsAt: start,
  });
  await db.insert(schema.referralCode).values({
    id: refCodeId,
    projectId,
    code: refCodeId,
    participantId: referrerParticipantId,
    programId,
  });
  // The referee's browser clicked at the start of history and was
  // identified to the referee at its signup.
  await db
    .insert(schema.handle)
    .values({ id: handleId, projectId, kind: "browser" });
  await db.insert(schema.touch).values({
    id: touchId,
    projectId,
    kind: "click",
    refCodeId,
    enrollmentId,
    participantId: referrerParticipantId,
    programId,
    occurredAt: start,
    receivedAt: start,
    sourceKey: touchId,
    handoffDigest: touchId,
    handleId,
    attachedAt: start,
  });
  await accepted(
    identifyHandle(principal, {
      projectId,
      handle: handleId,
      participant: referee,
      observedAt: date("2024-01-02").toISOString(),
    }),
  );
  const signup = await accepted(
    intakeEvent(principal, {
      type: "signup",
      projectId,
      sourceEventId: "signup:referee",
      participant: referee,
      occurredAt: date("2024-01-02").toISOString(),
    }),
  );
  await processed(
    db,
    processAttributionBatch(principal, { projectId, now: cutoff() }),
  );
  return {
    principal,
    projectId,
    programId,
    referrerParticipantId,
    enrollmentId,
    participantId: signup.participantId,
    signupEventId: signup.eventId,
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
type TermsRow = typeof schema.rewardTermsVersion.$inferInsert;
async function rule(
  f: Fixture,
  options: {
    eventType?: string;
    beneficiaryRole?: (typeof beneficiaryRoles)[number];
    purpose?: (typeof rulePurposes)[number];
    benefitKind?: "cash" | "credit" | "discount";
    initialEffectiveAt?: Date;
    programId?: string;
    terms?: Partial<TermsRow>;
  } = {},
) {
  const eventType = options.eventType ?? "purchase";
  const beneficiaryRole = options.beneficiaryRole ?? "referrer";
  const benefitKind = options.benefitKind ?? "cash";
  const initialEffectiveAt = options.initialEffectiveAt ?? start;
  const programId = options.programId ?? f.programId;
  const [program] = await db
    .select({ kind: schema.program.kind })
    .from(schema.program)
    .where(eq(schema.program.id, programId));
  if (!program) throw new Error("Missing fixture Program");
  const [created] = await db
    .insert(schema.benefitRule)
    .values({
      projectId: f.projectId,
      programId,
      programKind: program.kind,
      eventType,
      beneficiaryRole,
      purpose: options.purpose ?? "primary",
      name: `${eventType} ${beneficiaryRole} reward`,
      initialEffectiveAt,
    })
    .returning();
  if (!created) throw new Error("Missing fixture rule");
  await version(f, created.id, 1, initialEffectiveAt, {
    programId: created.programId,
    beneficiaryRole,
    benefitKind,
    ...options.terms,
  });
  return created.id;
}
/** A loyalty Program of the Project; `participantIds` (by default the referee) enroll from the start of history. */
const loyaltyProgram = (f: Fixture, participantIds = [f.participantId]) =>
  createLoyaltyProgram(db, f.projectId, participantIds);
/** A group participant of the Project that no referral names. */
async function member(f: Fixture, externalId: string) {
  const [row] = await db
    .insert(schema.participant)
    .values({
      projectId: f.projectId,
      kind: "group",
      externalId,
      provenance: { principal: "system:seed", operation: "earning-test" },
    })
    .returning({ id: schema.participant.id });
  if (!row) throw new Error("Missing fixture participant");
  return { id: row.id, ref: { kind: "group" as const, externalId } };
}
/** A tenant-defined Event of `participant`. */
async function review(
  f: Fixture,
  participant: { kind: "group"; externalId: string },
  key: string,
  occurredAt: Date,
) {
  return accepted(
    intakeEvent(f.principal, {
      type: "custom_review",
      projectId: f.projectId,
      sourceEventId: `review:${key}`,
      participant,
      occurredAt: occurredAt.toISOString(),
    }),
  );
}
async function version(
  f: Fixture,
  ruleId: string,
  number: number,
  effectiveAt: Date,
  overrides: Partial<TermsRow> = {},
) {
  const [created] = await db
    .insert(schema.rewardTermsVersion)
    .values({
      projectId: f.projectId,
      programId: f.programId,
      ruleId,
      beneficiaryRole: "referrer",
      benefitKind: "cash",
      version: number,
      publishedAt: effectiveAt,
      effectiveAt,
      enabled: true,
      calculation: "fixed",
      fixedAmountMinor: 100n,
      currency: "USD",
      currencyExponent: 2,
      rateBps: null,
      durationMode: "once",
      durationMonths: null,
      roundingPolicy: "half_up",
      refundPolicy: "proportional",
      author: principalRef(f.principal),
      changeNote: "Historical terms",
      ...overrides,
    })
    .returning();
  if (!created) throw new Error("Missing fixture version");
  return created.id;
}

async function paid(
  f: Fixture,
  resource: string,
  paidAt: Date,
  options: {
    amount?: string;
    currency?: string;
    exponent?: number;
    unresolvedSubscription?: boolean;
    subscription?: string;
    processAttribution?: boolean;
  } = {},
) {
  const amount = options.amount ?? "10000";
  const body = {
    type: "purchase",
    projectId: f.projectId,
    participant: referee,
    purchase: {
      resourceType: "invoice",
      externalResourceId: resource,
      paidAt: paidAt.toISOString(),
      externalSubscriptionId: options.unresolvedSubscription
        ? "unresolved-contract"
        : options.subscription,
      currency: options.currency ?? "USD",
      currencyExponent: options.exponent ?? 2,
      paidAmountMinor: amount,
      taxMinor: "0",
      commissionableAmountMinor: amount,
    },
  };
  const result = await accepted(intakeEvent(f.principal, body));
  if (options.processAttribution !== false)
    await processed(
      db,
      processAttributionBatch(f.principal, {
        projectId: f.projectId,
        now: cutoff(),
      }),
    );
  return {
    eventId: result.eventId,
    resourceType: "invoice" as const,
    externalResourceId: resource,
  };
}
type Paid = Awaited<ReturnType<typeof paid>>;
/**
 * A proof of the referee; one proof serves every purchase rule. The tenant
 * sends it, so it covers the purchases of every source of the Project.
 */
async function history(
  f: Fixture,
  purchases: Paid[],
  through: Date,
  options: {
    from?: Date;
    complete?: boolean;
    supersedesEvidenceId?: string;
  } = {},
) {
  return accepted(
    submitPaidHistory(f.principal, {
      projectId: f.projectId,
      sourceEvidenceId: randomUUID(),
      participant: referee,
      supersedesEvidenceId: options.supersedesEvidenceId,
      coverage: {
        from: (options.from ?? start).toISOString(),
        through: through.toISOString(),
        complete: options.complete ?? true,
        purchaseKeys: purchases.map(({ resourceType, externalResourceId }) => ({
          resourceType,
          externalResourceId,
        })),
      },
      sourceSnapshot: {
        verifiedSource: "complete billing ledger",
        fixture: f.projectId,
      },
    }),
  );
}
const drain = (f: Fixture) =>
  processed(
    db,
    processRewardBatch(f.principal, { projectId: f.projectId, now: cutoff() }),
  );
/** The attribution pass, which decides every Event. */
const attribute = (f: Fixture) =>
  processed(
    db,
    processAttributionBatch(f.principal, {
      projectId: f.projectId,
      now: cutoff(),
    }),
  );
/** Ends the enrollment of the referrer now, as an operator does. */
const endReferrer = (f: Fixture) =>
  accepted(
    endEnrollment(f.principal, {
      projectId: f.projectId,
      enrollmentId: f.enrollmentId,
    }),
  );
const rewards = (f: Fixture) =>
  db
    .select()
    .from(schema.earnedReward)
    .where(eq(schema.earnedReward.projectId, f.projectId));
const evaluations = (f: Fixture) =>
  db
    .select()
    .from(schema.rewardEvaluation)
    .where(eq(schema.rewardEvaluation.projectId, f.projectId));
const allowances = (f: Fixture) =>
  db
    .select()
    .from(schema.benefitAllowance)
    .where(eq(schema.benefitAllowance.projectId, f.projectId));
const events = (f: Fixture) =>
  db.select().from(schema.event).where(eq(schema.event.projectId, f.projectId));
const percentage = {
  calculation: "percentage" as const,
  fixedAmountMinor: null,
  currency: null,
  currencyExponent: null,
  rateBps: 1000,
};

describe("canonical reward earning", () => {
  it("keeps February pending until authoritative January history arrives, even under competing workers", async () => {
    const f = await fixture();
    await rule(f);
    const february = await paid(f, "february", date("2024-02-10"));
    await drain(f);
    expect(await rewards(f)).toHaveLength(0);
    expect((await allowances(f))[0]?.anchorState).toBe("unresolved");
    const january = await paid(f, "january", date("2024-01-10"));
    await history(f, [february, january], date("2024-02-10"));
    await Promise.all([drain(f), drain(f), drain(f)]);
    expect(await rewards(f)).toHaveLength(1);
    expect((await allowances(f))[0]).toMatchObject({
      anchorEventId: january.eventId,
      onceClaimEventId: january.eventId,
    });
    expect(
      (await evaluations(f)).find((e) => e.eventId === february.eventId)
        ?.reason,
    ).toBe("once_allowance_consumed");
  });

  it.each(["incomplete", "missing_key", "extra_key"] as const)(
    "keeps %s history pending",
    async (problem) => {
      const f = await fixture();
      await rule(f);
      const first = await paid(f, "first", date("2024-01-10"));
      let manifest = [first];
      if (problem === "missing_key") manifest = [];
      if (problem === "extra_key")
        manifest.push({ ...first, externalResourceId: "not-delivered" });
      await history(f, manifest, date("2024-01-10"), {
        complete: problem !== "incomplete",
      });
      await drain(f);
      expect(await rewards(f)).toHaveLength(0);
      expect(await evaluations(f)).toHaveLength(0);
      expect(
        (await events(f)).find((e) => e.id === first.eventId)?.processingState,
      ).toBe("pending");
    },
  );

  it("does not skip a possible earlier purchase whose Subscription attribution is unresolved", async () => {
    const f = await fixture();
    await rule(f);
    const earlier = await paid(f, "origin-missing", date("2024-01-09"), {
      unresolvedSubscription: true,
    });
    const later = await paid(f, "later", date("2024-01-10"));
    await history(f, [earlier, later], date("2024-01-10"));
    await drain(f);
    expect(
      (await events(f)).find((e) => e.id === later.eventId)?.processingReason,
    ).toBe("historical_attribution_pending");
    expect((await allowances(f))[0]?.anchorState).toBe("unresolved");
  });

  it("does not let a purchase before the recorded lead hold a later anchor", async () => {
    const f = await fixture();
    await rule(f);
    // Paid after the rule takes effect and before the lead binds at 2024-01-02.
    const beforeLead = await paid(f, "before-lead", date("2024-01-01"));
    const later = await paid(f, "later", date("2024-01-10"));
    await history(f, [beforeLead, later], date("2024-01-10"));
    await drain(f);
    expect(
      await db
        .select({
          outcome: schema.conversionAttribution.outcome,
          reason: schema.conversionAttribution.reason,
        })
        .from(schema.conversionAttribution)
        .where(eq(schema.conversionAttribution.eventId, beforeLead.eventId)),
    ).toEqual([{ outcome: "unattributed", reason: "predates_recorded_lead" }]);
    expect((await allowances(f))[0]).toMatchObject({
      anchorState: "finalized",
      anchorEventId: later.eventId,
    });
    expect(await rewards(f)).toHaveLength(1);
  });

  it("uses binary economic-key order for equal paid timestamps regardless of delivery order", async () => {
    const f = await fixture();
    await rule(f);
    const sameTime = date("2024-01-10");
    const z = await paid(f, "a-invoice", sameTime);
    const a = await paid(f, "Z-invoice", sameTime);
    await history(f, [z, a], sameTime);
    await drain(f);
    expect((await allowances(f))[0]).toMatchObject({
      anchorEventId: a.eventId,
      onceClaimEventId: a.eventId,
    });
    expect(await rewards(f)).toHaveLength(1);
  });

  it("claims the first positive purchase when its supported monetary calculation rounds to zero", async () => {
    const f = await fixture();
    await rule(f, { terms: { ...percentage, rateBps: 1 } });
    const first = await paid(f, "tiny", date("2024-01-10"), { amount: "1" });
    const later = await paid(f, "large", date("2024-01-11"), {
      amount: "100000",
    });
    await history(f, [first, later], date("2024-01-11"));
    await drain(f);
    expect(await rewards(f)).toHaveLength(0);
    expect((await allowances(f))[0]).toMatchObject({
      anchorEventId: first.eventId,
      onceClaimEventId: first.eventId,
    });
    expect(
      (await evaluations(f)).find((e) => e.eventId === first.eventId)?.reason,
    ).toBe("amount_zero");
    expect(
      (await evaluations(f)).find((e) => e.eventId === later.eventId)?.reason,
    ).toBe("once_allowance_consumed");
  });

  it("excludes disabled versions, nonpositive revenue and incompatible currencies from anchor qualification", async () => {
    const f = await fixture();
    const ruleId = await rule(f, { terms: { enabled: false } });
    await version(f, ruleId, 2, date("2024-01-15"));
    const disabled = await paid(f, "disabled", date("2024-01-10"));
    const zero = await paid(f, "zero", date("2024-01-16"), { amount: "0" });
    const foreign = await paid(f, "foreign", date("2024-01-17"), {
      currency: "EUR",
    });
    const eligible = await paid(f, "eligible", date("2024-01-18"));
    await history(f, [disabled, zero, foreign, eligible], date("2024-01-18"));
    await drain(f);
    expect((await allowances(f))[0]?.anchorEventId).toBe(eligible.eventId);
    expect(await rewards(f)).toHaveLength(1);
    expect((await evaluations(f)).map((e) => e.reason)).toEqual(
      expect.arrayContaining([
        "terms_disabled",
        "nonpositive_revenue",
        "incompatible_currency",
        "qualified",
      ]),
    );
  });

  it("keeps earning while a Program is paused", async () => {
    const f = await fixture();
    await rule(f, { terms: { ...percentage, durationMode: "lifetime" } });
    await db
      .update(schema.program)
      .set({ status: "paused" })
      .where(eq(schema.program.id, f.programId));
    const january = await paid(f, "january", date("2024-01-10"));
    await history(f, [january], date("2024-01-10"));
    await drain(f);
    expect((await rewards(f)).map((r) => r.amountMinor)).toEqual([1000n]);
  });

  it("earns nothing from an Event at or after the end of an ended Program", async () => {
    const f = await fixture();
    await rule(f, { terms: { ...percentage, durationMode: "lifetime" } });
    await db
      .update(schema.program)
      .set({ status: "ended", endDate: date("2024-01-20") })
      .where(eq(schema.program.id, f.programId));
    const before = await paid(f, "before-end", date("2024-01-10"));
    const after = await paid(f, "after-end", date("2024-02-10"));
    await history(f, [before, after], date("2024-02-10"));
    await drain(f);
    expect(await rewards(f)).toEqual([
      expect.objectContaining({ amountMinor: 1000n }),
    ]);
    expect(
      (await evaluations(f)).filter((e) => e.eventId === after.eventId),
    ).toEqual([]);
  });

  it("uses each purchase's historical rate rather than today's terms", async () => {
    const f = await fixture();
    const ruleId = await rule(f, {
      terms: { ...percentage, rateBps: 1000, durationMode: "lifetime" },
    });
    const secondVersion = await version(f, ruleId, 2, date("2024-02-01"), {
      ...percentage,
      rateBps: 2500,
      durationMode: "lifetime",
    });
    const first = await paid(f, "january", date("2024-01-10"));
    const second = await paid(f, "february", date("2024-02-10"));
    await history(f, [first, second], date("2024-02-10"));
    await drain(f);
    expect((await rewards(f)).map((r) => r.amountMinor).sort()).toEqual([
      1000n,
      2500n,
    ]);
    expect(
      (await evaluations(f)).find((e) => e.eventId === second.eventId)
        ?.termsVersionId,
    ).toBe(secondVersion);
  });

  it("prices renewals on an existing Subscription with the terms effective at each renewal", async () => {
    const f = await fixture();
    const ruleId = await rule(f, {
      terms: { ...percentage, rateBps: 1000, durationMode: "lifetime" },
    });
    // The recorded lead of the referee supplies the origin without fresh
    // evidence.
    await accepted(
      intakeSubscriptionFact(f.principal, {
        projectId: f.projectId,
        participant: referee,
        externalSubscriptionId: "contract",
        kind: "subscription.started",
        commencementPhase: "active",
        occurredAt: date("2024-01-05").toISOString(),
      }),
    );
    const january = await paid(f, "january", date("2024-01-10"), {
      subscription: "contract",
    });
    await history(f, [january], date("2024-01-10"));
    await drain(f);
    const [firstVersion] = await db
      .select({ id: schema.rewardTermsVersion.id })
      .from(schema.rewardTermsVersion)
      .where(eq(schema.rewardTermsVersion.ruleId, ruleId));
    const secondVersion = await version(f, ruleId, 2, date("2024-02-01"), {
      ...percentage,
      rateBps: 2500,
      durationMode: "lifetime",
    });
    const february = await paid(f, "february", date("2024-02-10"), {
      subscription: "contract",
    });
    const march = await paid(f, "march", date("2024-03-10"), {
      subscription: "contract",
    });
    await drain(f);
    const decisions = await db
      .select()
      .from(schema.conversionAttribution)
      .where(eq(schema.conversionAttribution.projectId, f.projectId));
    for (const renewal of [january, february, march])
      expect(
        decisions.find((d) => d.eventId === renewal.eventId),
      ).toMatchObject({ outcome: "attributed", method: "subscription_origin" });
    const byEvent = new Map((await evaluations(f)).map((e) => [e.eventId, e]));
    expect(byEvent.get(january.eventId)).toMatchObject({
      outcome: "earned",
      termsVersionId: firstVersion!.id,
    });
    for (const renewal of [february, march])
      expect(byEvent.get(renewal.eventId)).toMatchObject({
        outcome: "earned",
        termsVersionId: secondVersion,
      });
    expect((await rewards(f)).map((r) => r.amountMinor).sort()).toEqual([
      1000n,
      2500n,
      2500n,
    ]);
    expect(await allowances(f)).toMatchObject([
      { ruleId, anchorEventId: january.eventId },
    ]);
  });

  it("does not reopen a once allowance after a full refund of its claimed purchase", async () => {
    const f = await fixture();
    await rule(f);
    const first = await paid(f, "refunded", date("2024-01-10"));
    await history(f, [first], date("2024-01-10"));
    await drain(f);
    const earned = await rewards(f);
    expect(earned).toMatchObject([{ amountMinor: 100n }]);
    await accepted(
      intakePurchaseAdjustment(f.principal, {
        projectId: f.projectId,
        externalOperationId: "refund:full",
        resourceType: "invoice",
        externalResourceId: first.externalResourceId,
        kind: "refund",
        occurredAt: date("2024-01-20").toISOString(),
        currency: "USD",
        eligibleBaseDeltaMinor: "-10000",
        reason: "Full refund",
        evidence: { source: "billing-ledger" },
      }),
    );
    await processed(
      db,
      processAdjustmentBatch(f.principal, {
        projectId: f.projectId,
        now: cutoff(),
      }),
    );
    expect(
      await db
        .select()
        .from(schema.rewardAdjustment)
        .where(eq(schema.rewardAdjustment.projectId, f.projectId)),
    ).toMatchObject([{ rewardId: earned[0]?.id, signedAmountMinor: -100n }]);
    const later = await paid(f, "after-refund", date("2024-02-10"));
    await drain(f);
    expect(await rewards(f)).toEqual(earned);
    expect(await allowances(f)).toMatchObject([
      { anchorEventId: first.eventId, onceClaimEventId: first.eventId },
    ]);
    expect(
      (await evaluations(f)).find((e) => e.eventId === later.eventId),
    ).toMatchObject({ reason: "once_allowance_consumed" });
  });

  it("clamps the original calendar anchor and excludes the exact fixed-period boundary", async () => {
    const f = await fixture();
    const ruleId = await rule(f, {
      terms: { durationMode: "fixed", durationMonths: 1 },
    });
    const first = await paid(f, "january-end", date("2024-01-31"));
    await history(f, [first], date("2024-01-31"));
    await drain(f);
    const boundary = await paid(f, "leap-boundary", date("2024-02-29"));
    await drain(f);
    expect(
      (await evaluations(f)).find((e) => e.eventId === boundary.eventId)
        ?.reason,
    ).toBe("outside_reward_period");
    await version(f, ruleId, 2, date("2024-03-01"), {
      durationMode: "fixed",
      durationMonths: 2,
    });
    await paid(f, "extended", date("2024-03-15"));
    await drain(f);
    expect(await rewards(f)).toHaveLength(2);
    expect((await allowances(f))[0]?.anchorEventId).toBe(first.eventId);
  });

  it("preserves the same anchor and claim across once, lifetime and once versions", async () => {
    const f = await fixture();
    const ruleId = await rule(f);
    const first = await paid(f, "first", date("2024-01-10"));
    await history(f, [first], date("2024-01-10"));
    await drain(f);
    await version(f, ruleId, 2, date("2024-02-01"), {
      durationMode: "lifetime",
    });
    await paid(f, "lifetime", date("2024-02-10"));
    await drain(f);
    await version(f, ruleId, 3, date("2024-03-01"), { durationMode: "once" });
    const third = await paid(f, "once-again", date("2024-03-10"));
    await drain(f);
    expect(await rewards(f)).toHaveLength(2);
    expect((await allowances(f))[0]).toMatchObject({
      anchorEventId: first.eventId,
      onceClaimEventId: first.eventId,
    });
    expect(
      (await evaluations(f)).find((e) => e.eventId === third.eventId)?.reason,
    ).toBe("once_allowance_consumed");
  });

  it("keeps independent referrer and referee benefits and discount Rewards separate", async () => {
    const f = await fixture();
    const referrerRule = await rule(f, {
      terms: { ...percentage, rateBps: 5000 },
    });
    await rule(f, {
      beneficiaryRole: "referee",
      benefitKind: "discount",
      terms: {
        ...percentage,
        calculation: "percentage_discount",
        rateBps: 1500,
      },
    });
    // An independent referrer benefit in the same slot is a bonus rule.
    const extraReferrerRule = await rule(f, {
      purpose: "bonus",
      benefitKind: "credit",
      terms: { fixedAmountMinor: 50n },
    });
    const first = await paid(f, "one-minor-unit", date("2024-01-10"), {
      amount: "1",
    });
    // One proof of the referee serves all three purchase rules.
    const proof = await history(f, [first], date("2024-01-10"));
    await drain(f);
    const earned = await rewards(f);
    expect(earned).toHaveLength(3);
    expect(earned.find((r) => r.ruleId === referrerRule)).toMatchObject({
      amountMinor: 1n,
      participantId: f.participantId,
      beneficiaryParticipantId: f.referrerParticipantId,
    });
    expect(earned.find((r) => r.beneficiaryRole === "referee")).toMatchObject({
      amountMinor: null,
      currency: null,
      participantId: f.participantId,
      beneficiaryParticipantId: f.participantId,
      typedBenefitSnapshot: { kind: "percentage_discount", rateBps: 1500 },
    });
    // The snapshot names the beneficiary and no self-identity.
    for (const evaluation of await evaluations(f)) {
      expect(evaluation.calculationSnapshot).toMatchObject({
        beneficiaryRole: evaluation.beneficiaryRole,
        beneficiaryParticipantId:
          evaluation.beneficiaryRole === "referrer"
            ? f.referrerParticipantId
            : f.participantId,
      });
      expect(evaluation.calculationSnapshot).not.toHaveProperty("identity");
    }
    expect(earned.find((r) => r.ruleId === extraReferrerRule)).toMatchObject({
      amountMinor: 50n,
      benefitKind: "credit",
    });
    expect((await allowances(f)).map((a) => a.anchorHistoryEvidenceId)).toEqual(
      [proof.evidenceId, proof.evidenceId, proof.evidenceId],
    );
  });

  it("creates one fulfillment record for each Reward, with the method of its kind and Program", async () => {
    const f = await fixture();
    const cashRule = await rule(f, { terms: { ...percentage, rateBps: 5000 } });
    const discountRule = await rule(f, {
      beneficiaryRole: "referee",
      benefitKind: "discount",
      terms: {
        ...percentage,
        calculation: "percentage_discount",
        rateBps: 1500,
      },
    });
    const creditRule = await rule(f, {
      purpose: "bonus",
      benefitKind: "credit",
      terms: { fixedAmountMinor: 50n },
    });
    // The operator of the Program grants account credit by hand.
    await db.insert(schema.programDeliverySettings).values({
      projectId: f.projectId,
      programId: f.programId,
      creditMethod: "manual",
    });
    const first = await paid(f, "routed", date("2024-01-10"), {
      amount: "1",
    });
    await history(f, [first], date("2024-01-10"));
    await drain(f);
    const earned = await rewards(f);
    expect(earned).toHaveLength(3);
    const records = await db
      .select()
      .from(schema.rewardFulfillment)
      .where(eq(schema.rewardFulfillment.projectId, f.projectId));
    const recordOf = (ruleId: string) => {
      const reward = earned.find((row) => row.ruleId === ruleId);
      return records.filter((record) => record.rewardId === reward?.id);
    };
    expect(recordOf(cashRule)).toEqual([
      expect.objectContaining({
        benefitKind: "cash",
        method: "manual",
        status: "pending",
        reason: "awaiting_operator",
      }),
    ]);
    expect(recordOf(discountRule)).toEqual([
      expect.objectContaining({
        method: "operator",
        status: "pending",
        reason: "awaiting_operator",
      }),
    ]);
    expect(recordOf(creditRule)).toEqual([
      expect.objectContaining({
        benefitKind: "credit",
        method: "manual",
        status: "pending",
        reason: "awaiting_operator",
      }),
    ]);
    // Each record starts its history, and the earned event carries it.
    const changes = await db
      .select()
      .from(schema.rewardFulfillmentChange)
      .where(eq(schema.rewardFulfillmentChange.projectId, f.projectId));
    expect(
      changes.map((change) => [
        change.fromStatus,
        change.toStatus,
        change.actor,
      ]),
    ).toEqual(Array(3).fill([null, "pending", "system:worker"]));
    const payloads = await db
      .select({ data: schema.webhookEvent.data })
      .from(schema.webhookEvent)
      .where(
        and(
          eq(schema.webhookEvent.projectId, f.projectId),
          like(schema.webhookEvent.type, "reward.%"),
        ),
      );
    expect(
      payloads.map(
        ({ data }) =>
          (data as WebhookEventData<"reward.earned">).reward.delivery,
      ),
    ).toEqual(
      expect.arrayContaining([
        { method: "manual", status: "pending", reason: "awaiting_operator" },
        { method: "operator", status: "pending", reason: "awaiting_operator" },
      ]),
    );
  });

  it("earns one signup benefit without a paid-history manifest", async () => {
    const f = await fixture();
    await rule(f, {
      eventType: "signup",
      beneficiaryRole: "referee",
      benefitKind: "credit",
    });
    // A participant has one signup.
    await expect(
      accepted(
        intakeEvent(f.principal, {
          type: "signup",
          projectId: f.projectId,
          sourceEventId: "signup:again",
          participant: referee,
          occurredAt: date("2024-01-03").toISOString(),
        }),
      ),
    ).rejects.toMatchObject({ code: "conflict" });
    await drain(f);
    expect(await rewards(f)).toHaveLength(1);
    expect((await allowances(f))[0]).toMatchObject({
      anchorBasis: "event",
      anchorHistoryEvidenceId: null,
      anchorEventId: f.signupEventId,
      onceClaimEventId: f.signupEventId,
    });
  });

  it("pays a subject rule on a tenant-defined type to a participant that no referral names", async () => {
    const f = await fixture();
    const reviewer = await member(f, "reviewer");
    const loyalty = await loyaltyProgram(f, [reviewer.id]);
    const ruleId = await rule(f, {
      programId: loyalty,
      eventType: "custom_review",
      beneficiaryRole: "subject",
      benefitKind: "credit",
      terms: { durationMode: "lifetime" },
    });
    const first = await review(f, reviewer.ref, "1", date("2024-01-05"));
    // The subject rule earns before the decision; the Event completes after
    // it. The type does not qualify, so the decision has no referral and the
    // Event is no acquisition.
    expect(first.processingReason).toBe("awaiting_attribution");
    await drain(f);
    expect(await rewards(f)).toHaveLength(1);
    await attribute(f);
    await drain(f);
    const second = await review(f, reviewer.ref, "2", date("2024-02-05"));
    await attribute(f);
    await drain(f);
    const earned = await rewards(f);
    expect(earned).toHaveLength(2);
    for (const reward of earned)
      expect(reward).toMatchObject({
        ruleId,
        beneficiaryRole: "subject",
        participantId: reviewer.id,
        beneficiaryParticipantId: reviewer.id,
        amountMinor: 100n,
        purchaseId: null,
      });
    expect(
      (await evaluations(f)).map((e) => [e.eventId, e.conversionAttributionId]),
    ).toEqual(
      expect.arrayContaining([
        [first.eventId, null],
        [second.eventId, null],
      ]),
    );
    expect(await allowances(f)).toMatchObject([
      {
        participantId: reviewer.id,
        beneficiaryRole: "subject",
        periodKey: "",
        anchorBasis: "event",
        anchorEventId: first.eventId,
        anchorHistoryEvidenceId: null,
        onceClaimEventId: null,
      },
    ]);
    const rows = await db
      .select({
        type: schema.event.type,
        processingState: schema.event.processingState,
        decision: schema.conversionAttribution.id,
        acquisition: schema.acquisition.id,
      })
      .from(schema.event)
      .leftJoin(
        schema.conversionAttribution,
        eq(schema.conversionAttribution.eventId, schema.event.id),
      )
      .leftJoin(
        schema.acquisition,
        eq(schema.acquisition.eventId, schema.event.id),
      )
      .where(eq(schema.event.participantId, reviewer.id));
    expect(rows).toEqual([
      {
        type: "custom_review",
        processingState: "complete",
        decision: expect.any(String) as unknown,
        acquisition: null,
      },
      {
        type: "custom_review",
        processingState: "complete",
        decision: expect.any(String) as unknown,
        acquisition: null,
      },
    ]);
    expect(
      await db
        .select()
        .from(schema.referral)
        .where(eq(schema.referral.refereeParticipantId, reviewer.id)),
    ).toHaveLength(0);
  });

  it("pays referrer and referee rules on a tenant-defined type that uses the referral", async () => {
    const f = await fixture();
    const referrerRule = await rule(f, {
      eventType: "custom_review",
      terms: { durationMode: "lifetime" },
    });
    const refereeRule = await rule(f, {
      eventType: "custom_review",
      beneficiaryRole: "referee",
      benefitKind: "credit",
    });
    const reviewed = await review(f, referee, "referred", date("2024-01-05"));
    // A participant without a referral earns from neither rule.
    const lone = await review(
      f,
      { kind: "group", externalId: "no-referral" },
      "lone",
      date("2024-01-05"),
    );
    await drain(f);
    // The referral rules wait for the decision.
    expect(await rewards(f)).toEqual([]);
    await attribute(f);
    await drain(f);
    expect(
      (await rewards(f)).map((reward) => [
        reward.ruleId,
        reward.beneficiaryParticipantId,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [referrerRule, f.referrerParticipantId],
        [refereeRule, f.participantId],
      ]),
    );
    expect(await rewards(f)).toHaveLength(2);
    expect(
      (await evaluations(f)).filter((e) => e.eventId === reviewed.eventId),
    ).toHaveLength(2);
    expect(
      (await evaluations(f)).filter((e) => e.eventId === lone.eventId),
    ).toEqual([]);
    expect(
      await events(f).then((rows) =>
        rows
          .filter((row) => [reviewed.eventId, lone.eventId].includes(row.id))
          .map((row) => row.processingState),
      ),
    ).toEqual(["complete", "complete"]);
  });

  it("holds a once claim for a subject rule as for a referral rule", async () => {
    const f = await fixture();
    const reviewer = await member(f, "once-reviewer");
    const loyalty = await loyaltyProgram(f, [reviewer.id]);
    await rule(f, {
      programId: loyalty,
      eventType: "custom_review",
      beneficiaryRole: "subject",
    });
    const first = await review(f, reviewer.ref, "once-1", date("2024-01-05"));
    const second = await review(f, reviewer.ref, "once-2", date("2024-01-06"));
    await drain(f);
    expect(await rewards(f)).toHaveLength(1);
    expect(await allowances(f)).toMatchObject([
      { anchorEventId: first.eventId, onceClaimEventId: first.eventId },
    ]);
    expect(
      (await evaluations(f)).find((e) => e.eventId === second.eventId),
    ).toMatchObject({
      outcome: "no_reward",
      reason: "once_allowance_consumed",
    });
  });

  it("pays the subject of an attributed purchase in a loyalty Program beside the referrer, and reverses it on refund", async () => {
    const f = await fixture();
    const loyalty = await loyaltyProgram(f);
    const referrerRule = await rule(f, {
      terms: { ...percentage, rateBps: 5000 },
    });
    // Points per order: cash for the subject, 10% of the eligible revenue.
    const subjectRule = await rule(f, {
      programId: loyalty,
      beneficiaryRole: "subject",
      terms: { ...percentage, rateBps: 1000, durationMode: "lifetime" },
    });
    const first = await paid(f, "loyal-order", date("2024-01-10"), {
      amount: "10000",
    });
    const proof = await history(f, [first], date("2024-01-10"));
    await drain(f);
    const earned = await rewards(f);
    expect(earned).toHaveLength(2);
    expect(earned.find((r) => r.ruleId === referrerRule)).toMatchObject({
      amountMinor: 5000n,
      beneficiaryParticipantId: f.referrerParticipantId,
    });
    const subject = earned.find((r) => r.ruleId === subjectRule);
    expect(subject).toMatchObject({
      amountMinor: 1000n,
      beneficiaryRole: "subject",
      programId: loyalty,
      participantId: f.participantId,
      beneficiaryParticipantId: f.participantId,
    });
    // The subject evaluation records no decision; its allowance anchors on
    // the proof from the rule start, with no referral in the lower bound.
    expect(
      (await evaluations(f)).find((e) => e.ruleId === subjectRule),
    ).toMatchObject({ conversionAttributionId: null, outcome: "earned" });
    expect(
      (await allowances(f)).find((a) => a.ruleId === subjectRule),
    ).toMatchObject({
      anchorBasis: "purchase",
      anchorHistoryEvidenceId: proof.evidenceId,
      anchorEvidence: { conversionAttributionId: null },
    });
    await accepted(
      intakePurchaseAdjustment(f.principal, {
        projectId: f.projectId,
        externalOperationId: "refund:half",
        resourceType: "invoice",
        externalResourceId: first.externalResourceId,
        kind: "refund",
        occurredAt: date("2024-01-20").toISOString(),
        currency: "USD",
        eligibleBaseDeltaMinor: "-5000",
        reason: "Half refund",
        evidence: { source: "billing-ledger" },
      }),
    );
    await processed(
      db,
      processAdjustmentBatch(f.principal, {
        projectId: f.projectId,
        now: cutoff(),
      }),
    );
    expect(
      (
        await db
          .select()
          .from(schema.rewardAdjustment)
          .where(eq(schema.rewardAdjustment.projectId, f.projectId))
      ).map((row) => [row.rewardId, row.signedAmountMinor]),
    ).toEqual(
      expect.arrayContaining([
        [subject?.id, -500n],
        [earned.find((r) => r.ruleId === referrerRule)?.id, -2500n],
      ]),
    );
  });

  it("pays a subject purchase rule before attribution and the referrer rule after it", async () => {
    const f = await fixture();
    const loyalty = await loyaltyProgram(f);
    const referrerRule = await rule(f);
    const subjectRule = await rule(f, {
      programId: loyalty,
      beneficiaryRole: "subject",
      benefitKind: "credit",
      terms: { durationMode: "lifetime" },
    });
    // The purchase arrives without evidence and is not attributed yet.
    const first = await paid(f, "unattributed-order", date("2024-01-10"), {
      processAttribution: false,
    });
    await history(f, [first], date("2024-01-10"));
    await drain(f);
    expect(await rewards(f)).toMatchObject([
      { ruleId: subjectRule, beneficiaryParticipantId: f.participantId },
    ]);
    const [event] = await events(f).then((rows) =>
      rows.filter((row) => row.id === first.eventId),
    );
    expect(event).toMatchObject({
      processingState: "pending",
      processingReason: "awaiting_attribution",
    });
    // The decision arrives; the referrer rule follows it and the subject rule
    // stays evaluated once.
    await processed(
      db,
      processAttributionBatch(f.principal, {
        projectId: f.projectId,
        now: cutoff(),
      }),
    );
    await drain(f);
    expect((await rewards(f)).map((r) => r.ruleId).sort()).toEqual(
      [referrerRule, subjectRule].sort(),
    );
    expect(
      (await evaluations(f)).filter((e) => e.ruleId === subjectRule),
    ).toHaveLength(1);
    expect(
      await events(f).then((rows) =>
        rows.filter((row) => row.id === first.eventId),
      ),
    ).toMatchObject([{ processingState: "complete" }]);
  });

  it("holds a tenant-defined Event until it occurs", async () => {
    const f = await fixture();
    const reviewer = await member(f, "future-reviewer");
    const loyalty = await loyaltyProgram(f, [reviewer.id]);
    await rule(f, {
      programId: loyalty,
      eventType: "custom_review",
      beneficiaryRole: "subject",
    });
    const future = new Date(Date.now() + 86_400_000);
    const accepted1 = await review(f, reviewer.ref, "future", future);
    // The attribution pass owns the wait, as for every type.
    await processed(
      db,
      processAttributionBatch(f.principal, { projectId: f.projectId }),
    );
    await processed(
      db,
      processRewardBatch(f.principal, { projectId: f.projectId }),
    );
    expect(await rewards(f)).toHaveLength(0);
    expect(
      await events(f).then((rows) =>
        rows.find((row) => row.id === accepted1.eventId),
      ),
    ).toMatchObject({
      processingState: "pending",
      processingReason: "fact_in_future",
      nextAttemptAt: future,
    });
  });

  it("evaluates a subject rule only while the participant is enrolled in its Program", async () => {
    const f = await fixture();
    const reviewer = await member(f, "late-reviewer");
    const loyalty = await loyaltyProgram(f, []);
    await rule(f, {
      programId: loyalty,
      eventType: "custom_review",
      beneficiaryRole: "subject",
    });
    // The review arrives before the enrollment starts: nothing to evaluate.
    await review(f, reviewer.ref, "early", date("2024-01-05"));
    await db.insert(schema.programEnrollment).values({
      projectId: f.projectId,
      participantId: reviewer.id,
      programId: loyalty,
      startsAt: date("2024-01-10"),
    });
    const inside = await review(f, reviewer.ref, "inside", date("2024-01-15"));
    await attribute(f);
    await drain(f);
    expect(await evaluations(f)).toMatchObject([{ eventId: inside.eventId }]);
    expect(await rewards(f)).toHaveLength(1);
    expect(
      await db
        .select({ state: schema.event.processingState })
        .from(schema.event)
        .where(eq(schema.event.participantId, reviewer.id)),
    ).toEqual([{ state: "complete" }, { state: "complete" }]);
  });

  it("pays a referrer only while it is enrolled when RefRef evaluates the Event, and keeps the referral and the referee's Reward", async () => {
    const f = await fixture();
    await rule(f, { terms: { durationMode: "lifetime" } });
    await rule(f, {
      beneficiaryRole: "referee",
      benefitKind: "credit",
      terms: { durationMode: "lifetime" },
    });
    // The purchase occurs inside the enrollment, but the enrollment ends
    // before RefRef evaluates it.
    const first = await paid(f, "first", date("2024-01-10"));
    await history(f, [first], date("2024-01-10"));
    await endReferrer(f);
    await drain(f);
    const byRole = new Map(
      (await evaluations(f)).map((e) => [e.beneficiaryRole, e]),
    );
    // The referrer rule stops before its allowance and waits for nothing.
    expect(byRole.get("referrer")).toMatchObject({
      eventId: first.eventId,
      outcome: "no_reward",
      reason: "referrer_not_enrolled",
      allowanceId: null,
    });
    expect(byRole.get("referee")).toMatchObject({
      eventId: first.eventId,
      outcome: "earned",
    });
    expect(await rewards(f)).toMatchObject([
      { beneficiaryRole: "referee", beneficiaryParticipantId: f.participantId },
    ]);
    expect(await allowances(f)).toMatchObject([
      { beneficiaryRole: "referee", anchorEventId: first.eventId },
    ]);
    // The referral stays, and the purchase stays attributed to it.
    expect(
      await db
        .select({
          referrer: schema.referral.referrerParticipantId,
          referee: schema.referral.refereeParticipantId,
        })
        .from(schema.referral)
        .where(eq(schema.referral.projectId, f.projectId)),
    ).toEqual([
      { referrer: f.referrerParticipantId, referee: f.participantId },
    ]);
    expect(
      (await events(f)).find((event) => event.id === first.eventId),
    ).toMatchObject({ processingState: "complete" });
  });

  it("pays no referrer Reward on a renewal after the enrollment ends, and pays again in a new enrollment of the Program", async () => {
    const f = await fixture();
    await rule(f, { terms: { durationMode: "lifetime" } });
    await accepted(
      intakeSubscriptionFact(f.principal, {
        projectId: f.projectId,
        participant: referee,
        externalSubscriptionId: "contract",
        kind: "subscription.started",
        commencementPhase: "active",
        occurredAt: date("2024-01-05").toISOString(),
      }),
    );
    const january = await paid(f, "january", date("2024-01-10"), {
      subscription: "contract",
    });
    await history(f, [january], date("2024-01-10"));
    await drain(f);
    await endReferrer(f);
    const february = await paid(f, "february", date("2024-02-10"), {
      subscription: "contract",
    });
    await drain(f);
    // A new enrollment in the same Program, not the one of the touch, counts
    // at the evaluation; the occurrence time of the Event does not matter.
    await accepted(
      enrollParticipant(f.principal, {
        projectId: f.projectId,
        programId: f.programId,
        participant: {
          kind: "individual",
          externalId: f.referrerParticipantId,
        },
      }),
    );
    const march = await paid(f, "march", date("2024-03-10"), {
      subscription: "contract",
    });
    await drain(f);
    const decisions = await db
      .select()
      .from(schema.conversionAttribution)
      .where(eq(schema.conversionAttribution.projectId, f.projectId));
    for (const renewal of [february, march])
      expect(
        decisions.find((d) => d.eventId === renewal.eventId),
      ).toMatchObject({
        outcome: "attributed",
        method: "subscription_origin",
        referrerParticipantId: f.referrerParticipantId,
      });
    const byEvent = new Map((await evaluations(f)).map((e) => [e.eventId, e]));
    expect(byEvent.get(january.eventId)).toMatchObject({ outcome: "earned" });
    expect(byEvent.get(february.eventId)).toMatchObject({
      outcome: "no_reward",
      reason: "referrer_not_enrolled",
    });
    expect(byEvent.get(march.eventId)).toMatchObject({ outcome: "earned" });
    expect(await rewards(f)).toHaveLength(2);
    // The allowance keeps its anchor.
    expect(await allowances(f)).toMatchObject([
      { anchorEventId: january.eventId },
    ]);
  });

  it("waits for an enrollment end that holds the Program write lock of the referrer, then pays the referrer nothing", async () => {
    const f = await fixture();
    await rule(f, { eventType: "signup" });
    // The end of the enrollment holds the Program write lock of the referrer
    // until it commits.
    const ending = hold(db, async (tx) => {
      await lockProgramParticipant(tx, f.projectId, f.referrerParticipantId);
      await tx
        .update(schema.programEnrollment)
        .set({ endsAt: sql`date_trunc('milliseconds', clock_timestamp())` })
        .where(eq(schema.programEnrollment.id, f.enrollmentId));
    });
    const pid = await ending.pid;
    let earning: Promise<unknown> | undefined;
    try {
      earning = drain(f);
      // Earning waits on its code-owner lock of the referrer.
      await expect
        .poll(async () => (await waitingFor(db, pid)).length, {
          timeout: 10_000,
        })
        .toBe(1);
    } finally {
      await ending.release();
    }
    await earning;
    expect(await evaluations(f)).toMatchObject([
      { outcome: "no_reward", reason: "referrer_not_enrolled" },
    ]);
    expect(await rewards(f)).toHaveLength(0);
  });

  it("evaluates nothing for a self touch, which binding excludes", async () => {
    const f = await fixture({ selfReferral: true });
    await rule(f, { eventType: "signup" });
    await drain(f);
    const [attribution] = await db
      .select()
      .from(schema.conversionAttribution)
      .where(eq(schema.conversionAttribution.eventId, f.signupEventId));
    expect(attribution).toMatchObject({
      outcome: "unattributed",
      reason: "self_touch_excluded",
    });
    expect(await evaluations(f)).toHaveLength(0);
    expect(await rewards(f)).toHaveLength(0);
    expect(await allowances(f)).toHaveLength(0);
  });

  it("earns beside a party lock on the referrer, which the code-owner lock of earning does not wait for", async () => {
    const f = await fixture();
    await rule(f, { eventType: "signup" });
    // The referrer's own intake or attribution pass holds its party lock.
    const party = hold(db, (tx) =>
      lockParty(tx, f.projectId, f.referrerParticipantId, "no key update"),
    );
    await party.pid;
    try {
      await drain(f);
      expect(await rewards(f)).toMatchObject([
        { beneficiaryParticipantId: f.referrerParticipantId },
      ]);
    } finally {
      await party.release();
    }
  });

  it("makes paid history and a purchase of the referee wait for the read lock of earning", async () => {
    const f = await fixture();
    const first = await paid(f, "first", date("2024-01-10"));
    // Earning holds the party lock of the referee in its read form.
    const reader = hold(db, (tx) =>
      lockParty(tx, f.projectId, f.participantId, "share"),
    );
    const pid = await reader.pid;
    let proof: ReturnType<typeof history> | undefined;
    let purchase: ReturnType<typeof paid> | undefined;
    try {
      proof = history(f, [first], date("2024-01-10"));
      await expect
        .poll(async () => (await waitingFor(db, pid)).length, {
          timeout: 10_000,
        })
        .toBe(1);
      purchase = paid(f, "second", date("2024-01-11"), {
        processAttribution: false,
      });
      // A second waiter for one row waits behind the first one.
      await expect.poll(() => lockWaiters(db), { timeout: 10_000 }).toBe(2);
    } finally {
      await reader.release();
    }
    // Both commit after earning releases its lock.
    expect(await proof).toHaveProperty("evidenceId");
    expect(await purchase).toMatchObject({ externalResourceId: "second" });
  });

  it("settles earning and paid history of one referee at the same time", async () => {
    const f = await fixture();
    await rule(f);
    const first = await paid(f, "first", date("2024-01-10"));
    const [, proof] = await Promise.all([
      drain(f),
      history(f, [first], date("2024-01-10")),
    ]);
    await drain(f);
    expect((await allowances(f))[0]).toMatchObject({
      anchorState: "finalized",
      anchorEventId: first.eventId,
      anchorHistoryEvidenceId: proof.evidenceId,
    });
    expect(await rewards(f)).toHaveLength(1);
  });

  it("returns immutable final results on retry and does not silently reprice past earnings", async () => {
    const f = await fixture();
    const ruleId = await rule(f, { terms: { durationMode: "lifetime" } });
    const first = await paid(f, "first", date("2024-01-10"));
    await history(f, [first], date("2024-01-10"));
    await drain(f);
    const before = await rewards(f);
    const beforeEvaluations = await evaluations(f);
    await version(f, ruleId, 2, date("2024-02-01"), {
      fixedAmountMinor: 999n,
      durationMode: "lifetime",
    });
    await Promise.all([drain(f), drain(f)]);
    expect(await rewards(f)).toEqual(before);
    expect(await evaluations(f)).toEqual(beforeEvaluations);
  });

  it("evaluates a late earlier purchase against the unchanged finalized anchor", async () => {
    const f = await fixture();
    await rule(f, { terms: { durationMode: "lifetime" } });
    const february = await paid(f, "february", date("2024-02-10"));
    await history(f, [february], date("2024-02-10"));
    await drain(f);
    const earlier = await paid(f, "late-january", date("2024-01-10"));
    await drain(f);
    // After finalization, evaluation never reads paid history.
    expect(
      (await events(f)).find((e) => e.id === earlier.eventId),
    ).toMatchObject({ processingState: "complete", processingReason: null });
    expect((await allowances(f))[0]?.anchorEventId).toBe(february.eventId);
    expect(
      (await evaluations(f)).find((e) => e.eventId === earlier.eventId),
    ).toMatchObject({ outcome: "earned" });
    expect(await rewards(f)).toHaveLength(2);
  });

  it("does not read a new contradictory complete manifest after finalization", async () => {
    const f = await fixture();
    await rule(f, { terms: { durationMode: "lifetime" } });
    const first = await paid(f, "first", date("2024-01-10"));
    await history(f, [first], date("2024-01-10"));
    await drain(f);
    // The newer complete proof adds an economic purchase in the original
    // interval, even though its corresponding intake fact has not arrived yet.
    await history(
      f,
      [
        first,
        {
          ...first,
          eventId: "undelivered",
          externalResourceId: "newly-reconciled-earlier-purchase",
        },
      ],
      date("2024-01-10"),
    );
    const second = await paid(f, "second", date("2024-02-10"));
    await drain(f);
    expect(
      (await events(f)).find((e) => e.id === second.eventId),
    ).toMatchObject({ processingState: "complete", processingReason: null });
    expect((await allowances(f))[0]?.anchorEventId).toBe(first.eventId);
    expect(await rewards(f)).toHaveLength(2);
  });

  it("serializes the actual reward and adjustment workers for a refund accepted before earning", async () => {
    const f = await fixture();
    await rule(f);
    const first = await paid(f, "refunded-before-earning", date("2024-01-10"));
    await history(f, [first], date("2024-01-10"));
    const refund = await accepted(
      intakePurchaseAdjustment(f.principal, {
        projectId: f.projectId,
        externalOperationId: "refund:before-earning",
        resourceType: "invoice",
        externalResourceId: first.externalResourceId,
        kind: "refund",
        occurredAt: date("2024-01-11").toISOString(),
        currency: "USD",
        eligibleBaseDeltaMinor: "-4000",
        reason: "Partial refund",
        evidence: { source: "billing-ledger" },
      }),
    );
    expect(refund.processingState).toBe("pending");
    const blocker = hold(db, (tx) =>
      tx
        .select()
        .from(schema.purchase)
        .where(eq(schema.purchase.eventId, first.eventId))
        .for("update"),
    );
    const blockerPid = await blocker.pid;
    const adjustmentWork = () =>
      processed(
        db,
        processAdjustmentBatch(f.principal, {
          projectId: f.projectId,
          now: cutoff(),
        }),
      );
    const workers = Promise.all([drain(f), adjustmentWork()]);
    try {
      await expect
        .poll(
          async () => {
            const [waiting] = await db.execute<{ count: number }>(sql`
          WITH RECURSIVE blocked(pid) AS (
            SELECT pid FROM pg_stat_activity WHERE ${blockerPid} = ANY(pg_blocking_pids(pid))
            UNION
            SELECT activity.pid FROM pg_stat_activity activity
            JOIN blocked ON blocked.pid = ANY(pg_blocking_pids(activity.pid))
          )
          SELECT count(*)::integer AS count FROM pg_stat_activity
          JOIN blocked USING (pid) WHERE query ILIKE '%purchase%'
        `);
            return waiting?.count;
          },
          { timeout: 10_000 },
        )
        .toBe(2);
    } finally {
      await blocker.release();
      await workers;
    }
    const earned = await rewards(f);
    const adjustments = await db
      .select()
      .from(schema.rewardAdjustment)
      .where(eq(schema.rewardAdjustment.projectId, f.projectId));
    expect(earned).toHaveLength(1);
    expect(adjustments).toHaveLength(1);
    expect(earned[0]?.amountMinor).toBe(100n);
    expect(adjustments[0]).toMatchObject({
      purchaseAdjustmentId: refund.purchaseAdjustmentId,
      rewardId: earned[0]?.id,
      signedAmountMinor: -40n,
    });
    expect((await allowances(f))[0]).toMatchObject({
      anchorEventId: first.eventId,
      onceClaimEventId: first.eventId,
    });
    await Promise.all([drain(f), adjustmentWork()]);
    expect(await rewards(f)).toEqual(earned);
    expect(
      await db
        .select()
        .from(schema.rewardAdjustment)
        .where(eq(schema.rewardAdjustment.projectId, f.projectId)),
    ).toEqual(adjustments);
  });

  it("keeps the finalized anchor and its proof when a later proof supersedes that proof", async () => {
    const f = await fixture();
    await rule(f, { terms: { durationMode: "lifetime" } });
    const first = await paid(f, "first", date("2024-01-10"));
    const original = await history(f, [first], date("2024-01-10"));
    await drain(f);
    const second = await paid(f, "second", date("2024-02-10"));
    await history(f, [first, second], date("2024-02-10"), {
      supersedesEvidenceId: original.evidenceId,
    });
    await drain(f);
    expect(
      (await events(f)).find((e) => e.id === second.eventId),
    ).toMatchObject({ processingState: "complete", processingReason: null });
    expect((await allowances(f))[0]).toMatchObject({
      anchorEventId: first.eventId,
      anchorHistoryEvidenceId: original.evidenceId,
    });
    expect(await rewards(f)).toHaveLength(2);
  });

  it("anchors two purchase rules with different initial effective times from one proof", async () => {
    const f = await fixture();
    const early = await rule(f);
    // The bonus rule starts after the first purchase; its lower bound is its
    // own start.
    const late = await rule(f, {
      purpose: "bonus",
      initialEffectiveAt: date("2024-01-05"),
    });
    const first = await paid(f, "first", date("2024-01-03"));
    const second = await paid(f, "second", date("2024-01-10"));
    const proof = await history(f, [first, second], date("2024-01-10"));
    await drain(f);
    const byRule = new Map((await allowances(f)).map((a) => [a.ruleId, a]));
    expect(byRule.get(early)).toMatchObject({
      anchorEventId: first.eventId,
      anchorHistoryEvidenceId: proof.evidenceId,
    });
    expect(byRule.get(late)).toMatchObject({
      anchorEventId: second.eventId,
      anchorHistoryEvidenceId: proof.evidenceId,
    });
    expect(await rewards(f)).toHaveLength(2);
  });

  it("anchors a rule that starts before the binding on a proof that starts before the binding", async () => {
    // The rule starts at 2024-01-01T00:00Z and the signup binds at
    // 2024-01-02T12:00Z. The proof need not start at the rule's initial
    // effective time.
    const f = await fixture();
    await rule(f);
    const first = await paid(f, "first", date("2024-01-10"));
    const proof = await history(f, [first], date("2024-01-10"), {
      from: new Date("2024-01-01T06:00:00.000Z"),
    });
    await drain(f);
    expect((await allowances(f))[0]).toMatchObject({
      anchorState: "finalized",
      anchorEventId: first.eventId,
      anchorHistoryEvidenceId: proof.evidenceId,
    });
    expect(await rewards(f)).toHaveLength(1);
  });

  it("keeps the purchase pending when the only proof starts after the lower bound", async () => {
    const f = await fixture();
    await rule(f);
    const first = await paid(f, "first", date("2024-01-10"));
    await history(f, [first], date("2024-01-10"), { from: date("2024-01-05") });
    await drain(f);
    expect((await events(f)).find((e) => e.id === first.eventId)).toMatchObject(
      {
        processingState: "pending",
        processingReason: "paid_history_incomplete",
      },
    );
    expect(await rewards(f)).toHaveLength(0);
  });

  it("does not let an undecided purchase before the binding block the anchor", async () => {
    const f = await fixture();
    await rule(f);
    // Paid before the signup binds at 2024-01-02; its Subscription origin stays
    // unresolved.
    const beforeBinding = await paid(f, "before-binding", date("2024-01-01"), {
      unresolvedSubscription: true,
    });
    const later = await paid(f, "later", date("2024-01-10"));
    await history(f, [beforeBinding, later], date("2024-01-10"));
    await drain(f);
    expect(
      await db
        .select()
        .from(schema.conversionAttribution)
        .where(eq(schema.conversionAttribution.eventId, beforeBinding.eventId)),
    ).toHaveLength(0);
    expect((await allowances(f))[0]).toMatchObject({
      anchorState: "finalized",
      anchorEventId: later.eventId,
    });
    expect(await rewards(f)).toHaveLength(1);
  });

  it("reconciles each unfinalized proof over its own coverage and anchors on the newest", async () => {
    const f = await fixture();
    await rule(f, { terms: { durationMode: "lifetime" } });
    // One proof per payment, as ACME sends; no proof supersedes the other.
    const first = await paid(f, "first", date("2024-01-10"));
    await history(f, [first], date("2024-01-10"));
    const second = await paid(f, "second", date("2024-02-10"));
    const newest = await history(f, [first, second], date("2024-02-10"));
    await drain(f);
    expect((await allowances(f))[0]).toMatchObject({
      anchorState: "finalized",
      anchorEventId: first.eventId,
      anchorHistoryEvidenceId: newest.evidenceId,
    });
    expect(
      (await events(f)).filter(
        (e) => e.processingReason === "paid_history_requires_reconciliation",
      ),
    ).toHaveLength(0);
    expect(await rewards(f)).toHaveLength(2);
  });

  it("keeps the rule, allowance, anchor, and once claim when the benefit kind changes", async () => {
    const f = await fixture();
    const ruleId = await rule(f);
    await accepted(
      intakeSubscriptionFact(f.principal, {
        projectId: f.projectId,
        participant: referee,
        externalSubscriptionId: "contract",
        kind: "subscription.started",
        commencementPhase: "active",
        occurredAt: date("2024-01-05").toISOString(),
      }),
    );
    const january = await paid(f, "january", date("2024-01-10"), {
      subscription: "contract",
    });
    await history(f, [january], date("2024-01-10"));
    await drain(f);
    // A kind change is a new terms version of the same rule.
    await version(f, ruleId, 2, date("2024-02-01"), {
      benefitKind: "credit",
    });
    const renewal = await paid(f, "february", date("2024-02-10"), {
      subscription: "contract",
    });
    await drain(f);
    expect(await allowances(f)).toMatchObject([
      {
        ruleId,
        anchorEventId: january.eventId,
        onceClaimEventId: january.eventId,
      },
    ]);
    expect(
      (await evaluations(f)).find((e) => e.eventId === renewal.eventId),
    ).toMatchObject({ reason: "once_allowance_consumed" });
    expect(await rewards(f)).toMatchObject([{ benefitKind: "cash" }]);
  });

  it("earns a discount once per beneficiary, whatever its duration: the duration is how long the code lasts", async () => {
    for (const duration of [
      { durationMode: "lifetime" },
      { durationMode: "fixed", durationMonths: 12 },
    ] as const) {
      const f = await fixture();
      await rule(f, {
        beneficiaryRole: "referee",
        benefitKind: "discount",
        terms: {
          ...percentage,
          ...duration,
          calculation: "percentage_discount",
          rateBps: 1500,
        },
      });
      const first = await paid(f, "first", date("2024-01-10"));
      await history(f, [first], date("2024-01-10"));
      await drain(f);
      const second = await paid(f, "second", date("2024-02-10"));
      await drain(f);
      expect(await rewards(f)).toMatchObject([
        { benefitKind: "discount", beneficiaryParticipantId: f.participantId },
      ]);
      expect(
        (await evaluations(f)).find((e) => e.eventId === second.eventId)
          ?.reason,
      ).toBe("once_allowance_consumed");
    }
  });

  it("voids a signup reward and a referee discount and keeps their once claims", async () => {
    const f = await fixture();
    await rule(f, { eventType: "signup" });
    await rule(f, {
      beneficiaryRole: "referee",
      benefitKind: "discount",
      terms: {
        ...percentage,
        calculation: "percentage_discount",
        rateBps: 1500,
      },
    });
    await drain(f);
    const first = await paid(f, "first", date("2024-01-10"));
    await history(f, [first], date("2024-01-10"));
    await drain(f);
    const earned = await rewards(f);
    expect(earned.map((r) => r.benefitKind).sort()).toEqual([
      "cash",
      "discount",
    ]);
    for (const reward of earned)
      await accepted(
        voidReward(f.principal, {
          projectId: f.projectId,
          rewardId: reward.id,
          operationKey: `void:${reward.id}`,
          reasonCode: "operator_error",
          reason: "Wrong Program configuration",
        }),
      );
    const ledger = new Map(
      (await rewardLedger(db, f.projectId)).map((row) => [row.id, row]),
    );
    for (const reward of earned)
      expect(ledger.get(reward.id)).toMatchObject({
        void: {
          reasonCode: "operator_error",
          reason: "Wrong Program configuration",
          actor: principalRef(f.principal),
        },
        netAmountMinor: reward.benefitKind === "cash" ? 0n : null,
      });
    // The earned facts stay, and the void releases no allowance.
    expect(await rewards(f)).toEqual(earned);
    expect((await allowances(f)).map((a) => a.onceClaimEventId).sort()).toEqual(
      [f.signupEventId, first.eventId].sort(),
    );
  });
});

describe("paid history proofs", () => {
  it("matches a proof whose stored keys name their namespace", async () => {
    const f = await fixture();
    await rule(f);
    const first = await paid(f, "first", date("2024-01-10"));
    const [api] = await db
      .select({ id: schema.sourceNamespace.id })
      .from(schema.sourceNamespace)
      .where(
        and(
          eq(schema.sourceNamespace.projectId, f.projectId),
          eq(schema.sourceNamespace.provider, "api"),
        ),
      );
    if (!api) throw new Error("Missing API source");
    const evidenceId = randomUUID();
    const keys = [
      {
        namespaceId: api.id,
        resourceType: first.resourceType,
        externalResourceId: first.externalResourceId,
      },
    ];
    await client`INSERT INTO paid_history_evidence (id, project_id, participant_id, source_namespace_id, source_evidence_id, covered_from, covered_through, purchase_keys, complete, source_snapshot, facts_hash)
      VALUES (${evidenceId}, ${f.projectId}, ${f.participantId}, ${api.id}, 'stored-proof', ${start.toISOString()}, ${date("2024-01-10").toISOString()}, ${JSON.stringify(keys)}::jsonb, true, '{"fixture":"stored proof"}', 'hash')`;
    await client`INSERT INTO paid_history_namespace (id, project_id, evidence_id, source_namespace_id)
      VALUES (${randomUUID()}, ${f.projectId}, ${evidenceId}, ${api.id})`;
    await drain(f);
    expect((await allowances(f))[0]).toMatchObject({
      anchorState: "finalized",
      anchorEventId: first.eventId,
      anchorHistoryEvidenceId: evidenceId,
    });
    expect(await rewards(f)).toHaveLength(1);
  });
});

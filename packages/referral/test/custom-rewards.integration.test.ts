import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { and, eq, like, sql } from "drizzle-orm";
import { Webhook } from "standardwebhooks";
import { webhookEventSchema } from "@refref/api-contracts/v1";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import {
  createLoyaltyProgram,
  createWorkspaceProject,
  migratedDatabase,
} from "../../coredb/test/tenant-world.js";
import {
  createCustomUnit,
  listCustomUnits,
  listCustomUnitsInConsole,
  removeCustomUnit,
  updateCustomUnit,
} from "../src/custom-units.js";
import {
  fulfillReward,
  getPublicReward,
  listPublicRewards,
  revokeReward,
} from "../src/delivery.js";
import { listWebhookEvents } from "../src/webhook-events.js";
import { processRewardBatch } from "../src/earning.js";
import { intakeEvent } from "../src/events.js";
import {
  principalRef,
  type Principal,
  type ReferralError,
} from "../src/service.js";
import { processAttributionBatch } from "../src/processing.js";
import { voidReward } from "../src/rewards.js";
import { getProgramSummary } from "../src/console.js";
import { createBenefitRule, publishRewardTerms } from "../src/terms.js";
import {
  createWebhookEndpoint,
  listWebhookAttempts,
  processWebhookBatch,
  resendWebhookDelivery,
  rotateWebhookSecret,
  sendWebhookTest,
  updateWebhookEndpoint,
  type WebhookTransport,
} from "../src/webhooks.js";
import { isPrivateAddress } from "../src/private-address.js";
import { hold, settled, waitingFor } from "./helpers.js";
import { processed } from "./tenant-facts.js";
import { serverNow } from "../src/programs.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let client: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
let sequence = 0;
const start = new Date("2024-01-01T00:00:00Z");
const later = () => new Date(Date.now() + 86_400_000);

beforeAll(async () => {
  cluster = await startPostgres();
  client = await migratedDatabase(cluster, "custom_rewards");
  db = drizzle(client, { schema });
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});

async function outcome<A>(
  operation: Effect.Effect<A, ReferralError, Database>,
) {
  return Effect.runPromise(
    operation.pipe(
      Effect.match({
        onFailure: (error) => ({ ok: false as const, code: error.code }),
        onSuccess: (value) => ({ ok: true as const, value }),
      }),
      Effect.provideService(Database, db),
    ),
  );
}
async function accepted<A>(
  operation: Effect.Effect<A, ReferralError, Database>,
) {
  return Effect.runPromise(operation.pipe(Effect.provideService(Database, db)));
}

/** A Project with a loyalty Program, a storage unit, and enrolled members. */
async function fixture() {
  const key = `custom-${++sequence}`;
  const { workspaceId, projectId } = await createWorkspaceProject(client, key);
  const principal: Principal = {
    workspaceId,
    kind: "api_key",
    id: "custom-backend",
    environment: "live",
  };
  await accepted(
    createCustomUnit(principal, {
      projectId,
      key: "storage_mb",
      name: "MB of storage",
    }),
  );
  const members = [];
  for (const externalId of ["ana", "ben"]) {
    const [row] = await db
      .insert(schema.participant)
      .values({
        projectId,
        kind: "individual",
        externalId,
        provenance: { principal: "system:seed", operation: "custom-test" },
      })
      .returning({ id: schema.participant.id });
    if (!row) throw new Error("Missing member");
    members.push({ id: row.id, externalId });
  }
  const programId = await createLoyaltyProgram(
    db,
    projectId,
    members.map((member) => member.id),
  );
  return { key, principal, projectId, programId, members };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

/** A subject rule of the loyalty Program on `custom_upload` with custom terms. */
async function storageRule(f: Fixture, terms: Record<string, unknown> = {}) {
  const { ruleId } = await accepted(
    createBenefitRule(f.principal, {
      projectId: f.projectId,
      programId: f.programId,
      eventType: "custom_upload",
      beneficiaryRole: "subject",
      purpose: "primary",
      name: "Storage for uploads",
      terms: {
        benefitKind: "custom",
        calculation: "fixed_quantity",
        quantity: 500,
        unitKey: "storage_mb",
        // Every upload earns, not only the first.
        durationMode: "lifetime",
        changeNote: "Launch",
        ...terms,
      },
    }),
  );
  return ruleId;
}

/**
 * One `custom_upload` of a member, decided and evaluated at once, in the
 * order of the referral worker.
 */
async function upload(f: Fixture, externalId: string, key: string) {
  await accepted(
    intakeEvent(f.principal, {
      type: "custom_upload",
      projectId: f.projectId,
      sourceEventId: `upload:${key}`,
      participant: { kind: "individual", externalId },
      occurredAt: (await serverNow(db)).toISOString(),
    }),
  );
  await processed(
    db,
    processAttributionBatch(f.principal, {
      projectId: f.projectId,
      now: later(),
    }),
  );
  await processed(
    db,
    processRewardBatch(f.principal, { projectId: f.projectId, now: later() }),
  );
}

const rewardsOf = (f: Fixture) =>
  db
    .select()
    .from(schema.earnedReward)
    .where(eq(schema.earnedReward.projectId, f.projectId))
    .orderBy(schema.earnedReward.createdAt);
/** The reward events of the Project, in commit order. */
const eventsOf = (f: Fixture) =>
  db
    .select({
      type: schema.webhookEvent.type,
      rewardId: schema.webhookEvent.subjectId,
    })
    .from(schema.webhookEvent)
    .where(
      and(
        eq(schema.webhookEvent.projectId, f.projectId),
        like(schema.webhookEvent.type, "reward.%"),
      ),
    )
    .orderBy(schema.webhookEvent.sequence);

const historyOf = (f: Fixture, rewardId: string) =>
  db
    .select({
      from: schema.rewardFulfillmentChange.fromStatus,
      to: schema.rewardFulfillmentChange.toStatus,
      actor: schema.rewardFulfillmentChange.actor,
    })
    .from(schema.rewardFulfillmentChange)
    .where(
      and(
        eq(schema.rewardFulfillmentChange.projectId, f.projectId),
        eq(schema.rewardFulfillmentChange.rewardId, rewardId),
      ),
    )
    .orderBy(schema.rewardFulfillmentChange.occurredAt);
const publicOf = (f: Fixture, rewardId: string) =>
  accepted(getPublicReward(f.principal, { projectId: f.projectId, rewardId }));
const voidOf = (f: Fixture, rewardId: string) =>
  accepted(
    voidReward(f.principal, {
      projectId: f.projectId,
      rewardId,
      operationKey: `void-${rewardId}`,
      reasonCode: "fraud",
      reason: "Fraud",
    }),
  );

/** A subject rule that pays money of `benefitKind` for each `eventType`. */
async function moneyRule(
  f: Fixture,
  eventType: string,
  benefitKind: "cash" | "credit",
) {
  await accepted(
    createBenefitRule(f.principal, {
      projectId: f.projectId,
      programId: f.programId,
      eventType,
      beneficiaryRole: "subject",
      purpose: "primary",
      name: `${benefitKind} for ${eventType}`,
      terms: {
        benefitKind,
        calculation: "fixed",
        fixedAmountMinor: "500",
        currency: "USD",
        currencyExponent: 2,
        durationMode: "lifetime",
        changeNote: "Launch",
      },
    }),
  );
}
/** One Event of a member, evaluated at once; returns the new Reward. */
async function occur(f: Fixture, type: string, externalId: string) {
  await accepted(
    intakeEvent(f.principal, {
      type,
      projectId: f.projectId,
      sourceEventId: `${type}:${++sequence}`,
      participant: { kind: "individual", externalId },
      occurredAt: (await serverNow(db)).toISOString(),
    }),
  );
  await processed(
    db,
    processRewardBatch(f.principal, { projectId: f.projectId, now: later() }),
  );
  const reward = (await rewardsOf(f)).at(-1);
  if (!reward) throw new Error("No Reward earned");
  return reward;
}

describe("custom units", () => {
  it("keeps one key for each Project and refuses terms on unknown or archived units", async () => {
    const f = await fixture();
    expect(
      await outcome(
        createCustomUnit(f.principal, {
          projectId: f.projectId,
          key: "storage_mb",
          name: "Storage",
        }),
      ),
    ).toEqual({ ok: false, code: "conflict" });
    for (const unitKey of ["seats", "storage_mb"]) {
      if (unitKey === "storage_mb")
        await accepted(
          updateCustomUnit(f.principal, {
            projectId: f.projectId,
            key: "storage_mb",
            archived: true,
          }),
        );
      expect(
        await outcome(
          createBenefitRule(f.principal, {
            projectId: f.projectId,
            programId: f.programId,
            eventType: "custom_upload",
            beneficiaryRole: "subject",
            purpose: "primary",
            name: "Storage",
            terms: {
              benefitKind: "custom",
              calculation: "fixed_quantity",
              quantity: 1,
              unitKey,
              changeNote: "Launch",
            },
          }),
        ),
      ).toEqual({ ok: false, code: "invalid" });
    }
    // A change names a field.
    expect(
      await outcome(
        updateCustomUnit(f.principal, {
          projectId: f.projectId,
          key: "storage_mb",
        }),
      ),
    ).toEqual({ ok: false, code: "invalid" });
  });

  it("lists units with their use and removes only an unused unit", async () => {
    const f = await fixture();
    await storageRule(f);
    await accepted(
      createCustomUnit(f.principal, {
        projectId: f.projectId,
        key: "seat",
        name: "seat",
        namePlural: "seats",
      }),
    );
    expect(
      (
        await accepted(
          listCustomUnitsInConsole(f.principal, { projectId: f.projectId }),
        )
      ).map(({ key, namePlural, ruleCount, programCount }) => ({
        key,
        namePlural,
        ruleCount,
        programCount,
      })),
    ).toEqual([
      {
        key: "storage_mb",
        namePlural: "MB of storage",
        ruleCount: 1,
        programCount: 1,
      },
      { key: "seat", namePlural: "seats", ruleCount: 0, programCount: 0 },
    ]);
    expect(
      await outcome(
        removeCustomUnit(f.principal, {
          projectId: f.projectId,
          key: "storage_mb",
        }),
      ),
    ).toEqual({ ok: false, code: "conflict" });
    expect(
      await accepted(
        removeCustomUnit(f.principal, { projectId: f.projectId, key: "seat" }),
      ),
    ).toEqual({ key: "seat" });
    // The /v1 list is an object with the units, oldest first.
    expect(
      await accepted(listCustomUnits(f.principal, { projectId: f.projectId })),
    ).toEqual({
      customUnits: [
        expect.objectContaining({ key: "storage_mb", archived: false }),
      ],
    });
  });

  it("lets a rule keep publishing terms with its own archived unit", async () => {
    const f = await fixture();
    const ruleId = await storageRule(f);
    await accepted(
      updateCustomUnit(f.principal, {
        projectId: f.projectId,
        key: "storage_mb",
        archived: true,
      }),
    );
    expect(
      await outcome(
        publishRewardTerms(f.principal, {
          projectId: f.projectId,
          ruleId,
          terms: {
            benefitKind: "custom",
            calculation: "fixed_quantity",
            quantity: 500,
            unitKey: "storage_mb",
            durationMode: "lifetime",
            enabled: false,
            changeNote: "Stop",
          },
        }),
      ),
    ).toMatchObject({ ok: true });
  });
});

describe("custom rewards", () => {
  it("earns a quantity of the unit and keeps the unit's names at earning", async () => {
    const f = await fixture();
    await storageRule(f, { validityDays: 365 });
    await upload(f, "ana", "1");
    await accepted(
      updateCustomUnit(f.principal, {
        projectId: f.projectId,
        key: "storage_mb",
        name: "MB of cloud storage",
        namePlural: "MB of cloud storage",
      }),
    );
    await upload(f, "ana", "2");
    const rewards = await rewardsOf(f);
    expect(rewards.map((reward) => reward.typedBenefitSnapshot)).toEqual([
      expect.objectContaining({
        quantity: 500,
        unitKey: "storage_mb",
        unitName: "MB of storage",
        validityDays: 365,
      }),
      expect.objectContaining({ unitName: "MB of cloud storage" }),
    ]);
    expect(rewards.every((reward) => reward.amountMinor === null)).toBe(true);
    const [first] = rewards;
    const reward = await accepted(
      getPublicReward(f.principal, {
        projectId: f.projectId,
        rewardId: first!.id,
      }),
    );
    expect(reward).toMatchObject({
      benefitKind: "custom",
      money: null,
      custom: {
        quantity: 500,
        unitKey: "storage_mb",
        unitName: "MB of storage",
      },
      beneficiary: { kind: "individual", externalId: "ana" },
      fulfillmentStatus: "pending",
    });
    expect(await eventsOf(f)).toEqual(
      rewards.map((row) => ({ type: "reward.earned", rewardId: row.id })),
    );
    // Analytics add a unit up, with its current names, and apart from money.
    const summary = await accepted(
      getProgramSummary(f.principal, {
        projectId: f.projectId,
        programId: f.programId,
      }),
    );
    expect(summary.customTotals).toEqual([
      expect.objectContaining({
        unitKey: "storage_mb",
        name: "MB of cloud storage",
        rewardCount: 2,
        earnedQuantity: 1000,
        pendingQuantity: 1000,
        fulfilledQuantity: 0,
        voidedQuantity: 0,
      }),
    ]);
  });

  it("stops at the cap of each beneficiary, across versions, and a void frees a slot", async () => {
    const f = await fixture();
    const ruleId = await storageRule(f, { maxRewardsPerBeneficiary: 2 });
    for (const key of ["1", "2", "3"]) await upload(f, "ana", key);
    // Ben has his own cap.
    await upload(f, "ben", "4");
    const evaluations = await db
      .select({ reason: schema.rewardEvaluation.reason })
      .from(schema.rewardEvaluation)
      .where(eq(schema.rewardEvaluation.projectId, f.projectId))
      .orderBy(schema.rewardEvaluation.evaluatedAt);
    expect(evaluations.map((row) => row.reason)).toEqual([
      "qualified",
      "qualified",
      "beneficiary_cap_reached",
      "qualified",
    ]);
    // A new version keeps counting the same Rewards.
    await accepted(
      publishRewardTerms(f.principal, {
        projectId: f.projectId,
        ruleId,
        terms: {
          benefitKind: "custom",
          calculation: "fixed_quantity",
          quantity: 1000,
          unitKey: "storage_mb",
          maxRewardsPerBeneficiary: 2,
          durationMode: "lifetime",
          changeNote: "More storage",
        },
      }),
    );
    await upload(f, "ana", "5");
    const [first] = await rewardsOf(f);
    await accepted(
      voidReward(f.principal, {
        projectId: f.projectId,
        rewardId: first!.id,
        operationKey: "void-1",
        reasonCode: "duplicate",
        reason: "Duplicate upload",
      }),
    );
    await upload(f, "ana", "6");
    const ana = f.members[0]!.id;
    const [usage] = await db
      .select({ rewardCount: schema.benefitCapUsage.rewardCount })
      .from(schema.benefitCapUsage)
      .where(
        and(
          eq(schema.benefitCapUsage.ruleId, ruleId),
          eq(schema.benefitCapUsage.beneficiaryParticipantId, ana),
        ),
      );
    expect(usage?.rewardCount).toBe(2);
    const anaRewards = (await rewardsOf(f)).filter(
      (reward) => reward.beneficiaryParticipantId === ana,
    );
    expect(
      anaRewards.map((reward) => reward.typedBenefitSnapshot?.quantity),
    ).toEqual([500, 500, 1000]);
  });

  it("serializes earning on the cap counter of the beneficiary", async () => {
    const f = await fixture();
    const ruleId = await storageRule(f, { maxRewardsPerBeneficiary: 1 });
    const ana = f.members[0]!.id;
    await db.insert(schema.benefitCapUsage).values({
      projectId: f.projectId,
      ruleId,
      beneficiaryParticipantId: ana,
    });
    const holder = hold(db, (tx) =>
      tx.execute(
        sql`SELECT 1 FROM benefit_cap_usage WHERE rule_id = ${ruleId} AND beneficiary_participant_id = ${ana} FOR UPDATE`,
      ),
    );
    const pid = await holder.pid;
    const earning = upload(f, "ana", "1");
    await expect
      .poll(async () => (await waitingFor(db, pid)).length, { timeout: 10_000 })
      .toBeGreaterThan(0);
    await holder.release();
    await earning;
    expect(await rewardsOf(f)).toHaveLength(1);
  });
});

/** A referral Program where `referrer` refers each referee by a signed signup. */
async function referralFixture() {
  const f = await fixture();
  const { programId } = await db
    .select({ programId: schema.program.id })
    .from(schema.program)
    .where(
      and(
        eq(schema.program.projectId, f.projectId),
        eq(schema.program.kind, "referral"),
      ),
    )
    .then(([row]) => row!);
  await db.insert(schema.attributionPolicyVersion).values({
    projectId: f.projectId,
    version: 1,
    publishedAt: start,
    effectiveAt: start,
    windowDays: 90,
    selectionMode: "last_touch",
    preservationMode: "preserve_recorded_lead",
    author: principalRef(f.principal),
    changeNote: "Historical policy",
  });
  const id = (name: string) => `${f.key}-${name}`;
  await db.insert(schema.participant).values({
    id: id("referrer"),
    projectId: f.projectId,
    kind: "individual",
    externalId: "referrer",
    provenance: { principal: "system:seed", operation: "custom-test" },
  });
  await db.insert(schema.programEnrollment).values({
    id: id("enrollment"),
    projectId: f.projectId,
    participantId: id("referrer"),
    programId,
    startsAt: start,
  });
  await db.insert(schema.referralCode).values({
    id: id("code"),
    projectId: f.projectId,
    code: id("code"),
    participantId: id("referrer"),
    programId,
  });
  // Each referee arrives through its own click of the referrer's code,
  // within the 90-day window of the signup, which identifies its handle now.
  const signup = async (externalId: string) => {
    const touchId = id(`touch-${externalId}`);
    const handleId = id(`handle-${externalId}`);
    const arrivedAt = new Date(Date.now() - 3_600_000);
    await db
      .insert(schema.handle)
      .values({ id: handleId, projectId: f.projectId, kind: "browser" });
    await db.insert(schema.touch).values({
      id: touchId,
      projectId: f.projectId,
      kind: "click",
      refCodeId: id("code"),
      enrollmentId: id("enrollment"),
      participantId: id("referrer"),
      programId,
      occurredAt: arrivedAt,
      receivedAt: arrivedAt,
      sourceKey: touchId,
      handoffDigest: touchId,
      handleId,
      attachedAt: arrivedAt,
    });
    const participant = { kind: "individual" as const, externalId };
    const sourceEventId = `signup:${externalId}`;
    await accepted(
      intakeEvent(f.principal, {
        type: "signup",
        projectId: f.projectId,
        sourceEventId,
        participant,
        occurredAt: (await serverNow(db)).toISOString(),
        identify: { handle: handleId },
      }),
    );
    await processed(
      db,
      processAttributionBatch(f.principal, {
        projectId: f.projectId,
        now: later(),
      }),
    );
    await processed(
      db,
      processRewardBatch(f.principal, { projectId: f.projectId, now: later() }),
    );
  };
  return {
    ...f,
    referralProgramId: programId,
    referrerId: id("referrer"),
    signup,
  };
}

describe("custom rewards of a referral", () => {
  it("gives both sides storage, and caps the referrer like 'up to 16 GB'", async () => {
    const f = await referralFixture();
    for (const [role, max] of [
      ["referrer", 2],
      ["referee", undefined],
    ] as const)
      await accepted(
        createBenefitRule(f.principal, {
          projectId: f.projectId,
          programId: f.referralProgramId,
          eventType: "signup",
          beneficiaryRole: role,
          purpose: "primary",
          name: `Storage for the ${role}`,
          terms: {
            benefitKind: "custom",
            calculation: "fixed_quantity",
            quantity: 500,
            unitKey: "storage_mb",
            ...(max && { maxRewardsPerBeneficiary: max }),
            changeNote: "Launch",
          },
        }),
      );
    for (const referee of ["r1", "r2", "r3"]) await f.signup(referee);
    const rewards = await rewardsOf(f);
    const byRole = (role: string) =>
      rewards.filter((reward) => reward.beneficiaryRole === role);
    expect(byRole("referee")).toHaveLength(3);
    expect(byRole("referrer")).toHaveLength(2);
    expect(
      new Set(
        byRole("referrer").map((reward) => reward.beneficiaryParticipantId),
      ),
    ).toEqual(new Set([f.referrerId]));
    // Both Rewards of one signup share created_at to the microsecond; pages
    // of one still return each Reward once.
    const seen: string[] = [];
    let after: string | undefined;
    do {
      const page = await accepted(
        listPublicRewards(f.principal, {
          projectId: f.projectId,
          limit: 1,
          ...(after && { after }),
        }),
      );
      seen.push(...page.rewards.map((reward) => reward.id));
      after = page.next ?? undefined;
    } while (after);
    expect(seen.sort()).toEqual(rewards.map((reward) => reward.id).sort());
    // A cursor of an unknown Reward is refused, not an empty last page.
    expect(
      await outcome(
        listPublicRewards(f.principal, {
          projectId: f.projectId,
          after: Buffer.from(JSON.stringify(["erw_missing"])).toString(
            "base64url",
          ),
        }),
      ),
    ).toEqual({ ok: false, code: "invalid" });
  });
});

describe("fulfillment", () => {
  it("records one fulfillment per Reward, idempotently, and a revocation after a void", async () => {
    const f = await fixture();
    await storageRule(f);
    await upload(f, "ana", "1");
    const [reward] = await rewardsOf(f);
    const body = {
      projectId: f.projectId,
      rewardId: reward!.id,
      externalReference: "grant_1",
    };
    expect(await outcome(revokeReward(f.principal, body))).toEqual({
      ok: false,
      code: "invalid",
    });
    const fulfilled = await accepted(fulfillReward(f.principal, body));
    expect(fulfilled).toMatchObject({
      fulfillmentStatus: "fulfilled",
      fulfillment: {
        externalReference: "grant_1",
        actor: "api",
      },
    });
    // A retry converges; other facts conflict.
    expect(await accepted(fulfillReward(f.principal, body))).toEqual(fulfilled);
    expect(
      await outcome(
        fulfillReward(f.principal, { ...body, externalReference: "grant_2" }),
      ),
    ).toEqual({ ok: false, code: "conflict" });
    expect(
      await outcome(
        fulfillReward(f.principal, { ...body, rewardId: "erw_unknown" }),
      ),
    ).toEqual({ ok: false, code: "not_found" });
    await accepted(
      voidReward(f.principal, {
        projectId: f.projectId,
        rewardId: reward!.id,
        operationKey: "void",
        reasonCode: "fraud",
        reason: "Fraud",
      }),
    );
    expect(
      await accepted(
        getPublicReward(f.principal, {
          projectId: f.projectId,
          rewardId: reward!.id,
        }),
      ),
    ).toMatchObject({
      fulfillmentStatus: "revocation_pending",
    });
    expect(await accepted(revokeReward(f.principal, body))).toMatchObject({
      fulfillmentStatus: "revoked",
      revocation: { externalReference: "grant_1" },
    });
    expect((await eventsOf(f)).map((event) => event.type)).toEqual([
      "reward.earned",
      "reward.fulfilled",
      "reward.voided",
      "reward.revoked",
    ]);
    const pending = await accepted(
      listPublicRewards(f.principal, {
        projectId: f.projectId,
        fulfillmentStatus: "pending",
      }),
    );
    expect(pending).toEqual({ rewards: [], next: null });
    // A revocation converges like a fulfillment.
    expect(await accepted(revokeReward(f.principal, body))).toMatchObject({
      fulfillmentStatus: "revoked",
    });
    expect(
      await outcome(
        revokeReward(f.principal, { ...body, externalReference: "other" }),
      ),
    ).toEqual({ ok: false, code: "conflict" });
    // Each change of the one record is in its history.
    const actor = principalRef(f.principal);
    expect(await historyOf(f, reward!.id)).toEqual([
      { from: null, to: "pending", actor: "system:worker" },
      { from: "pending", to: "fulfilled", actor },
      { from: "fulfilled", to: "revocation_pending", actor },
      { from: "revocation_pending", to: "revoked", actor },
    ]);
    expect(
      await db
        .select({ id: schema.rewardFulfillment.id })
        .from(schema.rewardFulfillment)
        .where(eq(schema.rewardFulfillment.rewardId, reward!.id)),
    ).toHaveLength(1);
  });

  it("cancels the delivery of a Reward voided before its grant", async () => {
    const f = await fixture();
    await storageRule(f);
    await upload(f, "ana", "1");
    const [reward] = await rewardsOf(f);
    expect(await publicOf(f, reward!.id)).toMatchObject({
      fulfillmentStatus: "pending",
      delivery: {
        method: "operator",
        status: "pending",
        reason: "awaiting_operator",
      },
    });
    await voidOf(f, reward!.id);
    expect(await publicOf(f, reward!.id)).toMatchObject({
      fulfillmentStatus: "cancelled",
      fulfillment: null,
      delivery: { status: "cancelled", reason: null },
    });
    // A cancelled record is final: a late grant is a conflict.
    const body = { projectId: f.projectId, rewardId: reward!.id };
    expect(await outcome(fulfillReward(f.principal, body))).toEqual({
      ok: false,
      code: "conflict",
    });
    expect(await outcome(revokeReward(f.principal, body))).toEqual({
      ok: false,
      code: "invalid",
    });
    expect(await historyOf(f, reward!.id)).toEqual([
      { from: null, to: "pending", actor: "system:worker" },
      { from: "pending", to: "cancelled", actor: principalRef(f.principal) },
    ]);
  });

  it("lists the Rewards of one delivery method", async () => {
    const f = await fixture();
    await moneyRule(f, "custom_sale", "cash");
    await moneyRule(f, "custom_topup", "credit");
    const cash = await occur(f, "custom_sale", "ana");
    const credit = await occur(f, "custom_topup", "ana");
    const listed = async (deliveryMethod: string) =>
      (
        await accepted(
          listPublicRewards(f.principal, {
            projectId: f.projectId,
            deliveryMethod,
          }),
        )
      ).rewards.map((reward) => reward.id);
    expect(await listed("manual")).toEqual([cash.id]);
    expect(await listed("operator")).toEqual([credit.id]);
    expect(
      await outcome(
        listPublicRewards(f.principal, {
          projectId: f.projectId,
          deliveryMethod: "courier",
        }),
      ),
    ).toEqual({ ok: false, code: "invalid" });
  });

  it("takes the operator's record of a cash Reward that it paid itself", async () => {
    const f = await fixture();
    await moneyRule(f, "custom_sale", "cash");
    await db.insert(schema.programDeliverySettings).values({
      projectId: f.projectId,
      programId: f.programId,
      cashMethod: "manual",
    });
    const cash = await occur(f, "custom_sale", "ana");
    const body = {
      projectId: f.projectId,
      rewardId: cash.id,
      externalReference: "bank-transfer-1",
    };
    expect(await publicOf(f, cash.id)).toMatchObject({
      delivery: { method: "manual", reason: "awaiting_operator" },
    });
    expect(await accepted(fulfillReward(f.principal, body))).toMatchObject({
      fulfillmentStatus: "fulfilled",
      fulfillment: { externalReference: "bank-transfer-1", actor: "api" },
      delivery: { method: "manual", status: "fulfilled", reason: null },
    });
    // A paid cash Reward is never revoked.
    await voidOf(f, cash.id);
    expect(await publicOf(f, cash.id)).toMatchObject({
      fulfillmentStatus: "fulfilled",
    });
    expect(await outcome(revokeReward(f.principal, body))).toEqual({
      ok: false,
      code: "invalid",
    });
  });

  it("refuses a fulfillment in the future", async () => {
    const f = await fixture();
    await storageRule(f);
    await upload(f, "ana", "1");
    const [reward] = await rewardsOf(f);
    expect(
      await outcome(
        fulfillReward(f.principal, {
          projectId: f.projectId,
          rewardId: reward!.id,
          occurredAt: later().toISOString(),
        }),
      ),
    ).toEqual({ ok: false, code: "invalid" });
  });
});

describe("webhook event feed", () => {
  it("pages in commit order and never passes an event of an open transaction", async () => {
    const f = await fixture();
    await storageRule(f);
    await upload(f, "ana", "1");
    await upload(f, "ana", "2");
    await settled(db);
    const all = await accepted(
      listWebhookEvents(f.principal, { projectId: f.projectId, limit: 500 }),
    );
    // Each upload is recorded with its decision, then earns.
    expect(all.events.map((event) => event.type)).toEqual([
      "event.recorded",
      "reward.earned",
      "event.recorded",
      "reward.earned",
    ]);
    for (const event of all.events)
      expect(webhookEventSchema.parse(event)).toEqual(event);
    expect(all.events[1]).toMatchObject({
      projectId: f.projectId,
      environment: "live",
      apiVersion: "2026-10-04",
      data: { reward: { benefitKind: "custom" } },
    });
    const page = await accepted(
      listWebhookEvents(f.principal, { projectId: f.projectId, limit: 1 }),
    );
    expect(page.events).toEqual(all.events.slice(0, 1));
    const rest = await accepted(
      listWebhookEvents(f.principal, {
        projectId: f.projectId,
        after: page.next!,
      }),
    );
    expect(rest.events).toEqual(all.events.slice(1));
    // An older transaction holds an event; a newer one commits its own.
    const [first, second] = await rewardsOf(f);
    const holder = hold(db, (tx) =>
      tx.insert(schema.webhookEvent).values({
        projectId: f.projectId,
        type: "reward.earned",
        apiVersion: "2026-10-04",
        subjectId: first!.id,
        data: all.events[1]!.data,
      }),
    );
    await holder.pid;
    await accepted(
      fulfillReward(f.principal, {
        projectId: f.projectId,
        rewardId: second!.id,
      }),
    );
    const blocked = await accepted(
      listWebhookEvents(f.principal, {
        projectId: f.projectId,
        after: rest.next!,
      }),
    );
    expect(blocked).toEqual({ events: [], next: rest.next });
    await holder.release();
    await settled(db);
    const released = await accepted(
      listWebhookEvents(f.principal, {
        projectId: f.projectId,
        after: rest.next!,
      }),
    );
    expect(released.events.map((event) => event.type)).toEqual([
      "reward.earned",
      "reward.fulfilled",
    ]);
  });
});

describe("webhooks", () => {
  /** The reference Standard Webhooks verifier: the payload, or a throw. */
  const verify = (
    body: string,
    headers: Record<string, string>,
    secret: string,
  ): unknown => new Webhook(secret).verify(body, headers);
  /** A transport that records requests and answers with `status`. */
  const recorder = (status = 200) => {
    const requests: {
      url: string;
      body: string;
      headers: Record<string, string>;
    }[] = [];
    const transport: WebhookTransport = {
      allowPrivateTargets: false,
      resolve: () => Promise.resolve(["93.184.216.34"]),
      send: ({ url, addresses, body, headers }) => {
        // The sender connects only to the addresses it checked.
        expect(addresses).toEqual(["93.184.216.34"]);
        requests.push({ url: url.toString(), body, headers });
        return Promise.resolve(status);
      },
    };
    return { requests, transport };
  };

  it("signs each delivery and fulfills a Reward on a 2xx by default", async () => {
    const f = await fixture();
    const endpoint = await accepted(
      createWebhookEndpoint(
        f.principal,
        {
          projectId: f.projectId,
          url: "https://grants.example.com/refref",
          eventTypes: ["reward.earned", "reward.fulfilled"],
        },
        { allowPrivateTargets: false },
      ),
    );
    const explicit = await accepted(
      createWebhookEndpoint(
        f.principal,
        {
          projectId: f.projectId,
          url: "https://queue.example.com/refref",
          eventTypes: ["reward.earned"],
          fulfillmentMode: "explicit",
        },
        { allowPrivateTargets: false },
      ),
    );
    await storageRule(f);
    await upload(f, "ana", "1");
    const { requests, transport } = recorder();
    // Both answer 2xx; only the on_delivery endpoint's answer fulfills.
    await processWebhookBatch(db, transport);
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      const secret =
        request.url === endpoint.url ? endpoint.secret : explicit.secret;
      expect(verify(request.body, request.headers, secret)).toEqual(
        JSON.parse(request.body),
      );
      expect(request.headers["webhook-id"]).toBe(
        (JSON.parse(request.body) as { id: string }).id,
      );
      expect(JSON.parse(request.body)).toMatchObject({
        type: "reward.earned",
        data: { reward: { custom: { quantity: 500 } } },
      });
    }
    const [reward] = await rewardsOf(f);
    const after = await accepted(
      getPublicReward(f.principal, {
        projectId: f.projectId,
        rewardId: reward!.id,
      }),
    );
    expect(after).toMatchObject({
      fulfillmentStatus: "fulfilled",
      fulfillment: { actor: "webhook" },
    });
    // The product's own confirmation after the webhook converges.
    expect(
      await accepted(
        fulfillReward(f.principal, {
          projectId: f.projectId,
          rewardId: reward!.id,
          externalReference: "grant_1",
        }),
      ),
    ).toMatchObject({ fulfillmentStatus: "fulfilled" });
    // The fulfillment event goes to the endpoint that subscribes to it.
    await processWebhookBatch(db, transport);
    expect(requests.slice(2).map((request) => request.url)).toEqual([
      endpoint.url,
    ]);
  });

  it("records no fulfillment for a 202, which only acknowledges the Reward", async () => {
    const f = await fixture();
    await accepted(
      createWebhookEndpoint(
        f.principal,
        {
          projectId: f.projectId,
          url: "https://grants.example.com/refref",
          eventTypes: ["reward.earned"],
        },
        { allowPrivateTargets: false },
      ),
    );
    await storageRule(f);
    await upload(f, "ana", "1");
    const { requests, transport } = recorder(202);
    expect(await processWebhookBatch(db, transport)).toMatchObject({
      succeeded: 1,
    });
    expect(requests).toHaveLength(1);
    const [delivery] = await db
      .select()
      .from(schema.webhookDelivery)
      .where(eq(schema.webhookDelivery.projectId, f.projectId));
    expect(delivery).toMatchObject({ state: "succeeded", lastStatusCode: 202 });
    const [reward] = await rewardsOf(f);
    expect(
      await accepted(
        getPublicReward(f.principal, {
          projectId: f.projectId,
          rewardId: reward!.id,
        }),
      ),
    ).toMatchObject({ fulfillmentStatus: "pending", fulfillment: null });
  });

  it("retries a failed delivery later and refuses private addresses", async () => {
    const f = await fixture();
    await accepted(
      createWebhookEndpoint(
        f.principal,
        {
          projectId: f.projectId,
          url: "https://grants.example.com/refref",
          eventTypes: ["reward.earned"],
        },
        { allowPrivateTargets: false },
      ),
    );
    await storageRule(f);
    await upload(f, "ana", "1");
    const failing = recorder(500);
    await processWebhookBatch(db, failing.transport);
    // Private: the host resolves to 10.0.0.5, so nothing is sent.
    await db
      .update(schema.webhookDelivery)
      .set({ nextAttemptAt: new Date(0) })
      .where(eq(schema.webhookDelivery.projectId, f.projectId));
    await processWebhookBatch(db, {
      ...failing.transport,
      resolve: () => Promise.resolve(["93.184.216.34", "10.0.0.5"]),
    });
    expect(failing.requests).toHaveLength(1);
    const [delivery] = await db
      .select()
      .from(schema.webhookDelivery)
      .where(eq(schema.webhookDelivery.projectId, f.projectId));
    expect(delivery).toMatchObject({
      state: "pending",
      attemptCount: 2,
      lastError: "The host resolves to a private address.",
    });
    expect(delivery!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    const [reward] = await rewardsOf(f);
    expect(
      await accepted(
        getPublicReward(f.principal, {
          projectId: f.projectId,
          rewardId: reward!.id,
        }),
      ),
    ).toMatchObject({ fulfillmentStatus: "pending" });
  });

  it("connects to the checked address, not a second DNS answer", async () => {
    const f = await fixture();
    const received: { host?: string; signature?: string }[] = [];
    const server = createServer((request, response) => {
      received.push({
        host: request.headers.host,
        signature: request.headers["webhook-signature"] as string,
      });
      request.resume();
      response.writeHead(204).end();
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    try {
      // "grants.invalid" never resolves through DNS; the transport's answer
      // gives the only addresses. Nothing listens on ::1, so the request
      // falls back to the second checked address.
      await accepted(
        createWebhookEndpoint(
          f.principal,
          {
            projectId: f.projectId,
            url: `http://grants.invalid:${port}/refref`,
            eventTypes: ["reward.earned"],
          },
          { allowPrivateTargets: true },
        ),
      );
      await storageRule(f);
      await upload(f, "ana", "1");
      const result = await processWebhookBatch(db, {
        allowPrivateTargets: true,
        resolve: () => Promise.resolve(["::1", "127.0.0.1"]),
      });
      expect(result).toMatchObject({ succeeded: 1, failures: [] });
      expect(received).toEqual([
        {
          host: `grants.invalid:${port}`,
          signature: expect.stringMatching(
            /^v1,[A-Za-z0-9+/]{43}=$/,
          ) as unknown,
        },
      ]);
    } finally {
      server.close();
    }
  });

  it("records an endpoint that does not answer in time", async () => {
    const f = await fixture();
    const server = createServer(() => undefined);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    try {
      await accepted(
        createWebhookEndpoint(
          f.principal,
          {
            projectId: f.projectId,
            url: `http://127.0.0.1:${port}/refref`,
            eventTypes: ["reward.earned"],
          },
          { allowPrivateTargets: true },
        ),
      );
      await storageRule(f);
      await upload(f, "ana", "1");
      await processWebhookBatch(db, {
        allowPrivateTargets: true,
        timeoutMs: 200,
      });
      const [delivery] = await db
        .select()
        .from(schema.webhookDelivery)
        .where(eq(schema.webhookDelivery.projectId, f.projectId));
      expect(delivery).toMatchObject({
        state: "pending",
        lastError: "The endpoint did not answer in time.",
      });
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  it("refuses http, private, and localhost URLs when an endpoint is created", async () => {
    const f = await fixture();
    const policy = { allowPrivateTargets: false };
    for (const url of [
      "http://grants.example.com/refref",
      "https://10.0.0.5/refref",
      "https://[::1]/refref",
      "https://grants.localhost/refref",
    ])
      expect(
        await outcome(
          createWebhookEndpoint(
            f.principal,
            { projectId: f.projectId, url },
            policy,
          ),
        ),
      ).toEqual({ ok: false, code: "invalid" });
    const endpoint = await accepted(
      createWebhookEndpoint(
        f.principal,
        { projectId: f.projectId, url: "https://grants.example.com/refref" },
        policy,
      ),
    );
    expect(
      await outcome(
        updateWebhookEndpoint(
          f.principal,
          {
            projectId: f.projectId,
            endpointId: endpoint.id,
            url: "http://grants.example.com/refref",
          },
          policy,
        ),
      ),
    ).toEqual({ ok: false, code: "invalid" });
  });

  it("signs with each active secret during a rotation", async () => {
    const f = await fixture();
    const endpoint = await accepted(
      createWebhookEndpoint(
        f.principal,
        {
          projectId: f.projectId,
          url: "https://grants.example.com/refref",
          eventTypes: ["reward.earned"],
        },
        { allowPrivateTargets: false },
      ),
    );
    expect(endpoint.secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
    expect(endpoint.apiVersion).toBe("2026-10-04");
    const rotated = await accepted(
      rotateWebhookSecret(f.principal, {
        projectId: f.projectId,
        endpointId: endpoint.id,
      }),
    );
    await storageRule(f);
    await upload(f, "ana", "1");
    const { requests, transport } = recorder();
    await processWebhookBatch(db, transport);
    const [request] = requests;
    expect(request!.headers["webhook-signature"]!.split(" ")).toHaveLength(2);
    // A receiver that holds either secret accepts the request.
    for (const secret of [endpoint.secret, rotated.secret])
      expect(verify(request!.body, request!.headers, secret)).toMatchObject({
        type: "reward.earned",
      });
    expect(() =>
      verify(
        request!.body,
        request!.headers,
        "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
      ),
    ).toThrow();
  });

  it("logs each attempt and replays a delivery", async () => {
    const f = await fixture();
    await accepted(
      createWebhookEndpoint(
        f.principal,
        {
          projectId: f.projectId,
          url: "https://grants.example.com/refref",
          eventTypes: ["reward.earned"],
          fulfillmentMode: "explicit",
        },
        { allowPrivateTargets: false },
      ),
    );
    await storageRule(f);
    await upload(f, "ana", "1");
    await processWebhookBatch(db, recorder(500).transport);
    await db
      .update(schema.webhookDelivery)
      .set({ nextAttemptAt: new Date(0) })
      .where(eq(schema.webhookDelivery.projectId, f.projectId));
    await processWebhookBatch(db, recorder(204).transport);
    const [delivery] = await db
      .select()
      .from(schema.webhookDelivery)
      .where(eq(schema.webhookDelivery.projectId, f.projectId));
    expect(delivery).toMatchObject({ state: "succeeded", attemptCount: 2 });
    const byDelivery = { projectId: f.projectId, deliveryId: delivery!.id };
    const attempts = await accepted(
      listWebhookAttempts(f.principal, byDelivery),
    );
    expect(
      attempts.map(({ statusCode, error }) => ({ statusCode, error })),
    ).toEqual([
      { statusCode: 204, error: null },
      { statusCode: 500, error: "The endpoint answered 500." },
    ]);
    for (const attempt of attempts)
      expect(attempt.durationMs).toBeGreaterThanOrEqual(0);
    // A replay sends the delivery again and keeps the earlier attempts.
    expect(
      await accepted(resendWebhookDelivery(f.principal, byDelivery)),
    ).toMatchObject({ state: "pending", attemptCount: 0 });
    const replay = recorder(200);
    await processWebhookBatch(db, replay.transport);
    expect(replay.requests).toHaveLength(1);
    expect(
      await accepted(listWebhookAttempts(f.principal, byDelivery)),
    ).toHaveLength(3);
  });

  it("sends a signed sample event of each type as a test", async () => {
    const f = await fixture();
    const endpoint = await accepted(
      createWebhookEndpoint(
        f.principal,
        { projectId: f.projectId, url: "https://grants.example.com/refref" },
        { allowPrivateTargets: false },
      ),
    );
    const { requests, transport } = recorder(204);
    for (const eventType of endpoint.eventTypes)
      expect(
        await accepted(
          sendWebhookTest(
            f.principal,
            { projectId: f.projectId, endpointId: endpoint.id, eventType },
            transport,
          ),
        ),
      ).toEqual({ ok: true, statusCode: 204, error: null });
    expect(
      requests.map((request) =>
        verify(request.body, request.headers, endpoint.secret),
      ),
    ).toEqual(
      endpoint.eventTypes.map((type): unknown =>
        expect.objectContaining({
          id: expect.stringMatching(/^wev_test_/) as unknown,
          type,
          apiVersion: "2026-10-04",
          projectId: f.projectId,
          environment: "live",
        }),
      ),
    );
    for (const request of requests)
      webhookEventSchema.parse(JSON.parse(request.body));
    // A test is not stored: no event, no delivery.
    await settled(db);
    expect(
      await accepted(
        listWebhookEvents(f.principal, { projectId: f.projectId }),
      ),
    ).toMatchObject({ events: [] });
  });

  it("knows private, loopback, and link-local addresses", () => {
    for (const address of [
      "::7f00:1",
      "64:ff9b::a9fe:a9fe",
      "64:ff9b::10.0.0.1",
      "64:ff9b:1::5db8:d822",
      "2002:7f00:1::",
      "fec0::1",
      "::ffff:0:7f00:1",
      "127.0.0.1",
      "10.1.2.3",
      "172.20.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "::1",
      "fd00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "not-an-ip",
    ])
      expect(isPrivateAddress(address)).toBe(true);
    // NAT64 and 6to4 addresses are as public as the IPv4 address inside.
    for (const address of [
      "93.184.216.34",
      "2606:2800:220:1::1",
      "64:ff9b::5db8:d822",
      "64:ff9b::93.184.216.34",
      "2002:5db8:d822::1",
    ])
      expect(isPrivateAddress(address)).toBe(false);
  });
});

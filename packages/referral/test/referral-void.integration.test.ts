import { setTimeout as sleep } from "node:timers/promises";
import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import {
  createWorkspaceProject,
  migratedDatabase,
} from "../../coredb/test/tenant-world.js";
import { getReferral, listReferrals } from "../src/console.js";
import { processRewardBatch } from "../src/earning.js";
import { intakeEvent } from "../src/events.js";
import { processAttributionBatch } from "../src/processing.js";
import {
  enrollParticipant,
  publishAttributionPolicy,
} from "../src/programs.js";
import { recordReferral } from "../src/recorded-referrals.js";
import { voidReferral } from "../src/referral-void.js";
import { voidReward } from "../src/rewards.js";
import type { Principal, ReferralError } from "../src/service.js";
import { createBenefitRule } from "../src/terms.js";
import { accepted, later, processed } from "./tenant-facts.js";

// An operator voids a referral: the void is final, it voids each
// Reward of the referral, and later facts of the referee get no referral.

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let client: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
let sequence = 0;

beforeAll(async () => {
  cluster = await startPostgres();
  client = await migratedDatabase(cluster, "referral_void");
  db = drizzle(client, { schema });
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});

const failure = <A>(operation: Effect.Effect<A, ReferralError, Database>) =>
  Effect.runPromise(
    operation.pipe(Effect.flip, Effect.provideService(Database, db)),
  );

const individual = (externalId: string) => ({
  kind: "individual" as const,
  externalId,
});

/**
 * A Project with a policy, a cash referrer rule and a credit referee rule on
 * `signup`, an enrolled referrer, and a recorded referral of `referee`.
 */
async function fixture() {
  const key = `referral-void-${++sequence}`;
  const created = await createWorkspaceProject(client, key, `${key}-secret`);
  const { workspaceId, projectId, programId } = created;
  const operator: Principal = { workspaceId, kind: "user", id: "operator" };
  const backend: Principal = {
    workspaceId,
    kind: "api_key",
    id: "backend",
    environment: "live",
  };
  const worker: Principal = { workspaceId, kind: "system", id: "worker" };
  await accepted(
    db,
    publishAttributionPolicy(operator, { projectId, changeNote: "Launch" }),
  );
  for (const beneficiaryRole of ["referrer", "referee"] as const)
    await accepted(
      db,
      createBenefitRule(operator, {
        projectId,
        programId,
        eventType: "signup",
        beneficiaryRole,
        purpose: "primary",
        name: `${beneficiaryRole} reward`,
        terms: {
          benefitKind: beneficiaryRole === "referrer" ? "cash" : "credit",
          calculation: "fixed",
          fixedAmountMinor: "500",
          currency: "USD",
          currencyExponent: 2,
          durationMode: "once",
          changeNote: "Launch",
        },
      }),
    );
  const referrer = individual(`${key}-referrer`);
  await accepted(
    db,
    enrollParticipant(backend, { projectId, participant: referrer, programId }),
  );
  const referee = individual(`${key}-referee`);
  const referral = await accepted(
    db,
    recordReferral(operator, { projectId, programId, referee, referrer }),
  );
  const purchase = (id: string) =>
    accepted(
      db,
      intakeEvent(backend, {
        type: "purchase",
        projectId,
        participant: referee,
        purchase: {
          resourceType: "invoice",
          externalResourceId: id,
          paidAt: new Date().toISOString(),
          currency: "USD",
          currencyExponent: 2,
          paidAmountMinor: "1000",
          taxMinor: "0",
          commissionableAmountMinor: "1000",
        },
      }),
    );
  const signup = () =>
    accepted(
      db,
      intakeEvent(backend, { type: "signup", projectId, participant: referee }),
    );
  const attribute = () =>
    processed(db, processAttributionBatch(worker, { projectId, now: later() }));
  const earn = () =>
    processed(db, processRewardBatch(worker, { projectId, now: later() }));
  const voidInput = (operationKey: string) => ({
    projectId,
    referralId: referral.referralId,
    operationKey,
    reasonCode: "fraud" as const,
    reason: "The referee is a second account of the referrer.",
  });
  const rewards = () =>
    db
      .select({
        id: schema.earnedReward.id,
        role: schema.earnedReward.beneficiaryRole,
      })
      .from(schema.earnedReward)
      .where(eq(schema.earnedReward.projectId, projectId));
  return {
    ...created,
    key,
    operator,
    backend,
    referrer,
    referee,
    referral,
    signup,
    purchase,
    attribute,
    earn,
    voidInput,
    rewards,
  };
}

describe("referral void", () => {
  it("voids the referral and each of its Rewards, and later facts get no referral", async () => {
    const f = await fixture();
    await f.signup();
    await f.attribute();
    await f.earn();
    const earned = await f.rewards();
    expect(earned.map((row) => row.role).sort()).toEqual([
      "referee",
      "referrer",
    ]);
    // A Reward that an operator voided before keeps its own void.
    const [first] = earned;
    await accepted(
      db,
      voidReward(f.operator, {
        projectId: f.projectId,
        rewardId: first!.id,
        operationKey: "reward-void",
        reasonCode: "duplicate",
        reason: "Duplicate",
      }),
    );
    const result = await accepted(
      db,
      voidReferral(f.operator, f.voidInput("referral-void")),
    );
    expect(result).toMatchObject({
      referralId: f.referral.referralId,
      reasonCode: "fraud",
      actor: "user:operator",
      rewardIds: [earned[1]!.id],
    });
    const voids = await db
      .select()
      .from(schema.rewardVoid)
      .where(eq(schema.rewardVoid.projectId, f.projectId));
    expect(
      Object.fromEntries(
        voids.map((row) => [row.rewardId, row.referralVoidId]),
      ),
    ).toEqual({ [first!.id]: null, [earned[1]!.id]: result.voidId });
    // The voided Rewards are not delivered.
    const deliveries = await db
      .select({ status: schema.rewardFulfillment.status })
      .from(schema.rewardFulfillment)
      .where(
        inArray(
          schema.rewardFulfillment.rewardId,
          earned.map((row) => row.id),
        ),
      );
    expect(deliveries.map((row) => row.status)).toEqual([
      "cancelled",
      "cancelled",
    ]);
    const events = await db
      .select({
        type: schema.webhookEvent.type,
        subjectId: schema.webhookEvent.subjectId,
      })
      .from(schema.webhookEvent)
      .where(
        and(
          eq(schema.webhookEvent.projectId, f.projectId),
          inArray(schema.webhookEvent.type, [
            "referral.voided",
            "reward.voided",
          ]),
        ),
      );
    expect(events).toEqual(
      expect.arrayContaining([
        { type: "referral.voided", subjectId: f.referral.referralId },
        { type: "reward.voided", subjectId: earned[1]!.id },
      ]),
    );
    // A later purchase of the referee gets no referral and earns nothing.
    const after = await f.purchase("invoice-1");
    await f.attribute();
    await f.earn();
    const [decision] = await db
      .select()
      .from(schema.conversionAttribution)
      .where(eq(schema.conversionAttribution.eventId, after.eventId));
    expect(decision).toMatchObject({
      outcome: "unattributed",
      reason: "referral_voided",
      referralId: null,
    });
    expect(await f.rewards()).toHaveLength(2);
    // No new referral forms for the referee.
    expect(
      await failure(
        recordReferral(f.operator, {
          projectId: f.projectId,
          programId: f.programId,
          referee: f.referee,
          referrer: f.referrer,
        }),
      ),
    ).toMatchObject({ code: "conflict" });
    // The Console reads show the void.
    const read = await accepted(
      db,
      getReferral(f.operator, {
        projectId: f.projectId,
        id: f.referral.referralId,
      }),
    );
    expect(read.void).toMatchObject({
      voidId: result.voidId,
      reasonCode: "fraud",
      actor: "user:operator",
    });
    const [listed] = await accepted(
      db,
      listReferrals(f.operator, { projectId: f.projectId, offset: 0 }),
    );
    expect(listed?.void?.voidId).toBe(result.voidId);
  });

  it("is final: a replay returns the void, other facts conflict, and another Project's referral is not found", async () => {
    const f = await fixture();
    const input = f.voidInput("void:replay");
    const first = await accepted(db, voidReferral(f.operator, input));
    expect(await accepted(db, voidReferral(f.operator, input))).toEqual(first);
    for (const changed of [
      { reason: "Another reason" },
      { reasonCode: "other" as const },
      { operationKey: "void:second" },
    ])
      expect(
        await failure(voidReferral(f.operator, { ...input, ...changed })),
      ).toMatchObject({ code: "conflict" });
    const foreign = await fixture();
    expect(
      await failure(
        voidReferral(foreign.operator, {
          ...input,
          projectId: foreign.projectId,
        }),
      ),
    ).toMatchObject({ code: "not_found" });
    expect(
      await failure(voidReferral(f.operator, { ...input, reason: "   " })),
    ).toMatchObject({ code: "invalid" });
  });

  it("stops a decision made before the void from earning after it", async () => {
    const f = await fixture();
    await f.signup();
    await f.attribute();
    await accepted(db, voidReferral(f.operator, f.voidInput("void")));
    await f.earn();
    expect(await f.rewards()).toEqual([]);
    const events = await db
      .select({ state: schema.event.processingState })
      .from(schema.event)
      .where(eq(schema.event.projectId, f.projectId));
    expect(events).toEqual([{ state: "complete" }]);
  });

  it("serializes a void with a concurrent earning pass", async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const f = await fixture();
      await f.signup();
      await f.attribute();
      await sleep(attempt);
      const [result] = await Promise.all([
        accepted(db, voidReferral(f.operator, f.voidInput("void:race"))),
        f.earn(),
      ]);
      // Either the pass earned first and the void voided both Rewards, or
      // the void came first and the pass earned none.
      const earned = await f.rewards();
      expect(result.rewardIds.sort()).toEqual(
        earned.map((row) => row.id).sort(),
      );
    }
  });
});

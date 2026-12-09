import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { halfUp } from "@refref/types";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  clockSkew,
  startPostgres,
} from "../../coredb/test/disposable-postgres.js";
import {
  createWorkspaceProject,
  migratedDatabase,
} from "../../coredb/test/tenant-world.js";
import { createFulfillment } from "../src/fulfillment.js";
import {
  applyPurchaseAdjustments,
  intakePurchaseAdjustment,
  processAdjustmentBatch,
} from "../src/adjustments.js";
import { captureHandle, createTouch } from "../src/capture.js";
import { fulfillReward, getPublicReward } from "../src/delivery.js";
import { intakeEvent } from "../src/events.js";
import { identifyHandle } from "../src/identify.js";
import { processAttributionBatch } from "../src/processing.js";
import { rewardLedger } from "../src/ledger.js";
import { voidReward } from "../src/rewards.js";
import {
  createReferralCode,
  enrollParticipant,
  publishAttributionPolicy,
  serverNow,
} from "../src/programs.js";
import {
  principalRef,
  type Principal,
  type ReferralError,
} from "../src/service.js";
import { createBenefitRule } from "../src/terms.js";
import { processed } from "./tenant-facts.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let client: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
const secret = "adjustment-tests-trusted-project-secret";
beforeAll(async () => {
  cluster = await startPostgres();
  client = await migratedDatabase(cluster, "adjustments");
  db = drizzle(client, { schema });
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});
function run<A>(effect: Effect.Effect<A, ReferralError, Database>) {
  return Effect.runPromise(
    effect.pipe(
      Effect.match({
        onFailure: (error) => ({ ok: false as const, error }),
        onSuccess: (value) => ({ ok: true as const, value }),
      }),
      Effect.provideService(Database, db),
    ),
  );
}
async function accepted<A>(effect: Effect.Effect<A, ReferralError, Database>) {
  const value = await run(effect);
  if (!value.ok) throw value.error;
  return value.value;
}
async function fixture(base = 100n, amount = 10n, createPurchase = true) {
  const { workspaceId, projectId, programId } = await createWorkspaceProject(
    client,
    randomUUID(),
    secret,
  );
  const principal: Principal = {
    workspaceId,
    kind: "api_key",
    id: "trusted-project",
    environment: "live",
  };
  // The enrollment creates the referrer participant.
  const referrer = { kind: "individual" as const, externalId: "referrer" };
  const enrollment = await accepted(
    enrollParticipant(principal, {
      projectId,
      participant: referrer,
      programId,
    }),
  );
  const code = await accepted(
    createReferralCode(principal, {
      projectId,
      participant: referrer,
      programId,
    }),
  );
  await accepted(
    publishAttributionPolicy(principal, { projectId, changeNote: "Initial" }),
  );
  const rules = [];
  for (let index = 0; index < 3; index++) {
    rules.push(
      await accepted(
        createBenefitRule(principal, {
          projectId,
          programId,
          eventType: "purchase",
          beneficiaryRole: "referrer",
          // One primary rule per slot; the others stack as bonus rules.
          purpose: index === 0 ? "primary" : "bonus",
          name: `Rule ${index}`,
          terms:
            index === 2
              ? {
                  benefitKind: "discount",
                  calculation: "percentage_discount",
                  rateBps: 1000,
                  durationMode: "lifetime",
                  changeNote: "Discount",
                }
              : {
                  benefitKind: "cash",
                  calculation: "fixed",
                  fixedAmountMinor: amount.toString(),
                  currency: "USD",
                  currencyExponent: 2,
                  durationMode: "lifetime",
                  changeNote: "Cash",
                },
        }),
      ),
    );
  }
  // A referral click, and the handle of its browser.
  const touch = await accepted(
    createTouch(principal, { projectId, refCode: code.code }),
  );
  const { handle } = await accepted(
    captureHandle({ handoffToken: touch.handoffToken }),
  );
  // The participant of the Purchase.
  const referee = { kind: "group" as const, externalId: "referee" };
  const acceptPurchase = async () => {
    // The account of the participant is created in the browser of the click.
    await accepted(
      identifyHandle(principal, { projectId, handle, participant: referee }),
    );
    const occurredAt = (await serverNow(db)).toISOString();
    const event = await accepted(
      intakeEvent(principal, {
        type: "purchase",
        projectId,
        participant: referee,
        purchase: {
          resourceType: "invoice",
          externalResourceId: "invoice",
          paidAt: occurredAt,
          currency: "USD",
          currencyExponent: 2,
          paidAmountMinor: base.toString(),
          taxMinor: "0",
          commissionableAmountMinor: base.toString(),
        },
      }),
    );
    await processed(db, processAttributionBatch(principal, { projectId }));
    const [purchase] = await db
      .select()
      .from(schema.purchase)
      .where(eq(schema.purchase.eventId, event.eventId));
    if (!purchase) throw new Error("Fixture Purchase missing");
    return purchase;
  };
  if (createPurchase) await acceptPurchase();
  return {
    principal,
    projectId,
    programId,
    referrerParticipantId: enrollment.participantId,
    amount,
    rules,
    acceptPurchase,
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

/** Insert immutable earning fixtures to isolate adjustment behavior. Attribution,
 * terms, capture and economic Purchase facts use their regular shared services. */
async function earn(f: Fixture, index = 0) {
  return db.transaction(async (tx) => {
    const [purchase] = await tx
      .select()
      .from(schema.purchase)
      .where(eq(schema.purchase.projectId, f.projectId))
      .for("update");
    if (!purchase) throw new Error("Fixture Purchase missing");
    const [decision] = await tx
      .select()
      .from(schema.conversionAttribution)
      .where(eq(schema.conversionAttribution.eventId, purchase.eventId));
    if (!decision) throw new Error("Fixture decision missing");
    const rule = f.rules[index]!;
    const [evaluation] = await tx
      .insert(schema.rewardEvaluation)
      .values({
        projectId: f.projectId,
        participantId: purchase.participantId,
        eventId: purchase.eventId,
        conversionAttributionId: decision.id,
        programId: f.programId,
        ruleId: rule.ruleId,
        termsVersionId: rule.termsVersionId,
        beneficiaryRole: "referrer",
        outcome: "earned",
        reason: "fixture",
        calculationSnapshot: {},
      })
      .returning();
    const [reward] = await tx
      .insert(schema.earnedReward)
      .values({
        projectId: f.projectId,
        participantId: purchase.participantId,
        evaluationId: evaluation!.id,
        programId: f.programId,
        ruleId: rule.ruleId,
        termsVersionId: rule.termsVersionId,
        beneficiaryRole: "referrer",
        beneficiaryParticipantId: f.referrerParticipantId,
        purchaseId: purchase.id,
        ...(index === 2
          ? {
              benefitKind: "discount" as const,
              typedBenefitSnapshot: {
                kind: "percentage_discount",
                rateBps: 1000,
              },
            }
          : {
              benefitKind: "cash" as const,
              amountMinor: f.amount,
              currency: "USD",
              currencyExponent: 2,
            }),
      })
      .returning();
    // Earning creates the fulfillment record with the Reward.
    await createFulfillment(tx, reward!);
    await applyPurchaseAdjustments(tx, purchase);
    return reward!;
  });
}
async function request(
  f: Fixture,
  externalOperationId: string,
  delta: string,
  reversesExternalOperationId?: string,
) {
  return {
    projectId: f.projectId,
    externalOperationId,
    resourceType: "invoice",
    externalResourceId: "invoice",
    kind: reversesExternalOperationId ? "restoration" : "refund",
    occurredAt: (await serverNow(db)).toISOString(),
    currency: "USD",
    eligibleBaseDeltaMinor: delta,
    reversesExternalOperationId,
    reason: "verified_adjustment",
    evidence: { allocation: "confirmed" },
  };
}
const process = (f: Fixture) =>
  processed(
    db,
    processAdjustmentBatch(f.principal, {
      projectId: f.projectId,
      now: new Date(Date.now() + 10_000),
    }),
  );
async function net(rewardId: string) {
  const [reward] = await db
    .select()
    .from(schema.earnedReward)
    .where(eq(schema.earnedReward.id, rewardId));
  const rows = await db
    .select()
    .from(schema.rewardAdjustment)
    .where(eq(schema.rewardAdjustment.rewardId, rewardId));
  return {
    amount: rows.reduce(
      (sum, row) => sum + row.signedAmountMinor,
      reward!.amountMinor ?? 0n,
    ),
    rows,
  };
}
const voidInput = (f: Fixture, rewardId: string, operationKey: string) => ({
  projectId: f.projectId,
  rewardId,
  operationKey,
  reasonCode: "duplicate",
  reason: "Duplicate Purchase delivery",
});
async function adjustment(id: string) {
  return (
    await db
      .select()
      .from(schema.purchaseAdjustment)
      .where(eq(schema.purchaseAdjustment.id, id))
  )[0]!;
}

describe("append-only Purchase adjustments", () => {
  it("uses cumulative rounding, records tax-only zero, and deduplicates source operations", async () => {
    const f = await fixture(3n, 1n);
    const reward = await earn(f);
    const first = await request(f, "refund-a", "-1");
    const intake = await accepted(intakePurchaseAdjustment(f.principal, first));
    expect(
      (await accepted(intakePurchaseAdjustment(f.principal, first)))
        .purchaseAdjustmentId,
    ).toBe(intake.purchaseAdjustmentId);
    // The reason and evidence are audit data outside identity.
    expect(
      (
        await accepted(
          intakePurchaseAdjustment(f.principal, {
            ...first,
            reason: "Reworded reason",
            evidence: { allocation: "rechecked" },
          }),
        )
      ).purchaseAdjustmentId,
    ).toBe(intake.purchaseAdjustmentId);
    expect(await adjustment(intake.purchaseAdjustmentId)).toMatchObject({
      actor: principalRef(f.principal),
      reason: first.reason,
      evidence: first.evidence,
    });
    await process(f);
    expect((await net(reward.id)).amount).toBe(1n);
    await accepted(
      intakePurchaseAdjustment(f.principal, await request(f, "refund-b", "-1")),
    );
    await process(f);
    expect((await net(reward.id)).amount).toBe(0n);
    await accepted(
      intakePurchaseAdjustment(f.principal, await request(f, "refund-c", "-1")),
    );
    await accepted(
      intakePurchaseAdjustment(f.principal, await request(f, "tax-only", "0")),
    );
    await process(f);
    await process(f);
    const final = await net(reward.id);
    expect(final.amount).toBe(0n);
    expect(final.rows).toHaveLength(4);
    expect(final.rows.map((row) => row.signedAmountMinor).sort()).toEqual([
      -1n,
      0n,
      0n,
      0n,
    ]);
    expect(
      await run(
        intakePurchaseAdjustment(f.principal, {
          ...first,
          eligibleBaseDeltaMinor: "-2",
        }),
      ),
    ).toMatchObject({ ok: false, error: { code: "facts_conflict" } });
    expect(
      (
        await db
          .select()
          .from(schema.earnedReward)
          .where(eq(schema.earnedReward.id, reward.id))
      )[0]!.amountMinor,
    ).toBe(1n);
  });

  it("replays refunds accepted before earning and serializes refund workers with earning", async () => {
    const f = await fixture(100n, 10n);
    await accepted(
      intakePurchaseAdjustment(f.principal, await request(f, "first", "-25")),
    );
    await process(f);
    const first = await earn(f);
    expect((await net(first.id)).amount).toBe(8n);
    await accepted(
      intakePurchaseAdjustment(f.principal, await request(f, "second", "-25")),
    );
    const [second] = await Promise.all([earn(f, 1), process(f)]);
    expect((await net(first.id)).amount).toBe(5n);
    expect((await net(second.id)).amount).toBe(5n);
    expect((await net(first.id)).rows).toHaveLength(2);
    expect((await net(second.id)).rows).toHaveLength(2);
  });

  it("applies a cancellation as a debit that a restoration can reverse", async () => {
    const f = await fixture();
    const reward = await earn(f);
    const before = (await net(reward.id)).amount;
    await accepted(
      intakePurchaseAdjustment(f.principal, {
        ...(await request(f, "order:cancellation", "-100")),
        kind: "cancellation",
        reason: "Order cancelled without a full refund",
      }),
    );
    await process(f);
    expect((await net(reward.id)).amount).toBe(0n);
    await accepted(
      intakePurchaseAdjustment(
        f.principal,
        await request(f, "restore", "100", "order:cancellation"),
      ),
    );
    await process(f);
    expect((await net(reward.id)).amount).toBe(before);
  });

  it("caps restorations per original debit and rejects restoration chains", async () => {
    const f = await fixture();
    const reward = await earn(f);
    await accepted(
      intakePurchaseAdjustment(f.principal, await request(f, "debit-a", "-30")),
    );
    await accepted(
      intakePurchaseAdjustment(f.principal, await request(f, "debit-b", "-40")),
    );
    await process(f);
    // A restoration names its debit by the provider operation ID.
    const restoreA = await request(f, "restore-a", "30", "debit-a");
    const restoration = await accepted(
      intakePurchaseAdjustment(f.principal, restoreA),
    );
    // The named debit is part of the identity; the audit reason is not.
    expect(
      await accepted(
        intakePurchaseAdjustment(f.principal, {
          ...restoreA,
          reason: "reworded",
        }),
      ),
    ).toEqual(restoration);
    expect(
      await run(
        intakePurchaseAdjustment(f.principal, {
          ...restoreA,
          reversesExternalOperationId: "debit-b",
        }),
      ),
    ).toMatchObject({ ok: false, error: { code: "facts_conflict" } });
    const [debitA] = await db
      .select()
      .from(schema.purchaseAdjustment)
      .where(
        and(
          eq(schema.purchaseAdjustment.projectId, f.projectId),
          eq(schema.purchaseAdjustment.externalOperationId, "debit-a"),
        ),
      );
    expect(
      (await adjustment(restoration.purchaseAdjustmentId)).reversesAdjustmentId,
    ).toBe(debitA?.id);
    // An unknown operation, or a debit of another Purchase, is not found.
    for (const body of [
      await request(f, "restore-unknown", "1", "never-sent"),
      {
        ...(await request(f, "restore-elsewhere", "1", "debit-a")),
        externalResourceId: "other-invoice",
      },
    ])
      expect(
        await run(intakePurchaseAdjustment(f.principal, body)),
      ).toMatchObject({ ok: false, error: { code: "not_found" } });
    // Before its Purchase arrives, only the currency filter separates a debit.
    const early = async (
      operation: string,
      delta: string,
      reverses?: string,
    ) => ({
      ...(await request(f, operation, delta, reverses)),
      externalResourceId: "early-invoice",
    });
    await accepted(
      intakePurchaseAdjustment(f.principal, await early("early-debit", "-5")),
    );
    expect(
      await run(
        intakePurchaseAdjustment(f.principal, {
          ...(await early("early-restore-eur", "5", "early-debit")),
          currency: "EUR",
        }),
      ),
    ).toMatchObject({ ok: false, error: { code: "not_found" } });
    await accepted(
      intakePurchaseAdjustment(
        f.principal,
        await early("early-restore", "5", "early-debit"),
      ),
    );
    await process(f);
    const excess = await accepted(
      intakePurchaseAdjustment(
        f.principal,
        await request(f, "restore-a-again", "1", "debit-a"),
      ),
    );
    await process(f);
    expect(await adjustment(excess.purchaseAdjustmentId)).toMatchObject({
      processingState: "pending",
      processingReason: "adjustment_requires_reconciliation",
      applicationSequence: null,
    });
    expect((await net(reward.id)).amount).toBe(6n);
    expect(
      await run(
        intakePurchaseAdjustment(
          f.principal,
          await request(f, "cycle", "1", "restore-a"),
        ),
      ),
    ).toMatchObject({ ok: false, error: { code: "invalid" } });
    await accepted(
      intakePurchaseAdjustment(
        f.principal,
        await request(f, "restore-b", "40", "debit-b"),
      ),
    );
    await process(f);
    expect((await net(reward.id)).amount).toBe(10n);
  });

  it("does not silently repair an invalid earlier debit after a later restoration", async () => {
    const f = await fixture();
    const reward = await earn(f);
    await accepted(
      intakePurchaseAdjustment(f.principal, await request(f, "first", "-80")),
    );
    await process(f);
    const held = await accepted(
      intakePurchaseAdjustment(
        f.principal,
        await request(f, "too-much", "-30"),
      ),
    );
    await process(f);
    await accepted(
      intakePurchaseAdjustment(
        f.principal,
        await request(f, "restore", "80", "first"),
      ),
    );
    await process(f);
    await process(f);
    expect(await adjustment(held.purchaseAdjustmentId)).toMatchObject({
      processingState: "pending",
      processingReason: "adjustment_requires_reconciliation",
      applicationSequence: null,
    });
    expect((await net(reward.id)).amount).toBe(10n);
  });

  it("retains an unknown Purchase operation and resolves it once the Purchase arrives", async () => {
    const f = await fixture(100n, 10n, false);
    const body = await request(f, "early-refund", "-50");
    const early = await accepted(intakePurchaseAdjustment(f.principal, body));
    await process(f);
    expect(await adjustment(early.purchaseAdjustmentId)).toMatchObject({
      purchaseId: null,
      processingReason: "purchase_not_found",
    });
    // The Purchase ends the wait at once, before the retry time.
    const hour = new Date(Date.now() + 3_600_000);
    await db
      .update(schema.purchaseAdjustment)
      .set({ nextAttemptAt: hour })
      .where(eq(schema.purchaseAdjustment.id, early.purchaseAdjustmentId));
    await f.acceptPurchase();
    expect(
      (await adjustment(early.purchaseAdjustmentId)).nextAttemptAt.getTime(),
    ).toBeLessThanOrEqual(Date.now() + clockSkew);
    const reward = await earn(f);
    expect((await net(reward.id)).amount).toBe(5n);
    expect(await adjustment(early.purchaseAdjustmentId)).toMatchObject({
      processingState: "complete",
      applicationSequence: 1,
    });
    expect(
      (await accepted(intakePurchaseAdjustment(f.principal, body)))
        .purchaseAdjustmentId,
    ).toBe(early.purchaseAdjustmentId);
  });

  it("preserves an unknown-target currency conflict as pending and enforces scope", async () => {
    const f = await fixture(100n, 10n, false);
    const body = {
      ...(await request(f, "wrong-currency", "-10")),
      currency: "EUR",
    };
    const early = await accepted(intakePurchaseAdjustment(f.principal, body));
    await f.acceptPurchase();
    await process(f);
    expect(await adjustment(early.purchaseAdjustmentId)).toMatchObject({
      purchaseId: null,
      processingState: "pending",
      processingReason: "adjustment_requires_reconciliation",
    });
    expect(
      (await accepted(intakePurchaseAdjustment(f.principal, body)))
        .purchaseAdjustmentId,
    ).toBe(early.purchaseAdjustmentId);
    expect(
      await run(
        intakePurchaseAdjustment(f.principal, {
          ...body,
          externalOperationId: "new-currency-conflict",
        }),
      ),
    ).toMatchObject({ ok: false, error: { code: "conflict" } });
    const other = await fixture();
    expect(
      await run(
        processAdjustmentBatch(other.principal, { projectId: f.projectId }),
      ),
    ).toMatchObject({ ok: false, error: { code: "not_found" } });
  });

  it("records a late-valid operation after prior applications and replays that order for new Rewards", async () => {
    const f = await fixture(3n, 1n);
    const firstReward = await earn(f);
    const futureAt = new Date((await serverNow(db)).getTime() + 1500);
    const deferred = await accepted(
      intakePurchaseAdjustment(f.principal, {
        ...(await request(f, "future", "-1")),
        occurredAt: futureAt.toISOString(),
      }),
    );
    await process(f);
    // It waits until it occurs.
    expect(await adjustment(deferred.purchaseAdjustmentId)).toMatchObject({
      processingState: "pending",
      processingReason: "adjustment_in_future",
      nextAttemptAt: futureAt,
    });
    const current = await accepted(
      intakePurchaseAdjustment(f.principal, await request(f, "current", "-1")),
    );
    await process(f);
    expect(await adjustment(current.purchaseAdjustmentId)).toMatchObject({
      applicationSequence: 1,
    });
    await setTimeout(
      Math.max(0, futureAt.getTime() - (await serverNow(db)).getTime()) + 20,
    );
    await process(f);
    expect(await adjustment(deferred.purchaseAdjustmentId)).toMatchObject({
      applicationSequence: 2,
    });
    const secondReward = await earn(f, 1);
    expect((await net(firstReward.id)).amount).toBe(0n);
    expect((await net(secondReward.id)).amount).toBe(0n);
    const firstEffects = (await net(firstReward.id)).rows
      .map((row) => [
        row.purchaseAdjustmentId,
        row.signedAmountMinor.toString(),
      ])
      .sort();
    const secondEffects = (await net(secondReward.id)).rows
      .map((row) => [
        row.purchaseAdjustmentId,
        row.signedAmountMinor.toString(),
      ])
      .sort();
    expect(secondEffects).toEqual(firstEffects);
  });

  it("keeps percentage-discount Rewards outside monetary reversal", async () => {
    const f = await fixture();
    const discount = await earn(f, 2);
    await accepted(
      intakePurchaseAdjustment(f.principal, await request(f, "refund", "-100")),
    );
    await process(f);
    expect((await net(discount.id)).rows).toHaveLength(0);
    expect(
      (
        await db
          .select()
          .from(schema.earnedReward)
          .where(eq(schema.earnedReward.id, discount.id))
      )[0]!.typedBenefitSnapshot,
    ).toEqual({ kind: "percentage_discount", rateBps: 1000 });
  });
});

describe("operator Reward void", () => {
  it("skips a voided Reward in a later refund and still adjusts the other Reward", async () => {
    const f = await fixture();
    const voided = await earn(f, 0);
    const kept = await earn(f, 1);
    await accepted(voidReward(f.principal, voidInput(f, voided.id, "void:a")));
    const refund = await accepted(
      intakePurchaseAdjustment(f.principal, await request(f, "refund", "-50")),
    );
    await process(f);
    expect(
      (await adjustment(refund.purchaseAdjustmentId)).processingState,
    ).toBe("complete");
    expect((await net(voided.id)).rows).toHaveLength(0);
    expect((await net(kept.id)).rows).toMatchObject([
      { signedAmountMinor: -5n },
    ]);
    const ledger = new Map(
      (await rewardLedger(db, f.projectId)).map((row) => [row.id, row]),
    );
    expect(ledger.get(voided.id)).toMatchObject({
      amountMinor: 10n,
      netAmountMinor: 0n,
      void: {
        reasonCode: "duplicate",
        reason: "Duplicate Purchase delivery",
        actor: principalRef(f.principal),
      },
    });
    expect(ledger.get(kept.id)).toMatchObject({
      netAmountMinor: 5n,
      void: null,
    });
  });

  it("returns the same void for a replay and rejects other facts, a second key, and another Project", async () => {
    const f = await fixture();
    const reward = await earn(f);
    const input = voidInput(f, reward.id, "void:replay");
    const first = await accepted(voidReward(f.principal, input));
    expect(await accepted(voidReward(f.principal, input))).toEqual(first);
    const other = await earn(f, 1);
    for (const changed of [
      { reason: "Another reason" },
      { reasonCode: "fraud" },
      { rewardId: other.id },
      { operationKey: "void:second" },
    ])
      expect(
        await run(voidReward(f.principal, { ...input, ...changed })),
      ).toMatchObject({ ok: false, error: { code: "conflict" } });
    const foreign = await fixture();
    expect(
      await run(
        voidReward(foreign.principal, {
          ...input,
          projectId: foreign.projectId,
        }),
      ),
    ).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(
      await db
        .select()
        .from(schema.rewardVoid)
        .where(eq(schema.rewardVoid.projectId, f.projectId)),
    ).toHaveLength(1);
  });

  it("orders a concurrent void and refund: an adjustment then a void, or a void and no adjustment", async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const f = await fixture();
      const reward = await earn(f);
      const refund = await accepted(
        intakePurchaseAdjustment(
          f.principal,
          await request(f, "refund", "-50"),
        ),
      );
      await Promise.all([
        accepted(voidReward(f.principal, voidInput(f, reward.id, "void:race"))),
        process(f),
      ]);
      expect(
        (await adjustment(refund.purchaseAdjustmentId)).processingState,
      ).toBe("complete");
      expect(
        await db
          .select()
          .from(schema.rewardVoid)
          .where(eq(schema.rewardVoid.rewardId, reward.id)),
      ).toHaveLength(1);
      expect((await net(reward.id)).rows.length).toBeLessThanOrEqual(1);
      // After the void, no later refund adjusts the Reward.
      await accepted(
        intakePurchaseAdjustment(
          f.principal,
          await request(f, "refund-2", "-10"),
        ),
      );
      const before = (await net(reward.id)).rows;
      await process(f);
      expect((await net(reward.id)).rows).toEqual(before);
    }
  });
});

const minor = z.string().transform((value) => BigInt(value));
const snapshotSchema = z.object({
  applicationSequence: z.number(),
  originalBaseMinor: minor,
  originalRewardMinor: minor,
  remainingBaseMinor: minor,
  previousTargetMinor: minor,
  targetMinor: minor,
});

describe("proportional adjustment properties", () => {
  it("sums each Reward's deltas to its final target within bounds, in one stable application order", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.bigInt({ min: 1n, max: 1_000_000_000_000n }),
        fc.bigInt({ min: 1n, max: 1_000_000_000n }),
        fc.array(
          fc.record({
            kind: fc.constantFrom("refund", "restoration", "zero", "excess"),
            size: fc.nat(),
            pick: fc.nat(),
            processNow: fc.boolean(),
          }),
          { minLength: 1, maxLength: 6 },
        ),
        fc.nat(),
        async (base, amount, steps, lateRewardAt) => {
          const f = await fixture(base, amount);
          const rewards = [await earn(f)];
          // Model: the remaining eligible base after each applied operation and
          // each debit's unrestored amount.
          let remaining = base;
          const debits: { operationId: string; open: bigint }[] = [];
          const applied: string[] = [];
          const remainders: bigint[] = [];
          const held: string[] = [];
          for (const [index, step] of steps.entries()) {
            if (index === lateRewardAt % (steps.length + 1))
              rewards.push(await earn(f, 1));
            const open = debits.filter((debit) => debit.open > 0n);
            const debit =
              step.kind === "restoration" && open.length
                ? open[step.pick % open.length]
                : undefined;
            // Without a base to refund or a debit to restore, a step is a zero
            // refund.
            let delta = 0n;
            if (debit) delta = 1n + (BigInt(step.size) % debit.open);
            else if (step.kind === "refund" && remaining > 0n)
              delta = -(1n + (BigInt(step.size) % remaining));
            else if (step.kind === "excess")
              delta = -(remaining + 1n + BigInt(step.size % 10));
            const { purchaseAdjustmentId } = await accepted(
              intakePurchaseAdjustment(
                f.principal,
                await request(
                  f,
                  `operation-${index}`,
                  delta.toString(),
                  debit?.operationId,
                ),
              ),
            );
            if (step.kind === "excess") held.push(purchaseAdjustmentId);
            else {
              applied.push(purchaseAdjustmentId);
              remaining += delta;
              remainders.push(remaining);
              if (debit) debit.open -= delta;
              else if (delta < 0n)
                debits.push({
                  operationId: `operation-${index}`,
                  open: -delta,
                });
            }
            if (step.processNow) await process(f);
          }
          if (rewards.length === 1) rewards.push(await earn(f, 1));
          await process(f);
          await process(f);

          const operations = new Map(
            (
              await db
                .select()
                .from(schema.purchaseAdjustment)
                .where(eq(schema.purchaseAdjustment.projectId, f.projectId))
            ).map((row) => [row.id, row]),
          );
          expect(
            applied.map((id) => operations.get(id)?.applicationSequence),
          ).toEqual(applied.map((_, index) => index + 1));
          for (const id of held)
            expect(operations.get(id)).toMatchObject({
              processingState: "pending",
              processingReason: "adjustment_requires_reconciliation",
              applicationSequence: null,
            });
          const effects: bigint[][] = [];
          for (const reward of rewards) {
            const result = await net(reward.id);
            expect(result.amount).toBe(halfUp(amount * remaining, base));
            const rows = result.rows
              .map((row) => ({
                ...snapshotSchema.parse(row.calculationSnapshot),
                adjustmentId: row.purchaseAdjustmentId,
                delta: row.signedAmountMinor,
              }))
              .sort((a, b) => a.applicationSequence - b.applicationSequence);
            expect(rows.map((row) => row.adjustmentId)).toEqual(applied);
            expect(rows.map((row) => row.remainingBaseMinor)).toEqual(
              remainders,
            );
            let previous = amount;
            for (const row of rows) {
              expect(row).toMatchObject({
                originalBaseMinor: base,
                originalRewardMinor: amount,
                previousTargetMinor: previous,
                targetMinor: halfUp(amount * row.remainingBaseMinor, base),
                delta: row.targetMinor - previous,
              });
              expect(row.targetMinor).toBeGreaterThanOrEqual(0n);
              expect(row.targetMinor).toBeLessThanOrEqual(amount);
              previous = row.targetMinor;
            }
            // The deltas sum to the final target: original + sum = target.
            expect(previous).toBe(result.amount);
            effects.push(rows.map((row) => row.delta));
          }
          // A Reward earned later replays the same operations with the same
          // effects.
          expect(effects[1]).toEqual(effects[0]);
        },
      ),
      { numRuns: 25 },
    );
  }, 180_000);
});

describe("a full refund and a non-cash grant", () => {
  const publicOf = (f: Fixture, rewardId: string) =>
    accepted(
      getPublicReward(f.principal, { projectId: f.projectId, rewardId }),
    );
  const grant = (f: Fixture, rewardId: string) =>
    accepted(
      fulfillReward(f.principal, {
        projectId: f.projectId,
        rewardId,
        externalReference: "grant",
      }),
    );
  const refundAll = async (f: Fixture) => {
    await accepted(
      intakePurchaseAdjustment(f.principal, await request(f, "full", "-100")),
    );
    await process(f);
  };
  const takenBack = {
    fulfillmentStatus: "revocation_pending",
    delivery: { status: "revocation_pending", reason: "purchase_refunded" },
  };

  it("takes back a grant that was recorded before the refund", async () => {
    const f = await fixture();
    const reward = await earn(f, 2);
    await grant(f, reward.id);
    await refundAll(f);
    expect(await publicOf(f, reward.id)).toMatchObject(takenBack);
  });

  it("takes back a grant that is recorded after the refund", async () => {
    const f = await fixture();
    const reward = await earn(f, 2);
    await refundAll(f);
    // The refund does not cancel a delivery that has not happened.
    expect(await publicOf(f, reward.id)).toMatchObject({
      fulfillmentStatus: "pending",
    });
    expect(await grant(f, reward.id)).toMatchObject(takenBack);
  });

  it("keeps a grant after a partial refund", async () => {
    const f = await fixture();
    const reward = await earn(f, 2);
    await grant(f, reward.id);
    await accepted(
      intakePurchaseAdjustment(f.principal, await request(f, "part", "-50")),
    );
    await process(f);
    expect(await publicOf(f, reward.id)).toMatchObject({
      fulfillmentStatus: "fulfilled",
    });
  });
});

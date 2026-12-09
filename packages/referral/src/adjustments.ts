import { schema } from "@refref/coredb";
import {
  halfUp,
  referralIdentifierSchema,
  type PurchaseAdjustmentProcessingReason,
} from "@refref/types";
import {
  purchaseAdjustmentInputSchema,
  type PurchaseAdjustmentInput,
} from "@refref/api-contracts/v1";
import { and, asc, eq, gt, inArray, lte, ne, sql } from "drizzle-orm";
import { Effect } from "effect";
import { z } from "zod";
import { lockFulfillment, revokeRefundedFulfillment } from "./fulfillment.js";
import { serverNow } from "./programs.js";
import {
  apiSource,
  fail,
  fingerprint,
  operation,
  retryAt,
  sameFacts,
  principalRef,
  transaction,
  type Principal,
  type SourceNamespace,
  type Transaction,
} from "./service.js";
import {
  addCounts,
  emptyCounts,
  runLockedItem,
  type BatchCounts,
} from "./queue.js";

type Purchase = typeof schema.purchase.$inferSelect;
type Adjustment = typeof schema.purchaseAdjustment.$inferSelect;
type EconomicKey = Pick<
  Purchase,
  "projectId" | "sourceNamespaceId" | "resourceType" | "externalResourceId"
>;
const reconciliation = "adjustment_requires_reconciliation";
const batchSchema = z.strictObject({
  projectId: referralIdentifierSchema,
  limit: z.int().min(1).max(500).default(100),
  now: z.date().optional(),
});

function targetFilter(target: EconomicKey) {
  return and(
    eq(schema.purchaseAdjustment.projectId, target.projectId),
    eq(schema.purchaseAdjustment.sourceNamespaceId, target.sourceNamespaceId),
    eq(schema.purchaseAdjustment.resourceType, target.resourceType),
    eq(schema.purchaseAdjustment.externalResourceId, target.externalResourceId),
  );
}

/** Known targets take Purchase first. Unknown-target intake never takes Purchase after this lock. */
async function lockEconomicKey(tx: Transaction, target: EconomicKey) {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["purchase-adjustment", target.projectId, target.sourceNamespaceId, target.resourceType, target.externalResourceId])}, 0))`,
  );
}

async function lockPurchase(tx: Transaction, target: EconomicKey) {
  const [purchase] = await tx
    .select()
    .from(schema.purchase)
    .where(
      and(
        eq(schema.purchase.projectId, target.projectId),
        eq(schema.purchase.sourceNamespaceId, target.sourceNamespaceId),
        eq(schema.purchase.resourceType, target.resourceType),
        eq(schema.purchase.externalResourceId, target.externalResourceId),
      ),
    )
    .for("update");
  return purchase;
}

function result(row: Adjustment) {
  return {
    purchaseAdjustmentId: row.id,
    purchaseId: row.purchaseId,
    processingState: row.processingState,
    processingReason: row.processingReason,
  };
}

/** The transaction body of adjustment intake: one validated fact from `source`. */
async function acceptPurchaseAdjustment(
  tx: Transaction,
  principal: Principal,
  input: PurchaseAdjustmentInput,
  source: SourceNamespace,
) {
  const body = { ...input, sourceNamespaceId: source.id };
  // The reason and evidence are audit data: a retry keeps the first values.
  const { reason, evidence, ...identity } = body;
  const factsHash = fingerprint({
    ...identity,
    occurredAt: new Date(body.occurredAt).toISOString(),
  });
  const key = and(
    eq(schema.purchaseAdjustment.projectId, body.projectId),
    eq(schema.purchaseAdjustment.sourceNamespaceId, body.sourceNamespaceId),
    eq(schema.purchaseAdjustment.externalOperationId, body.externalOperationId),
  );
  const [existing] = await tx
    .select()
    .from(schema.purchaseAdjustment)
    .where(key);
  if (existing) {
    sameFacts(existing.factsHash, factsHash);
    return result(existing);
  }
  const purchase = await lockPurchase(tx, body);
  await lockEconomicKey(tx, body);
  const [replayed] = await tx
    .select()
    .from(schema.purchaseAdjustment)
    .where(key);
  if (replayed) {
    sameFacts(replayed.factsHash, factsHash);
    return result(replayed);
  }
  if (purchase && purchase.currency !== body.currency)
    fail("conflict", "Adjustment currency must match the Purchase.");
  let reversesAdjustmentId: string | undefined;
  if (body.reversesExternalOperationId) {
    // The debit's own operation key, on the same Purchase and currency.
    const [debit] = await tx
      .select()
      .from(schema.purchaseAdjustment)
      .where(
        and(
          targetFilter(body),
          eq(
            schema.purchaseAdjustment.externalOperationId,
            body.reversesExternalOperationId,
          ),
          eq(schema.purchaseAdjustment.currency, body.currency),
        ),
      );
    if (!debit)
      fail(
        "not_found",
        "Original debit not found for this Purchase and currency.",
      );
    if (debit.kind === "restoration" || debit.eligibleBaseDeltaMinor >= 0n)
      fail("invalid", "Restoration must reference an original negative debit.");
    reversesAdjustmentId = debit.id;
  }
  const [created] = await tx
    .insert(schema.purchaseAdjustment)
    .values({
      ...body,
      reversesAdjustmentId,
      occurredAt: new Date(body.occurredAt),
      eligibleBaseDeltaMinor: BigInt(body.eligibleBaseDeltaMinor),
      purchaseId: purchase?.id,
      receivedAt: sql`clock_timestamp()`,
      actor: principalRef(principal),
      factsHash,
      processingReason: purchase
        ? "adjustment_evaluation_pending"
        : "purchase_not_found",
    })
    .onConflictDoNothing({
      target: [
        schema.purchaseAdjustment.projectId,
        schema.purchaseAdjustment.sourceNamespaceId,
        schema.purchaseAdjustment.externalOperationId,
      ],
    })
    .returning();
  if (created) return result(created);
  const [accepted] = await tx
    .select()
    .from(schema.purchaseAdjustment)
    .where(key);
  if (!accepted)
    throw new Error("Adjustment acceptance returned no operation.");
  sameFacts(accepted.factsHash, factsHash);
  return result(accepted);
}

export function intakePurchaseAdjustment(principal: Principal, input: unknown) {
  return operation(
    purchaseAdjustmentInputSchema,
    principal,
    input,
    async (tx, body) =>
      acceptPurchaseAdjustment(
        tx,
        principal,
        body,
        await apiSource(tx, body.projectId),
      ),
  );
}

/** A future adjustment waits until it occurs; other waits back off. */
async function hold(
  tx: Transaction,
  row: Adjustment,
  now: Date,
  reason: PurchaseAdjustmentProcessingReason,
) {
  await tx
    .update(schema.purchaseAdjustment)
    .set({
      processingReason: reason,
      attemptCount: row.attemptCount + 1,
      nextAttemptAt:
        reason === "adjustment_in_future"
          ? row.occurredAt
          : retryAt(now, row.attemptCount),
    })
    .where(eq(schema.purchaseAdjustment.id, row.id));
  row.processingReason = reason;
}

/**
 * A new Purchase ends the wait of the adjustments that arrived before it
 * (`purchase_not_found`). They become due at once, unless they are due already.
 */
export async function wakePurchaseAdjustments(
  tx: Transaction,
  purchase: EconomicKey,
) {
  const now = await serverNow(tx);
  await tx
    .update(schema.purchaseAdjustment)
    .set({ nextAttemptAt: now })
    .where(
      and(
        targetFilter(purchase),
        eq(schema.purchaseAdjustment.processingState, "pending"),
        eq(schema.purchaseAdjustment.processingReason, "purchase_not_found"),
        gt(schema.purchaseAdjustment.nextAttemptAt, now),
      ),
    );
}

/** Caller holds Purchase FOR UPDATE. Used by earning and by the durable adjustment worker. */
export async function applyPurchaseAdjustments(
  tx: Transaction,
  purchase: Purchase,
) {
  await lockEconomicKey(tx, purchase);
  const rows = await tx
    .select()
    .from(schema.purchaseAdjustment)
    .where(targetFilter(purchase))
    .orderBy(
      asc(schema.purchaseAdjustment.receivedAt),
      sql`${schema.purchaseAdjustment.id} COLLATE "C"`,
    )
    .for("update");
  const completed = rows
    .filter((row) => row.processingState === "complete")
    .sort(
      (left, right) => left.applicationSequence! - right.applicationSequence!,
    );
  const accepted = new Map(completed.map((row) => [row.id, row]));
  const restored = new Map<string, bigint>();
  let remaining = purchase.commissionableAmountMinor;
  let sequence = 0;
  for (const row of completed) {
    remaining += row.eligibleBaseDeltaMinor;
    sequence = Math.max(sequence, row.applicationSequence!);
    if (row.reversesAdjustmentId)
      restored.set(
        row.reversesAdjustmentId,
        (restored.get(row.reversesAdjustmentId) ?? 0n) +
          row.eligibleBaseDeltaMinor,
      );
  }
  const now = await serverNow(tx);
  for (const row of rows) {
    if (
      row.processingState === "complete" ||
      row.processingReason === reconciliation
    )
      continue;
    if (row.currency !== purchase.currency) {
      await hold(tx, row, now, reconciliation);
      continue;
    }
    // Currency-invalid inbox rows cannot resolve their composite Purchase FK.
    if (!row.purchaseId)
      await tx
        .update(schema.purchaseAdjustment)
        .set({ purchaseId: purchase.id })
        .where(eq(schema.purchaseAdjustment.id, row.id));
    if (row.occurredAt > now) {
      await hold(tx, row, now, "adjustment_in_future");
      continue;
    }
    if (row.kind === "restoration") {
      const debit = accepted.get(row.reversesAdjustmentId!);
      if (!debit) {
        const original = rows.find(
          (candidate) => candidate.id === row.reversesAdjustmentId,
        );
        await hold(
          tx,
          row,
          now,
          original?.processingReason === reconciliation
            ? reconciliation
            : "restoration_debit_pending",
        );
        continue;
      }
      const restoredTotal =
        (restored.get(debit.id) ?? 0n) + row.eligibleBaseDeltaMinor;
      if (
        debit.kind === "restoration" ||
        debit.eligibleBaseDeltaMinor >= 0n ||
        restoredTotal > -debit.eligibleBaseDeltaMinor
      ) {
        await hold(tx, row, now, reconciliation);
        continue;
      }
    }
    const nextRemaining = remaining + row.eligibleBaseDeltaMinor;
    if (
      nextRemaining < 0n ||
      nextRemaining > purchase.commissionableAmountMinor
    ) {
      await hold(tx, row, now, reconciliation);
      continue;
    }
    const [finalized] = await tx
      .update(schema.purchaseAdjustment)
      .set({
        purchaseId: purchase.id,
        processingState: "complete",
        processingReason: null,
        applicationSequence: ++sequence,
        attemptCount: row.attemptCount + 1,
        nextAttemptAt: now,
      })
      .where(eq(schema.purchaseAdjustment.id, row.id))
      .returning();
    if (!finalized) throw new Error("Adjustment finalization returned no row.");
    completed.push(finalized);
    accepted.set(finalized.id, finalized);
    if (finalized.reversesAdjustmentId)
      restored.set(
        finalized.reversesAdjustmentId,
        (restored.get(finalized.reversesAdjustmentId) ?? 0n) +
          finalized.eligibleBaseDeltaMinor,
      );
    remaining = nextRemaining;
  }
  if (!completed.length) return;
  const rewards = await tx
    .select()
    .from(schema.earnedReward)
    .where(
      and(
        eq(schema.earnedReward.projectId, purchase.projectId),
        eq(schema.earnedReward.purchaseId, purchase.id),
      ),
    )
    .orderBy(asc(schema.earnedReward.id))
    .for("update");
  if (!rewards.length) return;
  // A void is final. The row locks above wait for a concurrent
  // void, so this read sees every void of these Rewards.
  const voids = await tx
    .select({ rewardId: schema.rewardVoid.rewardId })
    .from(schema.rewardVoid)
    .where(
      and(
        eq(schema.rewardVoid.projectId, purchase.projectId),
        inArray(
          schema.rewardVoid.rewardId,
          rewards.map((reward) => reward.id),
        ),
      ),
    );
  const voided = new Set(voids.map((row) => row.rewardId));
  const recorded = await tx
    .select({
      rewardId: schema.rewardAdjustment.rewardId,
      adjustmentId: schema.rewardAdjustment.purchaseAdjustmentId,
    })
    .from(schema.rewardAdjustment)
    .where(
      and(
        eq(schema.rewardAdjustment.projectId, purchase.projectId),
        eq(schema.rewardAdjustment.purchaseId, purchase.id),
      ),
    );
  const recordedPairs = new Set(
    recorded.map((row) => JSON.stringify([row.rewardId, row.adjustmentId])),
  );
  for (const reward of rewards) {
    if (voided.has(reward.id)) continue;
    if (reward.amountMinor === null) {
      await settleRefundedFulfillment(tx, reward);
      continue;
    }
    if (
      reward.currency !== purchase.currency ||
      purchase.commissionableAmountMinor <= 0n
    )
      throw new Error(
        "Monetary Reward has inconsistent Purchase money lineage.",
      );
    let remainingBase = purchase.commissionableAmountMinor;
    let previousTarget = reward.amountMinor;
    for (const adjustment of completed) {
      remainingBase += adjustment.eligibleBaseDeltaMinor;
      const target = halfUp(
        reward.amountMinor * remainingBase,
        purchase.commissionableAmountMinor,
      );
      if (recordedPairs.has(JSON.stringify([reward.id, adjustment.id]))) {
        previousTarget = target;
        continue;
      }
      await tx
        .insert(schema.rewardAdjustment)
        .values({
          projectId: purchase.projectId,
          purchaseId: purchase.id,
          purchaseAdjustmentId: adjustment.id,
          rewardId: reward.id,
          currency: purchase.currency,
          signedAmountMinor: target - previousTarget,
          calculationSnapshot: {
            policy: "proportional",
            roundingPolicy: "half_up",
            applicationSequence: adjustment.applicationSequence!,
            originalBaseMinor: purchase.commissionableAmountMinor.toString(),
            originalRewardMinor: reward.amountMinor.toString(),
            remainingBaseMinor: remainingBase.toString(),
            previousTargetMinor: previousTarget.toString(),
            targetMinor: target.toString(),
          },
        })
        .onConflictDoNothing({
          target: [
            schema.rewardAdjustment.projectId,
            schema.rewardAdjustment.purchaseAdjustmentId,
            schema.rewardAdjustment.rewardId,
          ],
        });
      previousTarget = target;
    }
    await settleRefundedFulfillment(tx, reward);
  }
}

/**
 * After the adjustments of a Purchase: a full refund takes back a delivered
 * non-cash grant.
 */
async function settleRefundedFulfillment(
  tx: Transaction,
  reward: { projectId: string; id: string },
) {
  const record = await lockFulfillment(tx, reward.projectId, reward.id);
  await revokeRefundedFulfillment(tx, record);
}

export const processAdjustmentBatch = (principal: Principal, input: unknown) =>
  Effect.gen(function* () {
    const batch = yield* operation(
      batchSchema,
      principal,
      input,
      async (tx, body) => {
        const cutoff = body.now ?? (await serverNow(tx));
        const rows = await tx
          .select()
          .from(schema.purchaseAdjustment)
          .where(
            and(
              eq(schema.purchaseAdjustment.projectId, body.projectId),
              eq(schema.purchaseAdjustment.processingState, "pending"),
              lte(schema.purchaseAdjustment.nextAttemptAt, cutoff),
              ne(schema.purchaseAdjustment.processingReason, reconciliation),
            ),
          )
          .orderBy(
            asc(schema.purchaseAdjustment.nextAttemptAt),
            asc(schema.purchaseAdjustment.id),
          )
          .limit(body.limit);
        return { projectId: body.projectId, cutoff, rows };
      },
    );
    const counts = emptyCounts();
    for (const selected of batch.rows)
      addCounts(
        counts,
        yield* transaction(principal, batch.projectId, async (tx) => {
          const own = emptyCounts();
          await processAdjustment(
            tx,
            batch.projectId,
            selected,
            batch.cutoff,
            own,
          );
          return own;
        }),
      );
    return counts;
  });

/**
 * One selected adjustment. Its row lock comes after the Purchase lock, when the
 * Purchase exists, and after the economic-key lock, in the order of every
 * other processor. The work then runs in a savepoint (`runLockedItem`).
 */
async function processAdjustment(
  tx: Transaction,
  projectId: string,
  selected: Adjustment,
  cutoff: Date,
  counts: BatchCounts,
) {
  const purchase = await lockPurchase(tx, selected);
  await lockEconomicKey(tx, selected);
  const [row] = await tx
    .select()
    .from(schema.purchaseAdjustment)
    .where(eq(schema.purchaseAdjustment.id, selected.id))
    .for("update");
  // Another processor handled the row after the batch selected it.
  if (
    !row ||
    row.processingState === "complete" ||
    row.processingReason === reconciliation ||
    row.nextAttemptAt > cutoff
  )
    return;
  await runLockedItem(
    tx,
    projectId,
    schema.purchaseAdjustment,
    row,
    counts,
    async (sp) => {
      if (!purchase) {
        await hold(sp, row, await serverNow(sp), "purchase_not_found");
        return "pending";
      }
      await applyPurchaseAdjustments(sp, purchase);
      const [after] = await sp
        .select({ processingState: schema.purchaseAdjustment.processingState })
        .from(schema.purchaseAdjustment)
        .where(eq(schema.purchaseAdjustment.id, row.id));
      return after?.processingState === "complete" ? "finalized" : "pending";
    },
  );
}

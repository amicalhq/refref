import { schema } from "@refref/coredb";
import { and, eq, gt, notInArray, type SQL } from "drizzle-orm";
import { Cause } from "effect";
import { serverNow } from "./programs.js";
import { retryAt, type Transaction } from "./service.js";
import { isRetryable } from "./transaction-retry.js";

type QueueTable =
  | typeof schema.event
  | typeof schema.subscriptionFact
  | typeof schema.purchaseAdjustment;

/** The item as its processor read it under the item's lock. */
type QueueItem = { id: string; attemptCount: number };

type QueueFailure = { id: string; cause: string };
export type BatchCounts = {
  finalized: number;
  pending: number;
  failures: QueueFailure[];
};

export const emptyCounts = (): BatchCounts => ({
  finalized: 0,
  pending: 0,
  failures: [],
});

/**
 * Adds the counts of one committed transaction to the batch. Each transaction
 * counts into its own `BatchCounts`, because a deadlock runs it again from
 * the start.
 */
export function addCounts(total: BatchCounts, part: BatchCounts) {
  total.finalized += part.finalized;
  total.pending += part.pending;
  total.failures.push(...part.failures);
}

/**
 * Runs one item in a savepoint and adds its result to `counts`. The caller
 * holds the lock that every processor of the item takes first, and read the
 * item after it: the party lock on the participant of the fact for attribution
 * and reward items, and the adjustment row itself, after its Purchase and
 * economic-key locks. So no other
 * transaction wrote the item meanwhile. When the item fails, the savepoint
 * undoes its writes, and the same transaction records the failure on the item:
 * `processingReason` `processing_error`, one more `attemptCount`, and a
 * `nextAttemptAt` from `retryAt`. Returns false when the item failed. When the
 * failure record fails too, both errors fail the transaction.
 */
export async function runLockedItem(
  tx: Transaction,
  projectId: string,
  table: QueueTable,
  item: QueueItem,
  counts: BatchCounts,
  work: (tx: Transaction) => Promise<"finalized" | "pending">,
) {
  try {
    counts[await tx.transaction(work)]++;
    return true;
  } catch (error) {
    // A deadlock is not the item's failure: the whole transaction runs again.
    if (isRetryable(error)) throw error;
    const cause = Cause.pretty(Cause.die(error));
    // Keep the item's own cause when the record fails too.
    try {
      const now = await serverNow(tx);
      await tx
        .update(table)
        .set({
          processingReason: "processing_error",
          attemptCount: item.attemptCount + 1,
          nextAttemptAt: retryAt(now, item.attemptCount),
        })
        .where(and(eq(table.projectId, projectId), eq(table.id, item.id)));
    } catch (recordError) {
      throw new Error(
        `The failure record of queued item ${item.id} failed. The item failed with:\n${cause}`,
        { cause: recordError },
      );
    }
    counts.failures.push({ id: item.id, cause });
    return false;
  }
}

type AttributionTable = typeof schema.event | typeof schema.subscriptionFact;

/**
 * Makes the pending items that `scope` selects due at `now`. An item that is
 * already due keeps its place in the queue. An item that waits for its own time
 * (`fact_in_future`) or for a retry (`processing_error`) keeps its wait.
 */
async function wake(
  tx: Transaction,
  table: AttributionTable,
  scope: SQL | undefined,
  now: Date,
) {
  await tx
    .update(table)
    .set({ nextAttemptAt: now })
    .where(
      and(
        scope,
        eq(table.processingState, "pending"),
        gt(table.nextAttemptAt, now),
        notInArray(table.processingReason, [
          "fact_in_future",
          "processing_error",
        ]),
      ),
    );
}

/**
 * A new lead, decision, Subscription origin, or paid-history proof of a
 * participant can end the wait of its other pending items. It wakes each
 * pending Event and SubscriptionFact of which it is the participant.
 */
export async function wakeParticipant(
  tx: Transaction,
  projectId: string,
  participantId: string,
  now: Date,
) {
  for (const table of [schema.event, schema.subscriptionFact])
    await wake(
      tx,
      table,
      and(
        eq(table.projectId, projectId),
        eq(table.participantId, participantId),
      ),
      now,
    );
}

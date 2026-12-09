import { schema } from "@refref/coredb";
import { and, asc, eq, inArray, isNull, lt, lte, min } from "drizzle-orm";
import { Effect } from "effect";
import { z } from "zod";
import {
  lockCandidateCodeOwners,
  resolveBinding,
  resolveSubscriptionPurchase,
  type AttributionResult,
} from "./attribution.js";
import { lockParty, type Participant } from "./participants.js";
import { serverNow } from "./programs.js";
import {
  addCounts,
  emptyCounts,
  runLockedItem,
  wakeParticipant,
  type BatchCounts,
} from "./queue.js";
import {
  binaryCompare,
  operation,
  retryAt,
  transaction,
  type Principal,
  type Transaction,
} from "./service.js";
import { recordEventRecorded } from "./webhook-events.js";

const batchSchema = z.strictObject({
  projectId: z.string().min(1),
  limit: z.number().int().min(1).max(500).default(100),
  now: z.date().optional(),
});
type Fact = typeof schema.subscriptionFact.$inferSelect;
type Event = typeof schema.event.$inferSelect;
/** Left-join condition for an Event's decision; attribution skips decided Events. */
const eventDecision = and(
  eq(schema.conversionAttribution.projectId, schema.event.projectId),
  eq(schema.conversionAttribution.eventId, schema.event.id),
);
const pendingFact = (projectId: string) =>
  and(
    eq(schema.subscriptionFact.projectId, projectId),
    eq(schema.subscriptionFact.processingState, "pending"),
  );
/**
 * Needs the `eventDecision` left join. Every Event gets a decision, of every
 * type.
 */
const undecidedEvent = (projectId: string) =>
  and(
    eq(schema.event.projectId, projectId),
    eq(schema.event.processingState, "pending"),
    isNull(schema.conversionAttribution.id),
  );

/** A future fact waits until it occurs; other waits back off. */
function nextAttempt(
  result: AttributionResult | undefined,
  row: Fact | Event,
  now: Date,
) {
  if (result?.state !== "pending") return now;
  return result.reason === "fact_in_future"
    ? row.occurredAt
    : retryAt(now, row.attemptCount);
}

async function processFact(
  tx: Transaction,
  party: Participant,
  fact: Fact,
  now: Date,
) {
  let result: AttributionResult<"fact_in_future"> | undefined;
  if (fact.occurredAt > now)
    result = { state: "pending", reason: "fact_in_future" };
  else if (fact.kind === "subscription.started") {
    const origin = await resolveBinding(tx, {
      party,
      subscriptionFactId: fact.id,
      occurredAt: fact.occurredAt,
    });
    result = origin;
    const [subscription] = await tx
      .select()
      .from(schema.subscription)
      .where(
        and(
          eq(schema.subscription.projectId, fact.projectId),
          eq(schema.subscription.id, fact.subscriptionId),
        ),
      )
      .for("update");
    if (!subscription) throw new Error("Commencement has no Subscription.");
    if (subscription.originState === "unresolved") {
      await tx
        .update(schema.subscription)
        .set({
          originState: origin.referral ? "attributed" : "unattributed",
          startFactId: fact.id,
          commencedAt: fact.occurredAt,
          originReferralId: origin.referral?.id ?? null,
          originPolicyVersionId: origin.policyVersionId,
          originReason: origin.reason,
          originInputs: origin.inputs,
        })
        .where(eq(schema.subscription.id, subscription.id));
    }
    // A previously arrived renewal can now inherit this origin.
    await wakeParticipant(tx, party.projectId, party.id, now);
  }
  const pending = result?.state === "pending";
  await tx
    .update(schema.subscriptionFact)
    .set({
      processingState: pending ? "pending" : "complete",
      processingReason: result?.state === "pending" ? result.reason : null,
      attemptCount: fact.attemptCount + 1,
      nextAttemptAt: nextAttempt(result, fact, now),
    })
    .where(eq(schema.subscriptionFact.id, fact.id));
  return pending ? "pending" : "finalized";
}

async function processEvent(
  tx: Transaction,
  party: Participant,
  event: Event,
  now: Date,
) {
  const [purchase] =
    event.type === "purchase"
      ? await tx
          .select()
          .from(schema.purchase)
          .where(
            and(
              eq(schema.purchase.projectId, event.projectId),
              eq(schema.purchase.eventId, event.id),
            ),
          )
      : [];
  if (event.type === "purchase" && !purchase)
    throw new Error("Purchase Event has no Purchase.");
  const result: AttributionResult =
    event.occurredAt > now
      ? { state: "pending", reason: "fact_in_future" }
      : purchase?.subscriptionId
        ? await resolveSubscriptionPurchase(
            tx,
            event.projectId,
            purchase.subscriptionId,
            event.occurredAt,
          )
        : await resolveBinding(tx, {
            party,
            eventId: event.id,
            occurredAt: event.occurredAt,
          });
  if (result.state === "final") {
    const [created] = await tx
      .insert(schema.conversionAttribution)
      .values({
        projectId: event.projectId,
        eventId: event.id,
        participantId: event.participantId,
        outcome: result.referral ? "attributed" : "unattributed",
        referralId: result.referral?.id,
        programId: result.referral?.programId,
        referrerParticipantId: result.referral?.referrerParticipantId,
        enrollmentId: result.referral?.enrollmentId,
        subscriptionId: purchase?.subscriptionId,
        policyVersionId: result.policyVersionId,
        method: result.method,
        reason: result.reason,
        inputs: result.inputs,
      })
      .returning();
    if (!created) throw new Error("Attribution insert returned no row.");
    await recordEventRecorded(tx, event, created, purchase);
    await tx
      .update(schema.acquisition)
      .set({ conversionAttributionId: created.id })
      .where(
        and(
          eq(schema.acquisition.projectId, event.projectId),
          eq(schema.acquisition.eventId, event.id),
          isNull(schema.acquisition.conversionAttributionId),
        ),
      );
    await wakeParticipant(tx, party.projectId, party.id, now);
  }
  await tx
    .update(schema.event)
    .set({
      processingReason:
        result.state === "pending"
          ? result.reason
          : "reward_evaluation_pending",
      attemptCount: event.attemptCount + 1,
      nextAttemptAt: nextAttempt(result, event, now),
    })
    .where(eq(schema.event.id, event.id));
  return result.state === "pending" ? "pending" : "finalized";
}

type Item = {
  row: Fact | Event;
  table: typeof schema.subscriptionFact | typeof schema.event;
};

/**
 * The later items of a stopped pass are not attempted. Each one takes the
 * failed item's retry time when its own is earlier, so the later items do not
 * make the participant due before that retry.
 */
async function holdLaterItems(
  tx: Transaction,
  projectId: string,
  failed: Item,
  later: Item[],
) {
  const [retry] = await tx
    .select({ at: failed.table.nextAttemptAt })
    .from(failed.table)
    .where(
      and(
        eq(failed.table.projectId, projectId),
        eq(failed.table.id, failed.row.id),
      ),
    );
  if (!retry) throw new Error("Failed item has no row.");
  for (const table of [schema.subscriptionFact, schema.event]) {
    const ids = later
      .filter((item) => item.table === table)
      .map(({ row }) => row.id);
    if (ids.length)
      await tx
        .update(table)
        .set({ nextAttemptAt: retry.at })
        .where(
          and(
            eq(table.projectId, projectId),
            inArray(table.id, ids),
            lt(table.nextAttemptAt, retry.at),
          ),
        );
  }
}

/**
 * One pass over a due participant under its party lock: every
 * pending SubscriptionFact and every pending Event without a decision of which
 * it is the participant, in `(receivedAt, occurredAt, id)` order, whatever its
 * `nextAttemptAt`. Each fact is decided as it arrived: with
 * the identifications received by then, and with the referral only when its
 * binding fact arrived at or before it, also for a future fact that waited
 * (`resolveBinding`). Each item runs in its own savepoint. A failed item
 * stops the pass: no later item of the participant is
 * attempted until the failed item succeeds, so a later fact cannot establish
 * the lead before it. A pending item does not stop the pass. Other
 * participants continue.
 */
async function processParticipant(
  tx: Transaction,
  projectId: string,
  participantId: string,
  cutoff: Date,
  counts: BatchCounts,
) {
  const party = await lockParty(tx, projectId, participantId, "no key update");
  const facts = await tx
    .select()
    .from(schema.subscriptionFact)
    .where(
      and(
        pendingFact(projectId),
        eq(schema.subscriptionFact.participantId, participantId),
      ),
    );
  const events = (
    await tx
      .select({ event: schema.event })
      .from(schema.event)
      .leftJoin(schema.conversionAttribution, eventDecision)
      .where(
        and(
          undecidedEvent(projectId),
          eq(schema.event.participantId, participantId),
        ),
      )
  ).map(({ event }) => event);
  const now = await serverNow(tx);
  const items = [
    ...facts.map((row) => ({
      row,
      table: schema.subscriptionFact,
      work: (sp: Transaction) => processFact(sp, party, row, now),
    })),
    ...events.map((row) => ({
      row,
      table: schema.event,
      work: (sp: Transaction) => processEvent(sp, party, row, now),
    })),
  ].sort(
    (a, b) =>
      a.row.receivedAt.getTime() - b.row.receivedAt.getTime() ||
      a.row.occurredAt.getTime() - b.row.occurredAt.getTime() ||
      binaryCompare(a.row.id, b.row.id),
  );
  // Another worker processed this participant after the batch selected it.
  if (!items.some(({ row }) => row.nextAttemptAt <= cutoff)) return;
  // The pass keeps each item's code-owner locks until it commits.
  await lockCandidateCodeOwners(tx, party);
  for (const [index, item] of items.entries()) {
    const { row, table, work } = item;
    if (await runLockedItem(tx, projectId, table, row, counts, work)) continue;
    await holdLaterItems(tx, projectId, item, items.slice(index + 1));
    return;
  }
}

/** Durable discovery has no retained fact locks: the participant is always
 * locked first. Multiple workers may select the same participant; the second
 * safely observes the first one's results.
 */
export const processAttributionBatch = (principal: Principal, input: unknown) =>
  Effect.gen(function* () {
    const batch = yield* operation(
      batchSchema,
      principal,
      input,
      async (tx, body) => {
        const cutoff = body.now ?? (await serverNow(tx));
        // A participant is due when a pending fact, or a pending Event without
        // a decision, of which it is the participant is due.
        const due = tx
          .select({
            participantId: schema.subscriptionFact.participantId,
            nextAttemptAt: schema.subscriptionFact.nextAttemptAt,
          })
          .from(schema.subscriptionFact)
          .where(
            and(
              pendingFact(body.projectId),
              lte(schema.subscriptionFact.nextAttemptAt, cutoff),
            ),
          )
          .unionAll(
            tx
              .select({
                participantId: schema.event.participantId,
                nextAttemptAt: schema.event.nextAttemptAt,
              })
              .from(schema.event)
              .leftJoin(schema.conversionAttribution, eventDecision)
              .where(
                and(
                  undecidedEvent(body.projectId),
                  lte(schema.event.nextAttemptAt, cutoff),
                ),
              ),
          )
          .as("due");
        const participants = await tx
          .select({ id: due.participantId })
          .from(due)
          .groupBy(due.participantId)
          .orderBy(min(due.nextAttemptAt), asc(due.participantId))
          .limit(body.limit);
        return {
          ...body,
          cutoff,
          participantIds: participants.map((p) => p.id),
        };
      },
    );
    const counts = emptyCounts();
    for (const participantId of batch.participantIds)
      addCounts(
        counts,
        yield* transaction(principal, batch.projectId, async (tx) => {
          const own = emptyCounts();
          await processParticipant(
            tx,
            batch.projectId,
            participantId,
            batch.cutoff,
            own,
          );
          return own;
        }),
      );
    return counts;
  });

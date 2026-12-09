import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Cause, Effect, Exit } from "effect";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  onTestFinished,
} from "vitest";
import {
  clockSkew,
  startPostgres,
} from "../../coredb/test/disposable-postgres.js";
import {
  createTenantWorld,
  migratedDatabase,
} from "../../coredb/test/tenant-world.js";
import {
  intakePurchaseAdjustment,
  processAdjustmentBatch,
} from "../src/adjustments.js";
import { processRewardBatch } from "../src/earning.js";
import { intakeEvent } from "../src/events.js";
import { processAttributionBatch } from "../src/processing.js";
import type { BatchCounts } from "../src/queue.js";
import {
  retryAt,
  type Principal,
  type ReferralError,
  type Transaction,
} from "../src/service.js";
import { intakeSubscriptionFact } from "../src/subscriptions.js";
import {
  accepted,
  identifiedClick,
  later,
  processed,
  refundInput,
  seedTenantFacts,
  type TenantProjectFacts,
} from "./tenant-facts.js";
import { lockWaiters } from "./helpers.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let sql: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
let facts: Awaited<ReturnType<typeof seedTenantFacts>>;

beforeAll(async () => {
  cluster = await startPostgres();
  sql = await migratedDatabase(cluster, "queue");
  db = drizzle(sql, { schema });
  facts = await seedTenantFacts(db, await createTenantWorld(sql));
  // The message names the reason being written, so each failed write is
  // distinct.
  await sql`CREATE FUNCTION queue_test_failure() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'Test failure while writing %',
        coalesce(NEW.processing_reason, 'no reason');
    END $$`;
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});

const principal = (p: TenantProjectFacts): Principal => ({
  workspaceId: p.workspaceId,
  kind: "system",
  id: "worker",
});
const batchInput = (p: TenantProjectFacts) => ({
  projectId: p.projectId,
  now: later(),
});

const tables = {
  subscription_fact: schema.subscriptionFact,
  event: schema.event,
  purchase_adjustment: schema.purchaseAdjustment,
};
type Queue = keyof typeof tables;
async function queued(queue: Queue, id: string) {
  const table = tables[queue];
  const [row] = await db
    .select({
      processingState: table.processingState,
      processingReason: table.processingReason,
      attemptCount: table.attemptCount,
      nextAttemptAt: table.nextAttemptAt,
    })
    .from(table)
    .where(eq(table.id, id));
  if (!row) throw new Error(`Missing ${queue} ${id}`);
  return row;
}

/** Every update of the row fails until the test ends. The failure record is
 * allowed unless `recordFails` is set. */
async function failUpdates(queue: Queue, id: string, recordFails = false) {
  const record = recordFails
    ? ""
    : "AND NEW.processing_reason IS DISTINCT FROM 'processing_error'";
  await sql.unsafe(`CREATE TRIGGER queue_test_failure BEFORE UPDATE ON ${queue}
    FOR EACH ROW WHEN (NEW.id = '${id}' ${record})
    EXECUTE FUNCTION queue_test_failure()`);
  onTestFinished(async () => {
    await sql.unsafe(`DROP TRIGGER queue_test_failure ON ${queue}`);
  });
}

/** The world's referee participant. */
const referee = (p: TenantProjectFacts) => ({
  kind: "individual" as const,
  externalId: p.refereeExternalId,
});

/** The referee of a signup that a test adds: one signup per participant. */
const newReferee = (p: TenantProjectFacts, key: string) => ({
  kind: "individual" as const,
  externalId: `${p.refereeExternalId}-${key}`,
});

/** A signup of a new referee whose browser clicked the world's code, so it is
 * attributed and its reward evaluation earns the signup rule. */
async function signup(p: TenantProjectFacts, key: string) {
  const occurredAt = "2024-01-06T12:00:00.000Z";
  const participant = newReferee(p, key);
  await identifiedClick(db, principal(p), p, participant, occurredAt);
  const { eventId } = await accepted(
    db,
    intakeEvent(principal(p), {
      type: "signup",
      projectId: p.projectId,
      sourceEventId: `signup:${key}`,
      participant,
      occurredAt,
    }),
  );
  await processed(db, processAttributionBatch(principal(p), batchInput(p)));
  const [decision] = await db
    .select({ outcome: schema.conversionAttribution.outcome })
    .from(schema.conversionAttribution)
    .where(eq(schema.conversionAttribution.eventId, eventId));
  expect(decision).toEqual({ outcome: "attributed" });
  return eventId;
}
async function purchase(p: TenantProjectFacts, resource: string) {
  const occurredAt = "2024-01-06T12:00:00.000Z";
  await accepted(
    db,
    intakeEvent(principal(p), {
      type: "purchase",
      projectId: p.projectId,
      participant: referee(p),
      purchase: {
        resourceType: "invoice",
        externalResourceId: resource,
        paidAt: occurredAt,
        currency: "USD",
        currencyExponent: 2,
        paidAmountMinor: "10000",
        taxMinor: "0",
        commissionableAmountMinor: "10000",
      },
    }),
  );
}
async function refund(p: TenantProjectFacts, resource: string) {
  const { purchaseAdjustmentId } = await accepted(
    db,
    intakePurchaseAdjustment(
      principal(p),
      refundInput(p, {
        externalOperationId: `refund:${resource}`,
        externalResourceId: resource,
        occurredAt: "2024-01-07T12:00:00.000Z",
        reason: "Queue test refund",
      }),
    ),
  );
  return purchaseAdjustmentId;
}

// One queue per batch that the attribution test's thrown conversion Event does
// not cover. The failing item is first in its batch, so the healthy item runs
// after the failure. A failure stops the attribution pass of its participant,
// so the healthy attribution item has another participant.
const isolationCases: {
  queue: Queue;
  project: "p1" | "p2" | "p3";
  batch: (
    principal: Principal,
    input: unknown,
  ) => Effect.Effect<BatchCounts, ReferralError, Database>;
  items: (p: TenantProjectFacts) => Promise<{
    failing: string;
    healthy: string;
  }>;
}[] = [
  {
    queue: "subscription_fact",
    project: "p1",
    batch: processAttributionBatch,
    items: async (p) => {
      // Before the Project's first policy, it finalizes without evidence.
      const sibling = await accepted(
        db,
        intakeSubscriptionFact(principal(p), {
          projectId: p.projectId,
          kind: "subscription.started",
          commencementPhase: "active",
          externalSubscriptionId: "queue-sibling",
          participant: {
            kind: "group",
            externalId: `${p.refereeExternalId}-sibling`,
          },
          occurredAt: "2023-12-31T12:00:00.000Z",
        }),
      );
      return {
        failing: p.subscriptionFactId,
        healthy: sibling.subscriptionFactId,
      };
    },
  },
  {
    queue: "event",
    project: "p2",
    batch: processRewardBatch,
    items: async (p) => ({
      failing: await signup(p, "queue-failing"),
      healthy: await signup(p, "queue-healthy"),
    }),
  },
  {
    queue: "purchase_adjustment",
    project: "p3",
    batch: processAdjustmentBatch,
    // The seeded refund waits for its Purchase; this one targets a known
    // Purchase.
    items: async (p) => {
      await purchase(p, "queue-refunded");
      return {
        failing: p.refundAdjustmentId,
        healthy: await refund(p, "queue-refunded"),
      };
    },
  },
];

describe("durable queue failure isolation", () => {
  it.each(isolationCases)(
    "records a failed $queue item for retry and processes the next item",
    async ({ queue, project, batch, items }) => {
      const p = facts[project];
      const { failing, healthy } = await items(p);
      const selected = await queued(queue, failing);
      expect(selected.processingState).toBe("pending");
      expect(selected.nextAttemptAt.getTime()).toBeLessThan(
        (await queued(queue, healthy)).nextAttemptAt.getTime(),
      );
      await failUpdates(queue, failing);

      const before = Date.now();
      expect(await accepted(db, batch(principal(p), batchInput(p)))).toEqual({
        finalized: 1,
        pending: 0,
        failures: [
          {
            id: failing,
            cause: expect.stringContaining(
              "Test failure while writing",
            ) as unknown,
          },
        ],
      });
      expect(await queued(queue, healthy)).toMatchObject({
        processingState: "complete",
      });
      const failed = await queued(queue, failing);
      expect(failed).toMatchObject({
        processingState: "pending",
        processingReason: "processing_error",
        attemptCount: selected.attemptCount + 1,
      });
      expect(failed.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(
        retryAt(new Date(before), selected.attemptCount).getTime() - clockSkew,
      );
      expect(failed.nextAttemptAt.getTime()).toBeLessThanOrEqual(
        retryAt(new Date(), selected.attemptCount).getTime() + clockSkew,
      );
    },
  );

  // After the batch selected the item, another processor holds the item's
  // first lock, writes the item, and commits. The batch waits for that lock
  // before it reads the item.
  const concurrencyCases: {
    queue: "event" | "purchase_adjustment";
    batch: (typeof isolationCases)[number]["batch"];
    item: (p: TenantProjectFacts, key: string) => Promise<string>;
    lock: (
      tx: Transaction,
      p: TenantProjectFacts,
      key: string,
    ) => Promise<unknown>;
  }[] = [
    {
      queue: "event",
      batch: processRewardBatch,
      item: (p, key) => signup(p, key),
      // The party lock of intake conflicts with the party read lock of earning.
      lock: (tx, p, key) =>
        tx
          .select()
          .from(schema.participant)
          .where(
            and(
              eq(schema.participant.projectId, p.projectId),
              eq(schema.participant.externalId, newReferee(p, key).externalId),
            ),
          )
          .for("no key update"),
    },
    {
      queue: "purchase_adjustment",
      batch: processAdjustmentBatch,
      item: async (p, key) => {
        await purchase(p, key);
        return refund(p, key);
      },
      lock: (tx, p, key) =>
        tx
          .select()
          .from(schema.purchase)
          .where(
            and(
              eq(schema.purchase.projectId, p.projectId),
              eq(schema.purchase.externalResourceId, key),
            ),
          )
          .for("update"),
    },
  ];
  async function afterConcurrentWrite(
    { queue, batch, lock }: (typeof concurrencyCases)[number],
    p: TenantProjectFacts,
    key: string,
    id: string,
    write: {
      processingReason: "processing_error";
      attemptCount: number;
      nextAttemptAt?: Date;
    },
  ) {
    const locked = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const other = db.transaction(async (tx) => {
      await lock(tx, p, key);
      locked.resolve();
      await release.promise;
      const table = tables[queue];
      await tx.update(table).set(write).where(eq(table.id, id));
    });
    await locked.promise;
    const counts = accepted(db, batch(principal(p), batchInput(p)));
    try {
      await expect.poll(() => lockWaiters(db), { timeout: 10_000 }).toBe(1);
    } finally {
      release.resolve();
      await other;
    }
    return counts;
  }

  it.each(concurrencyCases)(
    "records a failure on the $queue item as its processor read it under its lock",
    async (c) => {
      const p = facts.p1;
      const key = `queue-concurrent-${c.queue}`;
      const id = await c.item(p, key);
      const selected = await queued(c.queue, id);
      await failUpdates(c.queue, id);
      // The other processor records a failed attempt of its own.
      const counts = await afterConcurrentWrite(c, p, key, id, {
        processingReason: "processing_error",
        attemptCount: selected.attemptCount + 1,
      });
      expect(counts.failures).toEqual([
        {
          id,
          cause: expect.stringContaining(
            "Test failure while writing",
          ) as unknown,
        },
      ]);
      // The failure record counts both attempts.
      expect(await queued(c.queue, id)).toMatchObject({
        processingState: "pending",
        processingReason: "processing_error",
        attemptCount: selected.attemptCount + 2,
      });
    },
  );

  it.each(concurrencyCases)(
    "skips the $queue item when another processor moved its next attempt past the cutoff",
    async (c) => {
      const p = facts.p1;
      const key = `queue-skipped-${c.queue}`;
      const id = await c.item(p, key);
      const selected = await queued(c.queue, id);
      const write = {
        processingReason: "processing_error" as const,
        attemptCount: selected.attemptCount + 1,
        nextAttemptAt: new Date(later().getTime() + 86_400_000),
      };
      const counts = await afterConcurrentWrite(c, p, key, id, write);
      expect(counts.failures).toEqual([]);
      expect(await queued(c.queue, id)).toEqual({
        processingState: "pending",
        ...write,
      });
    },
  );

  // Each batch records the failure in the item's transaction after a savepoint
  // rollback.
  it.each<{
    queue: Queue;
    project: "p1" | "p2" | "p3";
    batch: (typeof isolationCases)[number]["batch"];
    item: (p: TenantProjectFacts) => Promise<string>;
    write: string;
  }>([
    {
      queue: "purchase_adjustment",
      project: "p2",
      batch: processAdjustmentBatch,
      item: (p) => refund(p, "queue-unrecorded"),
      write: "purchase_not_found",
    },
    {
      queue: "subscription_fact",
      project: "p3",
      batch: processAttributionBatch,
      // The seeded commencement is still pending; completion writes no reason.
      item: (p) => Promise.resolve(p.subscriptionFactId),
      write: "no reason",
    },
    {
      queue: "event",
      project: "p1",
      batch: processRewardBatch,
      // Completion of the evaluation writes no reason.
      item: (p) => signup(p, "queue-unrecorded"),
      write: "no reason",
    },
  ])(
    "fails the $queue batch with both causes when the failure record fails too",
    async ({ queue, project, batch, item, write }) => {
      const p = facts[project];
      const id = await item(p);
      const selected = await queued(queue, id);
      await failUpdates(queue, id, true);

      const exit = await accepted(
        db,
        Effect.exit(batch(principal(p), batchInput(p))),
      );
      if (!Exit.isFailure(exit)) throw new Error("The batch did not fail.");
      const causes = Cause.pretty(exit.cause);
      // The item's own write, then the failure record.
      expect(causes).toContain(`Test failure while writing ${write}`);
      expect(causes).toContain("Test failure while writing processing_error");
      expect(await queued(queue, id)).toEqual(selected);
    },
  );
});

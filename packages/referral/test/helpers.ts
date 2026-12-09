import { schema, type DBType } from "@refref/coredb";
import { eq, sql } from "drizzle-orm";
import { expect } from "vitest";
import type { Transaction } from "../src/service.js";

/**
 * Runs `work` in a transaction of `db` that stays open until `release`.
 * `pid` is its backend, after `work` took its locks.
 */
export function hold(db: DBType, work: (tx: Transaction) => Promise<unknown>) {
  const locked = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const holder = db.transaction(async (tx) => {
    await work(tx);
    const [backend] = await tx.execute<{ pid: number }>(
      sql`SELECT pg_backend_pid() AS pid`,
    );
    if (!backend) throw new Error("Missing lock holder PID");
    locked.resolve(backend.pid);
    await release.promise;
  });
  return {
    pid: locked.promise,
    release: async () => {
      release.resolve();
      await holder;
    },
  };
}

/**
 * Waits until each transaction that started before the call has ended. The
 * webhook feed passes only the events below the snapshot xmin, which all
 * databases of the test server share, so a transaction of another test file
 * can hide a committed event for a moment.
 */
export async function settled(db: DBType) {
  const [start] = await db.execute<{ xmax: string }>(
    sql`SELECT pg_snapshot_xmax(pg_current_snapshot())::text AS xmax`,
  );
  if (!start) throw new Error("Missing snapshot");
  await expect
    .poll(
      async () => {
        const [row] = await db.execute<{ passed: boolean }>(
          sql`SELECT pg_snapshot_xmin(pg_current_snapshot()) >= ${start.xmax}::xid8 AS passed`,
        );
        return row?.passed;
      },
      {
        timeout: 10_000,
        message:
          "An older transaction on the server of TEST_DATABASE_URL did not end in 10 s (see pg_stat_activity).",
      },
    )
    .toBe(true);
}

/** The backends that wait for a lock that `pid` holds. */
export async function waitingFor(db: DBType, pid: number) {
  const rows = await db.execute<{ pid: number }>(
    sql`SELECT pid FROM pg_stat_activity WHERE ${pid} = ANY(pg_blocking_pids(pid))`,
  );
  return rows.map((row) => row.pid);
}

/** The number of backends of this database that wait for any lock. */
export async function lockWaiters(db: DBType) {
  const [row] = await db.execute<{ count: number }>(sql`
    SELECT count(*)::integer AS count FROM pg_stat_activity
    WHERE datname = current_database()
      AND cardinality(pg_blocking_pids(pid)) > 0`);
  return row?.count;
}

/**
 * The columns that no service writes of each participant of
 * the Project. Compare them with `noUnwrittenColumns`.
 */
export const unwrittenColumns = (db: DBType, projectId: string) =>
  db
    .select({
      externalId: schema.participant.externalId,
      name: schema.participant.name,
      email: schema.participant.email,
    })
    .from(schema.participant)
    .where(eq(schema.participant.projectId, projectId));

/** A row that a service creates has an external ID and no other key or label. */
export const noUnwrittenColumns = {
  externalId: expect.any(String) as unknown,
  name: null,
  email: null,
};

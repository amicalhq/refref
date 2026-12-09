import { lt, sql } from "drizzle-orm";
import type { DBType } from "./index.js";
import { requestLimit } from "./schema.js";

/** A database or a transaction of one. */
type Executor = Pick<DBType, "execute" | "delete">;

/** The count of a key in its window, and the milliseconds until it resets. */
export interface RequestLimitCount {
  current: number;
  ttl: number;
}

/**
 * Counts one request of `key` in a fixed window of `windowMs`, in one
 * statement, so concurrent requests on every instance share the count. The
 * first request of a key, or the first after its window ended, starts a new
 * window with the count 1. The caller compares `current` with its limit.
 */
export async function consumeRequestLimit(
  db: Executor,
  key: string,
  windowMs: number,
): Promise<RequestLimitCount> {
  const rows = await db.execute<{ current: number; ttl: number }>(sql`
    insert into ${requestLimit} (key, count, reset_at)
    values (${key}, 1, now() + ${windowMs} * interval '1 millisecond')
    on conflict (key) do update set
      count = case when ${requestLimit.resetAt} <= now() then 1
        else ${requestLimit.count} + 1 end,
      reset_at = case when ${requestLimit.resetAt} <= now() then excluded.reset_at
        else ${requestLimit.resetAt} end
    returning count as current,
      ceil(extract(epoch from reset_at - now()) * 1000)::int as ttl`);
  const [row] = rows;
  if (!row) throw new Error("The request limit upsert returned no row.");
  return { current: row.current, ttl: Math.max(0, row.ttl) };
}

/** Deletes the rows whose window ended. */
export async function pruneRequestLimits(db: Executor) {
  await db.delete(requestLimit).where(lt(requestLimit.resetAt, sql`now()`));
}

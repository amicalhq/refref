import type { DBType } from "@refref/coredb";

type Transaction = Parameters<Parameters<DBType["transaction"]>[0]>[0];

/**
 * An error, or one of its causes, has one of the PostgreSQL `codes`, and
 * names the constraint `constraint` when it is given.
 */
export function hasPostgresCode(
  error: unknown,
  codes: readonly string[],
  constraint?: string,
) {
  let cause = error;
  while (cause instanceof Error) {
    if (
      "code" in cause &&
      codes.includes(String(cause.code)) &&
      (constraint === undefined ||
        ("constraint_name" in cause && cause.constraint_name === constraint))
    )
      return true;
    cause = cause.cause;
  }
  return false;
}

/** PostgreSQL ended the transaction to break a deadlock or a serialization conflict. */
export const isRetryable = (error: unknown) =>
  hasPostgresCode(error, ["40P01", "40001"]);

/** How often a transaction runs again after a deadlock or a serialization conflict. */
const transactionRetries = 3;

/**
 * Runs `work` in one transaction. PostgreSQL rolls back the whole transaction
 * of a deadlock victim, so `work` runs again from the start, up to three more
 * times, after a short random wait.
 */
export async function runTransaction<A>(
  db: DBType,
  work: (tx: Transaction) => Promise<A>,
  options?: Parameters<DBType["transaction"]>[1],
) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await db.transaction(work, options);
    } catch (error) {
      if (attempt >= transactionRetries || !isRetryable(error)) throw error;
      await new Promise((resolve) =>
        setTimeout(resolve, 10 + Math.random() * 40 * 2 ** attempt),
      );
    }
  }
}

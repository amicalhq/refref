import { createDb } from "@refref/coredb";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { hasPostgresCode, runTransaction } from "./transaction-retry.js";

// postgres-js connects lazily. Every transaction is replaced by a typed spy,
// so this suite needs no database, credentials or shared service.
const db = createDb(
  "postgres://unused:unused@127.0.0.1:1/transaction_retry_unit",
);
const options = { isolationLevel: "repeatable read" as const };
const failure = (code: string) =>
  new Error("Transaction failed", {
    cause: Object.assign(new Error("Database rejected the transaction"), {
      code,
    }),
  });
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
afterAll(async () => {
  await db.$client.end({ timeout: 0 });
});

describe("transaction retry configuration", () => {
  it("retains the same repeatable-read options and callback after a serialization retry", async () => {
    const transaction = vi
      .spyOn(db, "transaction")
      .mockRejectedValueOnce(failure("40001"))
      .mockResolvedValueOnce("prepared export");
    const work = vi.fn(async () => "prepared export");
    const result = runTransaction(db, work, options);
    await vi.runAllTimersAsync();
    await expect(result).resolves.toBe("prepared export");
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(transaction).toHaveBeenNthCalledWith(1, work, options);
    expect(transaction).toHaveBeenNthCalledWith(2, work, options);
    expect(transaction.mock.calls[0]?.[1]).toBe(options);
    expect(transaction.mock.calls[1]?.[1]).toBe(options);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["40001", "40P01"])(
    "stops after three retries for %s and returns the final error",
    async (code) => {
      const error = failure(code);
      const transaction = vi.spyOn(db, "transaction").mockRejectedValue(error);
      const work = vi.fn(async () => "unreachable");
      const assertion = expect(runTransaction(db, work, options)).rejects.toBe(
        error,
      );
      await vi.runAllTimersAsync();
      await assertion;
      expect(transaction).toHaveBeenCalledTimes(4);
      for (const call of transaction.mock.calls) {
        expect(call[0]).toBe(work);
        expect(call[1]).toBe(options);
      }
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("does not retry or schedule a timer for a non-retryable error", async () => {
    const error = failure("23505");
    const transaction = vi.spyOn(db, "transaction").mockRejectedValue(error);
    const work = vi.fn(async () => "unreachable");
    await expect(runTransaction(db, work, options)).rejects.toBe(error);
    expect(transaction).toHaveBeenCalledOnce();
    expect(transaction).toHaveBeenCalledWith(work, options);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("PostgreSQL error codes", () => {
  it("matches the constraint name of the cause that has the code", () => {
    const error = new Error("Query failed", {
      cause: Object.assign(new Error("Duplicate key"), {
        code: "23505",
        constraint_name: "referral_link_slug_unique",
      }),
    });
    const constraint = "referral_link_slug_unique";
    expect(hasPostgresCode(error, ["23505"])).toBe(true);
    expect(hasPostgresCode(error, ["23505"], constraint)).toBe(true);
    expect(hasPostgresCode(error, ["23505"], "other_unique")).toBe(false);
    expect(hasPostgresCode(error, ["23503"], constraint)).toBe(false);
  });
});

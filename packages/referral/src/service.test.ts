import type { DBType } from "@refref/coredb";
import { describe, expect, it } from "vitest";
import { principalRef, retryAt } from "./service.js";
import { runTransaction } from "./transaction-retry.js";

describe("retryAt", () => {
  it("doubles the wait from 1 second up to a cap of one hour", () => {
    const now = new Date("2026-01-01T00:00:00.000Z");
    const wait = (attemptCount: number) =>
      (retryAt(now, attemptCount).getTime() - now.getTime()) / 1000;
    expect([0, 1, 2, 9, 10, 11].map(wait)).toEqual([1, 2, 4, 512, 1024, 2048]);
    expect([12, 13, 1000].map(wait)).toEqual([3600, 3600, 3600]);
  });
});

describe("principalRef", () => {
  it("stores each principal kind as <kind>:<id>", () => {
    const workspaceId = "workspace";
    expect(principalRef({ workspaceId, kind: "user", id: "u" })).toBe("user:u");
    expect(
      principalRef({
        workspaceId,
        kind: "api_key",
        id: "k",
        environment: "live",
      }),
    ).toBe("api_key:k");
    expect(principalRef({ workspaceId, kind: "system", id: "worker" })).toBe(
      "system:worker",
    );
    expect(principalRef({ workspaceId, kind: "system", id: "redirect" })).toBe(
      "system:redirect",
    );
    expect(principalRef({ workspaceId, kind: "system", id: "widget" })).toBe(
      "system:widget",
    );
  });
});

describe("runTransaction", () => {
  const failure = (code: string) =>
    Object.assign(new Error("Failed query"), {
      cause: Object.assign(new Error(code), { code }),
    });
  const db = (failures: Error[]) => {
    let calls = 0;
    return {
      calls: () => calls,
      db: {
        transaction: (work: (tx: unknown) => Promise<string>) => {
          calls += 1;
          const next = failures.shift();
          return next ? Promise.reject(next) : work({});
        },
      } as unknown as DBType,
    };
  };

  it("runs a deadlock victim or a serialization failure again", async () => {
    const run = db([failure("40P01"), failure("40001")]);
    await expect(
      runTransaction(run.db, () => Promise.resolve("done")),
    ).resolves.toBe("done");
    expect(run.calls()).toBe(3);
  });

  it("gives up after three more attempts and never retries other errors", async () => {
    const deadlocks = db([1, 2, 3, 4].map(() => failure("40P01")));
    await expect(
      runTransaction(deadlocks.db, () => Promise.resolve("done")),
    ).rejects.toThrow("Failed query");
    expect(deadlocks.calls()).toBe(4);
    const constraint = db([failure("23505")]);
    await expect(
      runTransaction(constraint.db, () => Promise.resolve("done")),
    ).rejects.toThrow("Failed query");
    expect(constraint.calls()).toBe(1);
  });
});

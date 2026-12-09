import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Effect } from "effect";
import type { DBType } from "@refref/coredb";
import {
  drainReferralWork,
  startReferralWorker,
} from "../src/referral-worker.js";
const { attribution, reward, adjustment, webhooks } = vi.hoisted(() => ({
  attribution: vi.fn(),
  reward: vi.fn(),
  adjustment: vi.fn(),
  webhooks: vi.fn(),
}));
vi.mock("@refref/referral", () => ({
  processAttributionBatch: attribution,
  processRewardBatch: reward,
  processAdjustmentBatch: adjustment,
  processWebhookBatch: webhooks,
}));
const db = {
  query: { project: { findMany: vi.fn() } },
  transaction: (work: (tx: object) => Promise<unknown>) => work({}),
} as unknown as DBType;
const transport = { allowPrivateTargets: false };
const counts = (finalized = 0) => ({
  finalized,
  pending: 0,
  failures: [],
});
const failedItem = () => ({
  ...counts(1),
  failures: [{ id: "event-broken", cause: "Error: boom" }],
});
beforeEach(() => {
  vi.mocked(db.query.project).findMany.mockResolvedValue([
    { id: "project-a", workspaceId: "workspace-a" },
  ] as Awaited<ReturnType<typeof db.query.project.findMany>>);
  reward.mockReturnValue(Effect.succeed(counts()));
  adjustment.mockReturnValue(Effect.succeed(counts()));
  webhooks.mockResolvedValue({ attempted: 0, succeeded: 0, failures: [] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});
describe("durable referral worker lifecycle", () => {
  it("drains attribution, reward, and adjustments under the Project principal", async () => {
    const order: string[] = [];
    for (const [name, mock] of [
      ["attribution", attribution],
      ["reward", reward],
      ["adjustment", adjustment],
    ] as const)
      mock.mockImplementation(() =>
        Effect.sync(() => {
          order.push(name);
          return counts(1);
        }),
      );
    await drainReferralWork(db, undefined, transport);
    expect(order).toEqual(["attribution", "reward", "adjustment"]);
    for (const mock of [attribution, reward, adjustment])
      expect(mock).toHaveBeenCalledWith(
        { workspaceId: "workspace-a", kind: "system", id: "worker" },
        { projectId: "project-a", limit: 100 },
      );
  });
  // After the Project batches, one pass sends the due webhook deliveries of
  // every Project; a failed pass is logged.
  it("sends webhooks after the Project batches and logs a failed pass", async () => {
    attribution.mockReturnValue(Effect.succeed(counts()));
    await drainReferralWork(db, undefined, transport);
    expect(webhooks).toHaveBeenCalledExactlyOnceWith(db, transport);
    const logger = { error: vi.fn() };
    webhooks.mockRejectedValueOnce(new Error("down"));
    await drainReferralWork(db, logger, transport);
    expect(logger.error).toHaveBeenCalledWith(
      { error: new Error("down") },
      "Webhook delivery pass failed",
    );
    // A settle that failed is logged; the pass goes on.
    webhooks.mockResolvedValueOnce({
      attempted: 1,
      succeeded: 0,
      failures: [{ deliveryId: "whd_a", cause: "Error: lock" }],
    });
    await drainReferralWork(db, logger, transport);
    expect(logger.error).toHaveBeenCalledWith(
      { deliveryId: "whd_a", cause: "Error: lock" },
      "Webhook delivery settle failed",
    );
  });
  it("waits for running work, does not overlap, and stops scheduling on close", async () => {
    vi.useFakeTimers();
    let resolve!: () => void;
    attribution.mockReturnValue(
      Effect.promise(
        () =>
          new Promise<ReturnType<typeof counts>>((done) => {
            resolve = () => done(counts());
          }),
      ),
    );
    const stop = startReferralWorker(db, { error: vi.fn() }, transport, 10);
    await vi.advanceTimersByTimeAsync(100);
    expect(attribution).toHaveBeenCalledTimes(1);
    let closed = false;
    const closing = stop().then(() => {
      closed = true;
    });
    await Promise.resolve();
    expect(closed).toBe(false);
    resolve();
    await closing;
    await vi.advanceTimersByTimeAsync(100);
    expect(attribution).toHaveBeenCalledTimes(1);
  });
  it("logs defects and resumes discovery on the next poll", async () => {
    vi.useFakeTimers();
    attribution
      .mockReturnValueOnce(Effect.die(new Error("database unavailable")))
      .mockReturnValue(Effect.succeed(counts()));
    const logger = { error: vi.fn() };
    const stop = startReferralWorker(db, logger, transport, 10);
    await vi.advanceTimersByTimeAsync(15);
    await stop();
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(attribution).toHaveBeenCalledTimes(2);
    expect(reward).toHaveBeenCalledTimes(2);
  });
  it("logs each failed item and keeps draining the other batches", async () => {
    attribution.mockReturnValue(Effect.succeed(failedItem()));
    const logger = { error: vi.fn() };
    await drainReferralWork(db, logger, transport);
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      { projectId: "project-a", itemId: "event-broken", cause: "Error: boom" },
      "Referral queue item failed",
    );
    expect(reward).toHaveBeenCalledTimes(1);
    expect(adjustment).toHaveBeenCalledTimes(1);
  });
  it("throws a failed item without a logger and stops draining", async () => {
    attribution.mockReturnValue(Effect.succeed(failedItem()));
    await expect(drainReferralWork(db, undefined, transport)).rejects.toThrow(
      "Referral queue item event-broken failed:\nError: boom",
    );
    expect(reward).not.toHaveBeenCalled();
    expect(adjustment).not.toHaveBeenCalled();
  });
});

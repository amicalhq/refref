import { afterEach, expect, it, vi } from "vitest";
import { captureSettled } from "./refref-browser";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("waits for the landing script's capture", async () => {
  let release!: () => void;
  vi.stubGlobal("window", {
    RefRefAttribution: {
      capture: () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    },
  });
  let settled = false;
  const pending = captureSettled().then(() => {
    settled = true;
  });
  await Promise.resolve();
  expect(settled).toBe(false);
  release();
  await pending;
  expect(settled).toBe(true);
});

it("stops waiting after the time limit, and does not wait for a script that has not loaded", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", {
    RefRefAttribution: { capture: () => new Promise<void>(() => {}) },
  });
  const pending = captureSettled(3_000);
  await vi.advanceTimersByTimeAsync(3_000);
  await expect(pending).resolves.toBeUndefined();
  vi.stubGlobal("window", {});
  await expect(captureSettled()).resolves.toBeUndefined();
});

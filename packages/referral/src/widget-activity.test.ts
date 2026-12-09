import { describe, expect, it } from "vitest";
import { shortName, widgetRewardStatus } from "./widget-activity.js";

/** A cash Reward of $50 that waits for the operator. */
const cash = {
  amountMinor: 5000n,
  netAmountMinor: 5000n,
  fulfillmentStatus: "pending" as const,
  void: null,
};
type Row = Parameters<typeof widgetRewardStatus>[0];
const status = (row: Partial<Row>) => widgetRewardStatus({ ...cash, ...row });

describe("widgetRewardStatus", () => {
  it("cancels a voided Reward, whatever its fulfillment", () => {
    expect(
      status({ void: { id: "void-a" }, fulfillmentStatus: "fulfilled" }),
    ).toBe("cancelled");
  });

  it("cancels a money Reward that refunds took back to zero", () => {
    expect(status({ netAmountMinor: 0n })).toBe("cancelled");
  });

  it("keeps a Reward pending until it is delivered", () => {
    const other = (fulfillmentStatus: Row["fulfillmentStatus"]) =>
      status({ amountMinor: null, netAmountMinor: null, fulfillmentStatus });
    expect(other("pending")).toBe("pending");
    expect(other("fulfilled")).toBe("completed");
    expect(other("revoked")).toBe("cancelled");
    expect(status({})).toBe("pending");
  });
});

describe("shortName", () => {
  it("keeps the first name and the initial of the last name", () => {
    expect(shortName("Maya Rao")).toBe("Maya R.");
    expect(shortName("  ana  maría   lópez ")).toBe("ana L.");
    expect(shortName("Cher")).toBe("Cher");
  });

  it("gives null for no name", () => {
    expect(shortName(null)).toBeNull();
    expect(shortName("   ")).toBeNull();
  });
});

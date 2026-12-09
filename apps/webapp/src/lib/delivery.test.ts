import { describe, expect, it } from "vitest";
import { methodOption } from "./delivery";
import {
  deliveryBadge,
  deliveryNote,
  deliveryStatusLabels,
  methodShortLabels,
} from "./delivery-status";
import { rewardOf } from "./row-fixtures.test-utils";

describe("delivery methods", () => {
  it("names each method for the delivery settings of a Program", () => {
    expect(methodOption("operator", "credit").label).toBe(
      "Through your product (webhook)",
    );
    // Cash by hand is a payment; any other kind by hand is a grant.
    expect(methodOption("manual", "cash").label).toBe(
      "Paid by you, recorded by hand",
    );
    expect(methodOption("manual", "custom").label).toBe("Record by hand");
  });

  it("names each method in short for the Rewards list", () => {
    expect(methodShortLabels).toEqual({
      operator: "Through your product",
      manual: "By hand",
    });
  });
});

describe("delivery status", () => {
  const delivered = (
    benefitKind: "cash" | "credit",
    method: "operator" | "manual",
    status: keyof typeof deliveryStatusLabels,
    reason: "awaiting_operator" | "purchase_refunded" | null = null,
  ) =>
    rewardOf("rwd_1", {
      benefitKind,
      fulfillmentStatus: status,
      delivery: { method, status, reason },
    });

  it("shows cash by hand in the words of a payment", () => {
    expect(deliveryBadge(delivered("cash", "manual", "pending"))).toEqual({
      kind: "manualPayment",
      value: "pending",
    });
    expect(deliveryBadge(delivered("cash", "manual", "fulfilled"))).toEqual({
      kind: "manualPayment",
      value: "fulfilled",
    });
  });

  it("shows a grant by hand in the words of a grant", () => {
    expect(
      deliveryBadge(delivered("credit", "manual", "revocation_pending")),
    ).toEqual({ kind: "manualGrant", value: "revocation_pending" });
  });

  it("shows a product grant, and a status that a method by hand never reaches, in the words of the product grant", () => {
    expect(deliveryBadge(delivered("credit", "operator", "pending"))).toEqual({
      kind: "fulfillment",
      value: "pending",
    });
    expect(deliveryBadge(delivered("cash", "manual", "revoked"))).toEqual({
      kind: "fulfillment",
      value: "revoked",
    });
  });

  it("reads a Reward without a delivery record by its fulfillment status", () => {
    expect(
      deliveryBadge(
        rewardOf("rwd_1", { fulfillmentStatus: "pending", delivery: null }),
      ),
    ).toEqual({ kind: "fulfillment", value: "pending" });
  });

  it("says why a delivery waits, in the words of its method", () => {
    expect(
      deliveryNote(
        delivered("credit", "operator", "pending", "awaiting_operator"),
      ),
    ).toBe("It waits for your product to confirm the grant.");
    expect(
      deliveryNote(delivered("cash", "manual", "pending", "awaiting_operator")),
    ).toBe("It waits for you to record it.");
    expect(
      deliveryNote(
        delivered(
          "credit",
          "manual",
          "revocation_pending",
          "purchase_refunded",
        ),
      ),
    ).toBe(
      "The qualifying purchase was fully refunded. Take the reward back, then record it.",
    );
    expect(
      deliveryNote(delivered("cash", "manual", "fulfilled")),
    ).toBeUndefined();
  });

  it("names every status for the Delivery filter", () => {
    expect(Object.values(deliveryStatusLabels)).toEqual([
      "Waiting",
      "Done",
      "Cancelled",
      "To take back",
      "Taken back",
    ]);
  });
});

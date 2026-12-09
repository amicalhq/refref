import { benefitKinds, fulfillmentMethodsByKind } from "@refref/types";
import { describe, expect, it } from "vitest";
import { deliveryMethodFor } from "./fulfillment.js";

describe("the delivery router", () => {
  it("uses the default of each kind without Program settings", () => {
    expect(
      Object.fromEntries(
        benefitKinds.map((kind) => [kind, deliveryMethodFor(kind, undefined)]),
      ),
    ).toEqual({
      cash: "manual",
      credit: "operator",
      discount: "operator",
      custom: "operator",
    });
  });

  it("uses the Program's setting for the kind of the Reward", () => {
    const settings = {
      cashMethod: "manual",
      creditMethod: "manual",
      discountMethod: "operator",
      customMethod: "manual",
    } as const;
    expect(
      Object.fromEntries(
        benefitKinds.map((kind) => [kind, deliveryMethodFor(kind, settings)]),
      ),
    ).toEqual({
      cash: "manual",
      credit: "manual",
      discount: "operator",
      custom: "manual",
    });
    // Each method that the router gives is one that its kind admits.
    for (const kind of benefitKinds)
      expect(fulfillmentMethodsByKind[kind]).toContain(
        deliveryMethodFor(kind, settings),
      );
  });
});

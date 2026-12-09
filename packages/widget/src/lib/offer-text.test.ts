import { describe, expect, it } from "vitest";
import type { ProgramOffer } from "@refref/api-contracts/v1";
import {
  offerHeadline,
  offerSteps,
  offerTriggerText,
} from "@refref/ui/lib/offer";

// The offer text helpers live in @refref/ui, which has no test runner; the
// Widget is their main user.

const cash: ProgramOffer = {
  eventType: "purchase",
  purpose: "primary",
  benefitKind: "cash",
  calculation: "fixed",
  fixedAmountMinor: "5000",
  rateBps: null,
  currency: "USD",
  currencyExponent: 2,
  durationMode: "once",
  durationMonths: null,
  quantity: null,
  unit: null,
  maxRewardsPerBeneficiary: null,
};
const discount: ProgramOffer = {
  ...cash,
  benefitKind: "discount",
  calculation: "percentage_discount",
  fixedAmountMinor: null,
  rateBps: 2000,
  currency: null,
  currencyExponent: null,
};
const month: ProgramOffer = {
  ...cash,
  benefitKind: "custom",
  calculation: "fixed_quantity",
  fixedAmountMinor: null,
  currency: null,
  currencyExponent: null,
  quantity: 1,
  unit: { name: "free month", namePlural: "free months" },
};

describe("offerHeadline", () => {
  it("gives and gets when both sides have a primary rule", () => {
    expect(offerHeadline({ referrer: [cash], referee: [cash] })).toBe(
      "Give $50, get $50",
    );
    expect(offerHeadline({ referrer: [cash], referee: [discount] })).toBe(
      "Give 20% off, get $50",
    );
    expect(offerHeadline({ referrer: [month], referee: [month] })).toBe(
      "Give 1 free month, get 1 free month",
    );
  });

  it("never says Give without a referee rule", () => {
    expect(
      offerHeadline({
        referrer: [{ ...cash, eventType: "signup" }],
        referee: [],
      }),
    ).toBe("Get $50 for each friend who signs up");
    expect(offerHeadline({ referrer: [], referee: [discount] })).toBe(
      "Give your friends 20% off",
    );
  });

  it("keeps cents that are not zero and reads a percentage as back", () => {
    expect(
      offerHeadline({
        referrer: [{ ...cash, fixedAmountMinor: "1250" }],
        referee: [],
      }),
    ).toBe("Get $12.50 for each friend who makes a purchase");
    expect(
      offerHeadline({
        referrer: [
          {
            ...cash,
            benefitKind: "credit",
            calculation: "percentage",
            fixedAmountMinor: null,
            rateBps: 1000,
          },
        ],
        referee: [discount],
      }),
    ).toBe("Give 20% off, get 10% back");
  });

  it("keeps the whole amount of a currency without decimals", () => {
    // Money is in the locale of the visitor: "¥5,000" in en-US, "JP¥5,000" in en-IN.
    const yen = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: "JPY",
    }).format(5000);
    expect(
      offerTriggerText({
        referrer: [
          {
            ...cash,
            fixedAmountMinor: "5000",
            currency: "JPY",
            currencyExponent: 0,
          },
        ],
        referee: [],
      }),
    ).toBe(`Get ${yen}`);
  });

  it("gives no headline without rules or with several primary rules", () => {
    expect(offerHeadline({ referrer: [], referee: [] })).toBeNull();
    expect(offerHeadline({ referrer: [cash, month], referee: [] })).toBeNull();
    // A bonus rule does not change the headline.
    expect(
      offerHeadline({
        referrer: [cash, { ...month, purpose: "bonus" }],
        referee: [],
      }),
    ).toBe("Get $50 for each friend who makes a purchase");
  });
});

describe("offerTriggerText", () => {
  it("gives the referrer amount, else the referee one", () => {
    expect(offerTriggerText({ referrer: [cash], referee: [discount] })).toBe(
      "Get $50",
    );
    expect(offerTriggerText({ referrer: [], referee: [discount] })).toBe(
      "Give 20% off",
    );
    expect(offerTriggerText({ referrer: [], referee: [] })).toBeNull();
  });
});

describe("offerSteps", () => {
  it("shares, then the friend's reward, then the referrer's rewards", () => {
    expect(
      offerSteps(
        {
          referrer: [
            { ...month, purpose: "bonus", eventType: "custom_trial_started" },
            { ...cash, maxRewardsPerBeneficiary: 10 },
          ],
          referee: [discount],
        },
        true,
      ),
    ).toEqual([
      "Share your link with friends.",
      "Your friend gets 20% off when they make a purchase.",
      "When your friend makes a purchase, you get $50.00 in cash, once per friend, up to 10 times.",
      "When your friend completes trial started, you get 1 free month, once per friend.",
    ]);
  });

  it("says how long the friend's discount lasts", () => {
    const signup = { ...discount, eventType: "signup" };
    expect(
      offerSteps(
        {
          referrer: [],
          referee: [{ ...signup, durationMode: "fixed", durationMonths: 3 }],
        },
        true,
      )[1],
    ).toBe("Your friend gets 20% off for 3 months when they sign up.");
    expect(
      offerSteps(
        { referrer: [], referee: [{ ...signup, durationMode: "lifetime" }] },
        true,
      )[1],
    ).toBe("Your friend gets 20% off on every payment when they sign up.");
  });

  it("shares the code of a Program without a landing page", () => {
    expect(offerSteps({ referrer: [], referee: [] }, false)).toEqual([
      "Share your code with friends.",
    ]);
  });
});

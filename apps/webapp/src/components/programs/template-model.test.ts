import { describe, expect, it } from "vitest";
import { noCustomReward, termsInput, type TermsDraft } from "./program-model";
import { fitDraft } from "./rule-sentence";
import {
  costLine,
  draftSentence,
  exampleLines,
  rewardStrength,
  withCurrency,
  type RuleDraft,
} from "./template-model";

const draft = (patch: Partial<TermsDraft>): TermsDraft => ({
  benefitKind: "credit",
  unit: "USD",
  amount: "20",
  rate: "10",
  ...noCustomReward,
  durationMode: "once",
  months: "12",
  enabled: true,
  ...patch,
});

const rule = (
  beneficiaryRole: "referrer" | "referee" | "subject",
  terms: Partial<TermsDraft>,
): RuleDraft => ({
  key: `${beneficiaryRole}-${JSON.stringify(terms)}`,
  identity: {
    name: beneficiaryRole,
    purpose: "primary",
    eventType: "purchase",
    beneficiaryRole,
  },
  draft: draft(terms),
});

describe("rewardStrength", () => {
  it("rates a reward by its share of the order", () => {
    expect(rewardStrength(draft({ amount: "4" }), 100)?.strength).toBe("low");
    expect(rewardStrength(draft({ amount: "20" }), 100)?.strength).toBe("good");
    expect(rewardStrength(draft({ amount: "30" }), 100)?.strength).toBe(
      "generous",
    );
    expect(
      rewardStrength(draft({ benefitKind: "discount", rate: "15" }), 200)
        ?.share,
    ).toBe(0.15);
  });

  it("does not rate a blank or disabled reward", () => {
    expect(rewardStrength(draft({ amount: "" }), 100)).toBeUndefined();
    expect(
      rewardStrength(draft({ unit: "percent", rate: " " }), 100),
    ).toBeUndefined();
    expect(rewardStrength(draft({ enabled: false }), 100)).toBeUndefined();
  });
});

describe("costLine", () => {
  it("adds up what one referred customer earns everyone", () => {
    expect(
      costLine(
        "referral",
        [
          rule("referrer", { amount: "20" }),
          rule("referee", { benefitKind: "discount", rate: "10" }),
        ],
        "USD",
        100,
      ),
    ).toBe(
      "Each referred customer costs about $30 in rewards, 30% of a $100 first order.",
    );
  });

  it("uses the currency's own decimals, with none for yen", () => {
    expect(
      costLine(
        "referral",
        [rule("referrer", { unit: "JPY", amount: "1500" })],
        "JPY",
        10000,
      ),
    ).toMatch(/1,500 in rewards, 15% of a .10,000 first order\.$/);
  });

  it("says what a member earns on a loyalty order", () => {
    expect(
      costLine(
        "loyalty",
        [rule("subject", { unit: "percent", rate: "5" })],
        "USD",
        100,
      ),
    ).toBe("A $100 order earns a member about $5, 5% of the order.");
  });

  it("adds no fixed amount of another currency to the order's", () => {
    expect(
      costLine(
        "referral",
        [
          rule("referrer", { unit: "EUR", amount: "20" }),
          rule("referee", { benefitKind: "discount", rate: "10" }),
        ],
        "USD",
        100,
      ),
    ).toBeUndefined();
    // A disabled reward in another currency costs nothing.
    expect(
      costLine(
        "referral",
        [
          rule("referrer", { amount: "20" }),
          rule("referee", { unit: "EUR", enabled: false }),
        ],
        "USD",
        100,
      ),
    ).toContain("$20 in rewards");
  });

  it("shows nothing while a reward is blank, and skips disabled rewards", () => {
    expect(
      costLine("referral", [rule("referrer", { amount: "" })], "USD", 100),
    ).toBeUndefined();
    expect(
      costLine(
        "referral",
        [
          rule("referrer", { amount: "20" }),
          rule("referee", { enabled: false }),
        ],
        "USD",
        100,
      ),
    ).toContain("$20 in rewards, 20%");
  });
});

describe("withCurrency", () => {
  it("keeps each fixed amount valid in the decimals of the new currency", () => {
    const rules = [
      rule("referrer", { amount: "20.00" }),
      rule("referee", { unit: "percent", rate: "15" }),
    ];
    const yen = withCurrency(rules, "JPY");
    expect(yen.map((item) => [item.draft.unit, item.draft.amount])).toEqual([
      ["JPY", "20"],
      ["percent", "20"],
    ]);
    expect(withCurrency(yen, "EUR").map((item) => item.draft.amount)[0]).toBe(
      "20.00",
    );
    // A text that is not an amount stays for the operator to fix.
    expect(
      withCurrency([rule("referrer", { amount: "abc" })], "JPY")[0]?.draft
        .amount,
    ).toBe("abc");
  });
});

describe("fitDraft", () => {
  it("gives a percent reward the Program currency when its event is not a purchase", () => {
    expect(
      fitDraft(
        draft({ unit: "percent", amount: "10.00", durationMode: "lifetime" }),
        { eventType: "signup", beneficiaryRole: "referrer" },
        "JPY",
      ),
    ).toMatchObject({ unit: "JPY", amount: "10", durationMode: "once" });
  });

  it("keeps the duration of a discount, which is how long its code lasts", () => {
    expect(
      fitDraft(
        draft({
          benefitKind: "discount",
          durationMode: "fixed",
          months: "3",
        }),
        { eventType: "signup", beneficiaryRole: "referee" },
        "USD",
      ),
    ).toMatchObject({ durationMode: "fixed", months: "3" });
  });
});

describe("custom rewards", () => {
  const storage = {
    key: "storage_mb",
    name: "MB of storage",
    namePlural: "MB of storage",
  };
  const custom = draft({
    benefitKind: "custom",
    quantity: "500",
    customUnit: storage,
    maxRewards: "32",
  });

  it("sends a quantity of the unit's key, with the cap", () => {
    expect(termsInput(custom, "Launch")).toEqual({
      input: expect.objectContaining({
        benefitKind: "custom",
        calculation: "fixed_quantity",
        quantity: 500,
        unitKey: "storage_mb",
        maxRewardsPerBeneficiary: 32,
      }) as unknown,
    });
    expect(termsInput({ ...custom, customUnit: null }, "Launch")).toMatchObject(
      { problem: expect.stringContaining("unit") as unknown },
    );
    expect(termsInput({ ...custom, quantity: "1.5" }, "Launch")).toMatchObject({
      problem: expect.stringContaining("quantity") as unknown,
    });
    expect(
      termsInput({ ...custom, validityDays: "365" }, "Launch"),
    ).toMatchObject({ input: { validityDays: 365 } });
    // A cleared cap or validity stays on, and asks for a number.
    expect(termsInput({ ...custom, maxRewards: "" }, "Launch")).toMatchObject({
      problem: expect.stringContaining("limit") as unknown,
    });
    expect(termsInput({ ...custom, validityDays: "" }, "Launch")).toMatchObject(
      { problem: expect.stringContaining("days") as unknown },
    );
    expect(termsInput({ ...custom, maxRewards: null }, "Launch")).toEqual({
      input: expect.not.objectContaining({
        maxRewardsPerBeneficiary: expect.anything() as unknown,
      }) as unknown,
    });
  });

  it("writes the quantity, the cap, and the most one person can earn", () => {
    const storageRule: RuleDraft = { ...rule("referrer", {}), draft: custom };
    expect(draftSentence("referral", storageRule)).toBe(
      "When a referred customer makes a purchase, the referrer earns 500 MB of storage, once per referred customer, up to 32 times.",
    );
    expect(exampleLines("referral", [storageRule], "USD").lines[0]?.text).toBe(
      "When Ben pays $100, Ana gets 500 MB of storage (up to 32 times: 16,000 MB of storage in all).",
    );
  });

  it("leaves custom rewards out of the money cost and the rating", () => {
    const rules = [
      rule("referrer", { amount: "20" }),
      { ...rule("referee", {}), draft: custom },
    ];
    expect(costLine("referral", rules, "USD", 100)).toBe(
      "Each referred customer costs about $20 in rewards, 20% of a $100 first order.",
    );
    expect(rewardStrength(custom, 100)).toBeUndefined();
  });
});

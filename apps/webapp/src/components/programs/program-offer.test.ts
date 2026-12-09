import { describe, expect, it } from "vitest";
import { offerHeadline } from "@refref/ui/lib/offer";
import {
  noCustomReward,
  type RewardTerms,
  type TermsDraft,
} from "./program-model";
import { offerFromDrafts, offerFromTerms } from "./program-offer";
import type { RuleDraft } from "./template-model";

const draft = (
  beneficiaryRole: "referrer" | "referee" | "subject",
  patch: Partial<TermsDraft>,
): RuleDraft => ({
  key: beneficiaryRole,
  identity: {
    name: beneficiaryRole,
    purpose: "primary",
    eventType: "purchase",
    beneficiaryRole,
  },
  draft: {
    benefitKind: "cash",
    unit: "USD",
    amount: "50",
    rate: "10",
    ...noCustomReward,
    durationMode: "once",
    months: "12",
    enabled: true,
    ...patch,
  },
});

describe("offerFromDrafts", () => {
  it("gives the headline of the rules that the setup will create", () => {
    const offer = offerFromDrafts([
      draft("referrer", {}),
      draft("referee", {
        benefitKind: "discount",
        unit: "percent",
        rate: "20",
      }),
    ]);
    expect(offer.referrer[0]).toMatchObject({
      fixedAmountMinor: "5000",
      currency: "USD",
      currencyExponent: 2,
    });
    expect(offerHeadline(offer)).toBe("Give 20% off, get $50");
  });

  it("leaves out a rule that is off, not valid yet, or for a member", () => {
    expect(
      offerFromDrafts([
        draft("referrer", { enabled: false }),
        draft("referee", { amount: "not a number" }),
        draft("subject", {}),
      ]),
    ).toEqual({ referrer: [], referee: [] });
  });
});

const terms = (patch: Partial<RewardTerms>) =>
  ({
    benefitKind: "cash",
    calculation: "fixed",
    fixedAmountMinor: 5000n,
    rateBps: null,
    currency: "USD",
    currencyExponent: 2,
    durationMode: "once",
    durationMonths: null,
    quantity: null,
    unit: null,
    maxRewardsPerBeneficiary: null,
    enabled: true,
    effectiveAt: new Date("2026-01-01T00:00:00.000Z"),
    ...patch,
  }) as RewardTerms;

describe("offerFromTerms", () => {
  it("takes the newest version in force of each rule, if it is enabled", () => {
    const rules = [
      {
        id: "a",
        eventType: "purchase",
        purpose: "primary" as const,
        beneficiaryRole: "referrer",
      },
      {
        id: "b",
        eventType: "signup",
        purpose: "primary" as const,
        beneficiaryRole: "referee",
      },
    ];
    const versions: Record<string, RewardTerms[]> = {
      a: [
        terms({}),
        terms({
          fixedAmountMinor: 7500n,
          effectiveAt: new Date("2026-02-01T00:00:00.000Z"),
        }),
        // Not in force yet.
        terms({
          fixedAmountMinor: 9900n,
          effectiveAt: new Date("2027-01-01T00:00:00.000Z"),
        }),
      ],
      // The newest version turned the rule off.
      b: [
        terms({}),
        terms({
          enabled: false,
          effectiveAt: new Date("2026-02-01T00:00:00.000Z"),
        }),
      ],
    };
    const offer = offerFromTerms(
      rules,
      (id) => versions[id],
      new Date("2026-06-01T00:00:00.000Z"),
    );
    expect(offer.referee).toEqual([]);
    expect(offer.referrer).toEqual([
      expect.objectContaining({
        eventType: "purchase",
        fixedAmountMinor: "7500",
      }),
    ]);
  });
});

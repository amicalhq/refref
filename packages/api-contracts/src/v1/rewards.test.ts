import { calculations } from "@refref/types";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { renameBenefitRuleSchema } from "../apps/v1/benefit-rules";
import { voidRewardSchema } from "../apps/v1/rewards";
import { listRewardsSchema } from "./reward-delivery";
import {
  benefitRuleNameSchema,
  createBenefitRuleSchema,
  publishRewardTermsSchema,
  purchaseAdjustmentInputSchema,
  rewardNoteSchema,
  rewardTermsInputSchema,
} from "./rewards";

const fixed = {
  benefitKind: "cash",
  calculation: "fixed",
  fixedAmountMinor: "0",
  currency: "USD",
  currencyExponent: 2,
  changeNote: "Launch",
};
const rule = {
  projectId: "project",
  programId: "program",
  eventType: "purchase",
  beneficiaryRole: "referrer",
  purpose: "primary",
  name: "Sale reward",
  terms: fixed,
};

describe("versioned benefit contracts", () => {
  it("gives a custom reward a quantity of a unit key, and nothing else", () => {
    const custom = {
      benefitKind: "custom",
      calculation: "fixed_quantity",
      quantity: 500,
      unitKey: "storage_mb",
      maxRewardsPerBeneficiary: 32,
      changeNote: "Launch",
    };
    expect(rewardTermsInputSchema.safeParse(custom).success).toBe(true);
    expect(
      rewardTermsInputSchema.safeParse({ ...custom, validityDays: 365 })
        .success,
    ).toBe(true);
    for (const wrong of [
      { ...custom, quantity: 0 },
      { ...custom, quantity: 1.5 },
      { ...custom, quantity: 1_000_000_001 },
      { ...custom, unitKey: "Storage MB" },
      { ...custom, validityDays: 0 },
      { ...custom, maxRewardsPerBeneficiary: 0 },
      { ...custom, currency: "USD" },
      { ...custom, benefitKind: "credit" },
      { ...fixed, benefitKind: "custom" },
    ])
      expect(rewardTermsInputSchema.safeParse(wrong).success).toBe(false);
    // Any role can earn a custom reward, also the referee.
    expect(
      createBenefitRuleSchema.safeParse({
        ...rule,
        eventType: "signup",
        beneficiaryRole: "referee",
        terms: custom,
      }).success,
    ).toBe(true);
    expect(
      rewardTermsInputSchema.safeParse({
        ...fixed,
        maxRewardsPerBeneficiary: 3,
      }).success,
    ).toBe(true);
  });
  it("has one terms variant for each calculation of @refref/types", () => {
    expect(
      rewardTermsInputSchema.options.map(
        (terms) => terms.shape.calculation.value,
      ),
    ).toEqual([...calculations]);
  });
  it("accepts exact bigint amounts and explicit zero benefits", () => {
    expect(rewardTermsInputSchema.safeParse(fixed).success).toBe(true);
    expect(
      rewardTermsInputSchema.safeParse({
        ...fixed,
        fixedAmountMinor: "9223372036854775807",
      }).success,
    ).toBe(true);
    for (const amount of ["9223372036854775808", "-1", "1.5", "01", 100])
      expect(
        rewardTermsInputSchema.safeParse({ ...fixed, fixedAmountMinor: amount })
          .success,
      ).toBe(false);
    expect(
      rewardTermsInputSchema.safeParse({
        benefitKind: "cash",
        calculation: "percentage",
        rateBps: 0,
        changeNote: "Zero",
      }).success,
    ).toBe(true);
  });
  it("separates money shapes and bounded calendar durations", () => {
    expect(
      rewardTermsInputSchema.safeParse({ ...fixed, rateBps: 500 }).success,
    ).toBe(false);
    expect(
      rewardTermsInputSchema.safeParse({
        benefitKind: "cash",
        calculation: "percentage",
        rateBps: 500,
        currency: "USD",
        changeNote: "Rate",
      }).success,
    ).toBe(false);
    for (const months of [undefined, 0, 1201, 1.5])
      expect(
        rewardTermsInputSchema.safeParse({
          ...fixed,
          durationMode: "fixed",
          durationMonths: months,
        }).success,
      ).toBe(false);
    expect(
      rewardTermsInputSchema.safeParse({
        ...fixed,
        durationMode: "fixed",
        durationMonths: 1200,
      }).success,
    ).toBe(true);
    expect(
      rewardTermsInputSchema.safeParse({ ...fixed, durationMonths: 12 })
        .success,
    ).toBe(false);
  });
  it("gives each role its event types and benefit kinds", () => {
    const subject = { ...rule, beneficiaryRole: "subject" };
    // A subject rule names any type, also a tenant-defined one; cash is fine.
    for (const eventType of ["purchase", "signup", "custom_review"])
      expect(
        createBenefitRuleSchema.safeParse({ ...subject, eventType }).success,
        eventType,
      ).toBe(true);
    // A referral role names any type too.
    for (const beneficiaryRole of ["referrer", "referee"])
      expect(
        createBenefitRuleSchema.safeParse({
          ...rule,
          beneficiaryRole,
          eventType: "custom_review",
          terms: { ...fixed, benefitKind: "credit" },
        }).success,
      ).toBe(true);
    // A reserved name and a referee cash benefit stay refused.
    expect(
      createBenefitRuleSchema.safeParse({ ...subject, eventType: "review" })
        .success,
    ).toBe(false);
    expect(
      createBenefitRuleSchema.safeParse({ ...rule, beneficiaryRole: "referee" })
        .success,
    ).toBe(false);
    // A percentage of revenue needs a purchase, whatever the role.
    expect(
      createBenefitRuleSchema.safeParse({
        ...subject,
        eventType: "custom_review",
        terms: {
          benefitKind: "cash",
          calculation: "percentage",
          rateBps: 500,
          changeNote: "Rate",
        },
      }).success,
    ).toBe(false);
  });
  it("requires compatible benefit kinds and signup calculations", () => {
    expect(createBenefitRuleSchema.safeParse(rule).success).toBe(true);
    expect(
      createBenefitRuleSchema.safeParse({ ...rule, eventType: "signup" })
        .success,
    ).toBe(true);
    expect(
      createBenefitRuleSchema.safeParse({
        ...rule,
        terms: { ...fixed, benefitKind: "discount" },
      }).success,
    ).toBe(false);
    expect(
      createBenefitRuleSchema.safeParse({
        ...rule,
        eventType: "signup",
        terms: {
          benefitKind: "cash",
          calculation: "percentage",
          rateBps: 500,
          changeNote: "Rate",
        },
      }).success,
    ).toBe(false);
    expect(
      createBenefitRuleSchema.safeParse({
        ...rule,
        eventType: "signup",
        terms: { ...fixed, durationMode: "lifetime" },
      }).success,
    ).toBe(false);
    expect(
      createBenefitRuleSchema.safeParse({
        ...rule,
        eventType: "signup",
        terms: {
          benefitKind: "discount",
          calculation: "percentage_discount",
          rateBps: 500,
          changeNote: "Offer",
        },
      }).success,
    ).toBe(true);
    // The duration of a signup discount is how long its code lasts.
    for (const duration of [
      { durationMode: "fixed", durationMonths: 3 },
      { durationMode: "lifetime" },
    ])
      expect(
        createBenefitRuleSchema.safeParse({
          ...rule,
          eventType: "signup",
          terms: {
            benefitKind: "discount",
            calculation: "percentage_discount",
            rateBps: 500,
            ...duration,
            changeNote: "Offer",
          },
        }).success,
      ).toBe(true);
  });
  it("requires a purpose and a non-blank name, and moves the benefit kind to the terms", () => {
    for (const purpose of [undefined, "secondary"])
      expect(
        createBenefitRuleSchema.safeParse({ ...rule, purpose }).success,
      ).toBe(false);
    expect(
      createBenefitRuleSchema.safeParse({ ...rule, purpose: "bonus" }).success,
    ).toBe(true);
    for (const name of [undefined, "", "   ", "x".repeat(201)])
      expect(createBenefitRuleSchema.safeParse({ ...rule, name }).success).toBe(
        false,
      );
    expect(
      createBenefitRuleSchema.safeParse({ ...rule, benefitKind: "cash" })
        .success,
    ).toBe(false);
    const { benefitKind: _kind, ...kindless } = fixed;
    expect(rewardTermsInputSchema.safeParse(kindless).success).toBe(false);
  });
  it("keeps cash for the referrer role only", () => {
    const referee = { ...rule, beneficiaryRole: "referee" };
    expect(
      createBenefitRuleSchema.safeParse(referee).error?.issues,
    ).toMatchObject([
      { message: "Cash benefits are for the referrer and subject roles only" },
    ]);
    expect(
      createBenefitRuleSchema.safeParse({
        ...referee,
        terms: { ...fixed, benefitKind: "credit" },
      }).success,
    ).toBe(true);
    // The role of the referred party is `referee`.
    expect(
      createBenefitRuleSchema.safeParse({
        ...referee,
        beneficiaryRole: "customer",
        terms: { ...fixed, benefitKind: "credit" },
      }).success,
    ).toBe(false);
    expect(
      createBenefitRuleSchema.safeParse({
        ...referee,
        terms: {
          benefitKind: "discount",
          calculation: "percentage_discount",
          rateBps: 1000,
          changeNote: "Offer",
        },
      }).success,
    ).toBe(true);
  });
  it("takes terms effect at publication, so a request cannot schedule them", () => {
    const scheduled = { ...fixed, effectiveAt: "2030-01-01T00:00:00Z" };
    expect(rewardTermsInputSchema.safeParse(scheduled).success).toBe(false);
    expect(
      publishRewardTermsSchema.safeParse({
        projectId: "project",
        ruleId: "rule",
        terms: scheduled,
      }).success,
    ).toBe(false);
  });
  it("renames a rule with a non-blank label only", () => {
    const rename = { projectId: "project", ruleId: "rule", name: "Launch" };
    expect(renameBenefitRuleSchema.safeParse(rename).success).toBe(true);
    for (const change of [
      { name: " " },
      { purpose: "bonus" },
      { ruleId: undefined },
    ])
      expect(
        renameBenefitRuleSchema.safeParse({ ...rename, ...change }).success,
      ).toBe(false);
  });
});

describe("reward void contract", () => {
  const voided = {
    projectId: "project",
    rewardId: "reward",
    operationKey: "void:reward",
    reasonCode: "duplicate",
    reason: "The same purchase earned twice",
  };
  it("requires a known reason code, a reason, and an operation key", () => {
    expect(voidRewardSchema.safeParse(voided).success).toBe(true);
    for (const change of [
      { reasonCode: "mistake" },
      { reason: "  " },
      { operationKey: undefined },
      { actor: "user:admin" },
    ])
      expect(voidRewardSchema.safeParse({ ...voided, ...change }).success).toBe(
        false,
      );
  });
});

const adjustment = {
  projectId: "project",
  externalOperationId: "refund:one",
  resourceType: "invoice",
  externalResourceId: "invoice:one",
  kind: "refund",
  occurredAt: "2026-09-22T10:00:00Z",
  currency: "USD",
  eligibleBaseDeltaMinor: "-100",
  reason: "Refund",
  evidence: {},
};
describe("purchase adjustment contract", () => {
  it("allows zero tax-only debits and requires positive referenced restorations", () => {
    expect(purchaseAdjustmentInputSchema.safeParse(adjustment).success).toBe(
      true,
    );
    expect(
      purchaseAdjustmentInputSchema.safeParse({
        ...adjustment,
        eligibleBaseDeltaMinor: "0",
      }).success,
    ).toBe(true);
    expect(
      purchaseAdjustmentInputSchema.safeParse({
        ...adjustment,
        eligibleBaseDeltaMinor: "100",
      }).success,
    ).toBe(false);
    expect(
      purchaseAdjustmentInputSchema.safeParse({
        ...adjustment,
        kind: "restoration",
        eligibleBaseDeltaMinor: "100",
        reversesExternalOperationId: "refund:debit",
      }).success,
    ).toBe(true);
    // A restoration names the debit by its external operation ID.
    expect(
      purchaseAdjustmentInputSchema.safeParse({
        ...adjustment,
        kind: "restoration",
        eligibleBaseDeltaMinor: "100",
        reversesAdjustmentId: "internal-adjustment-id",
      }).success,
    ).toBe(false);
    expect(
      purchaseAdjustmentInputSchema.safeParse({
        ...adjustment,
        kind: "restoration",
        eligibleBaseDeltaMinor: "100",
      }).success,
    ).toBe(false);
    for (const amount of [
      "-0",
      "-01",
      "-9223372036854775809",
      "9223372036854775808",
      "garbage",
    ])
      expect(
        purchaseAdjustmentInputSchema.safeParse({
          ...adjustment,
          eligibleBaseDeltaMinor: amount,
        }).success,
      ).toBe(false);
  });
});

describe("the Reward list query", () => {
  it("filters by a delivery method of the value set", () => {
    expect(
      listRewardsSchema.parse({
        projectId: "project",
        deliveryMethod: "operator",
      }),
    ).toMatchObject({ deliveryMethod: "operator", limit: 50 });
    expect(
      listRewardsSchema.safeParse({
        projectId: "project",
        deliveryMethod: "courier",
      }).success,
    ).toBe(false);
  });
});

// A regex, not a refine, so the OpenAPI document shows the rule.
describe("non-blank text rules", () => {
  it.each([
    ["rewardNoteSchema", rewardNoteSchema],
    ["benefitRuleNameSchema", benefitRuleNameSchema],
  ])("%s rejects blank text with a pattern", (_name, schema) => {
    expect(z.toJSONSchema(schema)).toMatchObject({ pattern: "\\S" });
    expect(schema.safeParse("   ").error?.issues[0]?.message).toBe(
      "Invalid input",
    );
    expect(schema.safeParse(" note ").success).toBe(true);
  });
});

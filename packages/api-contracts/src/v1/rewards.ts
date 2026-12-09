import {
  adjustmentKinds,
  beneficiaryRoles,
  benefitKinds,
  customUnitKeyPattern,
  maxRewardsCap,
  maxValidityDays,
  durationModes,
  eventTypeSchema,
  maxCustomQuantity,
  minorUnitsSchema,
  referralCurrencySchema,
  referralIdentifierSchema,
  referralInstantSchema,
  refundPolicies,
  resourceTypes,
  roundingPolicies,
  rulePurposes,
  signedMinorUnitsSchema,
} from "@refref/types";
import { z } from "zod";

const id = referralIdentifierSchema;
/** An operator note: a terms change note, or the reason of an adjustment or a void. */
export const rewardNoteSchema = z
  .string()
  .min(1)
  .max(2000)
  .regex(/\S/, "Invalid input");
/** The operator label of a benefit rule; not part of its identity. */
export const benefitRuleNameSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/\S/, "Invalid input");
/** The key of a custom unit, which the operator's product maps. */
export const customUnitKeySchema = z.string().regex(customUnitKeyPattern);
/** A name of a custom unit that people read, such as "MB of storage". */
export const customUnitNameSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((value) => value.trim().length > 0, "Name must not be blank");
// Terms take effect at publication, so a client cannot schedule them.
const commonTerms = {
  benefitKind: z.enum(benefitKinds),
  enabled: z.boolean().default(true),
  durationMode: z.enum(durationModes).default("once"),
  durationMonths: z.int().min(1).max(1200).optional(),
  roundingPolicy: z.enum(roundingPolicies).default("half_up"),
  refundPolicy: z.enum(refundPolicies).default("proportional"),
  // The most Rewards that one beneficiary earns from the rule.
  maxRewardsPerBeneficiary: z.int().min(1).max(maxRewardsCap).optional(),
  changeNote: rewardNoteSchema,
};
const rateBps = z.int().min(0).max(10000);
export const rewardTermsInputSchema = z
  .discriminatedUnion("calculation", [
    z.strictObject({
      ...commonTerms,
      calculation: z.literal("fixed"),
      fixedAmountMinor: minorUnitsSchema,
      currency: referralCurrencySchema,
      currencyExponent: z.int().min(0).max(6),
    }),
    z.strictObject({
      ...commonTerms,
      calculation: z.literal("percentage"),
      rateBps,
    }),
    z.strictObject({
      ...commonTerms,
      calculation: z.literal("percentage_discount"),
      rateBps,
    }),
    // A custom reward: a quantity of one of the Project's custom units.
    z.strictObject({
      ...commonTerms,
      calculation: z.literal("fixed_quantity"),
      quantity: z.int().min(1).max(maxCustomQuantity),
      unitKey: customUnitKeySchema,
      validityDays: z.int().min(1).max(maxValidityDays).optional(),
    }),
  ])
  .superRefine((value, ctx) => {
    if (
      (value.durationMode === "fixed") !==
      (value.durationMonths !== undefined)
    )
      ctx.addIssue({
        code: "custom",
        path: ["durationMonths"],
        message: "Only fixed duration requires durationMonths",
      });
    if (
      (value.benefitKind === "discount") !==
        (value.calculation === "percentage_discount") ||
      (value.benefitKind === "custom") !==
        (value.calculation === "fixed_quantity")
    )
      ctx.addIssue({
        code: "custom",
        path: ["calculation"],
        message:
          "Discount benefits require percentage_discount, custom benefits fixed_quantity, and monetary benefits fixed or percentage",
      });
  });

/**
 * The cross-field rules of a benefit rule. The Console request of
 * `benefitRules.create` applies them too.
 */
export function checkBenefitRule(
  value: Pick<
    CreateBenefitRuleInput,
    "eventType" | "beneficiaryRole" | "terms"
  >,
  ctx: z.RefinementCtx,
) {
  // The referee takes credit or a discount; cash pays a referrer or a subject.
  if (value.terms.benefitKind === "cash" && value.beneficiaryRole === "referee")
    ctx.addIssue({
      code: "custom",
      path: ["terms", "benefitKind"],
      message: "Cash benefits are for the referrer and subject roles only",
    });
  if (
    value.eventType !== "purchase" &&
    value.terms.calculation === "percentage"
  )
    ctx.addIssue({
      code: "custom",
      path: ["terms", "calculation"],
      message: "A percentage of revenue requires the purchase type",
    });
  // The duration of a discount is how long its code lasts, so a signup
  // discount can last months; other signup benefits are earned once.
  if (
    value.eventType === "signup" &&
    value.terms.durationMode !== "once" &&
    value.terms.benefitKind !== "discount"
  )
    ctx.addIssue({
      code: "custom",
      path: ["terms", "durationMode"],
      message: "A signup benefit is earned once",
    });
}

export const createBenefitRuleSchema = z
  .strictObject({
    projectId: id,
    programId: id,
    eventType: eventTypeSchema,
    beneficiaryRole: z.enum(beneficiaryRoles),
    // One primary rule per slot; bonus rules stack.
    purpose: z.enum(rulePurposes),
    name: benefitRuleNameSchema,
    terms: rewardTermsInputSchema,
  })
  .superRefine(checkBenefitRule);

export const publishRewardTermsSchema = z.strictObject({
  projectId: id,
  ruleId: id,
  terms: rewardTermsInputSchema,
});

export const purchaseAdjustmentInputSchema = z
  .strictObject({
    projectId: id,
    externalOperationId: id,
    resourceType: z.enum(resourceTypes),
    externalResourceId: id,
    kind: z.enum(adjustmentKinds),
    occurredAt: referralInstantSchema,
    currency: referralCurrencySchema,
    eligibleBaseDeltaMinor: signedMinorUnitsSchema,
    reversesExternalOperationId: id.optional(),
    reason: rewardNoteSchema,
    evidence: z.record(z.string(), z.json()),
  })
  .superRefine((value, ctx) => {
    if (
      !/^(0|-?[1-9][0-9]*)$/.test(value.eligibleBaseDeltaMinor) ||
      value.eligibleBaseDeltaMinor.length > 20
    )
      return;
    const amount = BigInt(value.eligibleBaseDeltaMinor);
    if (value.kind === "restoration") {
      if (amount <= 0n || !value.reversesExternalOperationId)
        ctx.addIssue({
          code: "custom",
          path: ["eligibleBaseDeltaMinor"],
          message:
            "Restoration requires a positive delta and the original debit",
        });
    } else if (amount > 0n || value.reversesExternalOperationId) {
      ctx.addIssue({
        code: "custom",
        path: ["eligibleBaseDeltaMinor"],
        message:
          "Refunds, dispute losses, and cancellations require a non-positive delta without a restoration reference",
      });
    }
  });

export type RewardTermsInput = z.infer<typeof rewardTermsInputSchema>;
export type CreateBenefitRuleInput = z.infer<typeof createBenefitRuleSchema>;
export type PublishRewardTermsInput = z.infer<typeof publishRewardTermsSchema>;
export type PurchaseAdjustmentInput = z.infer<
  typeof purchaseAdjustmentInputSchema
>;

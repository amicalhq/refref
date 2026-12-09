import {
  calculations,
  durationModes,
  referralInstantSchema,
  refundPolicies,
  roundingPolicies,
} from "@refref/types";
import { z } from "zod";
import {
  benefitRuleNameSchema,
  checkBenefitRule,
  createBenefitRuleSchema,
  publishRewardTermsSchema,
} from "../../v1/rewards";
import {
  beneficiaryRole,
  benefitKind,
  consoleBigintSchema as bigint,
  type ConsoleContract,
  consoleDateSchema as date,
  eventType,
  id,
  nullableText,
  projectRecord,
  text,
} from "./common";

export const renameBenefitRuleSchema = z.strictObject({
  projectId: id,
  ruleId: id,
  name: benefitRuleNameSchema,
});

const benefitRule = z.object({
  ...projectRecord,
  programId: text,
  eventType,
  beneficiaryRole,
  purpose: createBenefitRuleSchema.shape.purpose,
  name: text,
  initialEffectiveAt: date,
});
const rewardTerms = z.object({
  ...projectRecord,
  ruleId: text,
  programId: text,
  beneficiaryRole,
  benefitKind,
  version: z.int(),
  publishedAt: date,
  effectiveAt: date,
  enabled: z.boolean(),
  calculation: z.enum(calculations),
  fixedAmountMinor: bigint.nullable(),
  currency: nullableText,
  currencyExponent: z.int().nullable(),
  rateBps: z.int().nullable(),
  durationMode: z.enum(durationModes),
  durationMonths: z.int().nullable(),
  customUnitId: nullableText,
  /** The unit of a custom reward, with its current names. */
  unit: z.object({ key: text, name: text, namePlural: text }).nullable(),
  quantity: z.int().nullable(),
  validityDays: z.int().nullable(),
  maxRewardsPerBeneficiary: z.int().nullable(),
  roundingPolicy: z.enum(roundingPolicies),
  refundPolicy: z.enum(refundPolicies),
  author: text,
  changeNote: text,
});
/** The published version of `createBenefitRule` and `publishRewardTerms`. */
const publishedTerms = z.object({
  ruleId: text,
  termsVersionId: text,
  version: z.int(),
  publishedAt: referralInstantSchema,
  effectiveAt: referralInstantSchema,
});

export const benefitRuleContracts = {
  "benefitRules.getByProgram": {
    request: z.strictObject({ programId: id }),
    response: z.array(benefitRule),
  },
  // The terms versions of a rule, newest first.
  "benefitRules.terms": {
    request: z.strictObject({ ruleId: id }),
    response: z.array(rewardTerms),
  },
  "benefitRules.create": {
    request: z
      .strictObject(createBenefitRuleSchema.shape)
      .omit({ projectId: true })
      .superRefine(checkBenefitRule),
    response: publishedTerms,
  },
  "benefitRules.publishTerms": {
    request: publishRewardTermsSchema.omit({ projectId: true }),
    response: publishedTerms,
  },
  "benefitRules.rename": {
    request: renameBenefitRuleSchema.omit({ projectId: true }),
    response: z.object({ ruleId: text, name: text }),
  },
} satisfies Record<string, ConsoleContract>;

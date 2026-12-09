import {
  benefitKinds,
  calculations,
  durationModes,
  maxCustomQuantity,
  maxRewardsCap,
  maxValidityDays,
  programKinds,
  rulePurposes,
} from "@refref/types";
import { z } from "zod";
import { customUnitKeySchema, customUnitNameSchema } from "../../v1/rewards";
import {
  beneficiaryRole,
  eventType,
  noInput,
  text,
  type ConsoleContract,
} from "./common";

/**
 * The reward of a template rule. A fixed amount is in minor units of USD;
 * the setup converts it to the currency the operator picks.
 */
const templateTerms = z.object({
  benefitKind: z.enum(benefitKinds),
  calculation: z.enum(calculations),
  fixedAmountMinor: z.int().min(0).nullable(),
  rateBps: z.int().min(0).max(10000).nullable(),
  // A custom reward: a quantity of a unit, which the setup reuses by key or
  // creates.
  quantity: z.int().min(1).max(maxCustomQuantity).nullable().default(null),
  unit: z
    .object({
      key: customUnitKeySchema,
      name: customUnitNameSchema,
      namePlural: customUnitNameSchema,
    })
    .nullable()
    .default(null),
  validityDays: z.int().min(1).max(maxValidityDays).nullable().default(null),
  durationMode: z.enum(durationModes),
  durationMonths: z.int().min(1).nullable(),
  maxRewardsPerBeneficiary: z
    .int()
    .min(1)
    .max(maxRewardsCap)
    .nullable()
    .default(null),
});

/**
 * The benefit terms input (`rewardTermsInputSchema`) of a template rule's
 * terms: a fixed amount in USD, a custom reward by its unit's key, and no
 * null field.
 */
export function templateTermsInput(
  {
    fixedAmountMinor,
    rateBps,
    durationMonths,
    quantity,
    unit,
    validityDays,
    maxRewardsPerBeneficiary,
    ...terms
  }: z.output<typeof templateTerms>,
  changeNote: string,
) {
  return {
    ...terms,
    changeNote,
    ...(fixedAmountMinor !== null && {
      fixedAmountMinor: String(fixedAmountMinor),
      currency: "USD",
      currencyExponent: 2,
    }),
    ...(rateBps !== null && { rateBps }),
    ...(durationMonths !== null && { durationMonths }),
    ...(quantity !== null && { quantity }),
    ...(unit !== null && { unitKey: unit.key }),
    ...(validityDays !== null && { validityDays }),
    ...(maxRewardsPerBeneficiary !== null && { maxRewardsPerBeneficiary }),
  };
}

const templateRule = z.object({
  name: text,
  eventType,
  beneficiaryRole,
  purpose: z.enum(rulePurposes),
  terms: templateTerms,
});

/**
 * A ready-made Program: its rules and Widget copy, with what the template
 * gallery shows (pitch, industries, and apps known for a similar program).
 * Templates use only what the reward model expresses today.
 */
export const programTemplate = z.object({
  id: text,
  name: text,
  pitch: text,
  kind: z.enum(programKinds),
  categories: z.array(text),
  popular: z.boolean(),
  /** Apps known for a similar program, as plain names. */
  examples: z.array(text),
  rules: z.array(templateRule).min(1),
  widget: z.object({
    title: text,
    subtitle: text,
    triggerText: text,
    shareMessage: text,
  }),
});

export const programTemplateContracts = {
  "programTemplates.getAll": {
    request: noInput,
    response: z.array(programTemplate),
  },
} satisfies Record<string, ConsoleContract>;

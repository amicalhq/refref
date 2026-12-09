import {
  benefitKinds,
  calculations,
  durationModes,
  minorUnitsSchema,
  rulePurposes,
} from "@refref/types";
import { z } from "zod";

/**
 * A benefit rule in force, as a public surface shows it: the offer only, no
 * rule ID, name, author, or change note. The Widget uses it.
 */
export const programOfferSchema = z.object({
  eventType: z.string(),
  purpose: z.enum(rulePurposes),
  benefitKind: z.enum(benefitKinds),
  calculation: z.enum(calculations),
  fixedAmountMinor: minorUnitsSchema.nullable(),
  rateBps: z.int().nullable(),
  currency: z.string().nullable(),
  currencyExponent: z.int().nullable(),
  durationMode: z.enum(durationModes),
  durationMonths: z.int().nullable(),
  quantity: z.int().nullable(),
  unit: z.object({ name: z.string(), namePlural: z.string() }).nullable(),
  maxRewardsPerBeneficiary: z.int().nullable(),
});
export type ProgramOffer = z.output<typeof programOfferSchema>;

/** The discount of a Reward, as its `typedBenefitSnapshot` keeps it. */
export const rewardDiscountSchema = z.object({ rateBps: z.number() });
/** The custom benefit of a Reward, as its `typedBenefitSnapshot` keeps it. */
export const rewardCustomSchema = z.object({
  quantity: z.number(),
  validityDays: z.number().nullable(),
  unitName: z.string(),
  unitNamePlural: z.string(),
});

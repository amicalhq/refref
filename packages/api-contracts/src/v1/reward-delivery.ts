import {
  beneficiaryRoles,
  benefitKinds,
  fulfillmentMethods,
  fulfillmentReasons,
  fulfillmentStatuses,
  minorUnitsSchema,
  participantKinds,
  referralCurrencySchema,
  referralIdentifierSchema,
  referralInstantSchema,
  voidReasonCodes,
} from "@refref/types";
import { z } from "zod";
import { customUnitKeySchema } from "./rewards";

const id = referralIdentifierSchema;
const instant = referralInstantSchema;

/** The grant of a Reward, or the removal of a voided grant. */
const fulfillmentRecord = z.object({
  id: z.string(),
  externalReference: z.string().nullable(),
  occurredAt: instant,
  // Who recorded it; user and key IDs stay out.
  actor: z.enum(["console", "api", "webhook", "system"]),
});

/**
 * A participant as `/v1` reads and webhook events give it: its RefRef ID and
 * the tenant's `(kind, externalId)`.
 */
export const participantSummarySchema = z.object({
  participantId: z.string(),
  kind: z.enum(participantKinds),
  externalId: z.string(),
});
export type ParticipantSummary = z.infer<typeof participantSummarySchema>;

/**
 * A Reward as `/v1` and the reward events give it. One of `money`, `discount`,
 * and `custom` is set, as `benefitKind`
 * says. Amounts are decimal strings of minor units. `delivery` is the one
 * fulfillment record of the Reward: who delivers it (`method`), where the
 * delivery is (`status`, the same as `fulfillmentStatus`), and why it waits.
 */
export const publicRewardSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  programId: z.string(),
  ruleId: z.string(),
  termsVersionId: z.string(),
  eventId: z.string(),
  beneficiaryRole: z.enum(beneficiaryRoles),
  beneficiary: participantSummarySchema,
  benefitKind: z.enum(benefitKinds),
  money: z
    .object({
      amountMinor: minorUnitsSchema,
      netAmountMinor: minorUnitsSchema,
      currency: referralCurrencySchema,
      currencyExponent: z.int(),
    })
    .nullable(),
  discount: z.object({ rateBps: z.int() }).nullable(),
  custom: z
    .object({
      quantity: z.int(),
      customUnitId: z.string(),
      unitKey: customUnitKeySchema,
      unitName: z.string(),
      unitNamePlural: z.string(),
      validityDays: z.int().nullable(),
    })
    .nullable(),
  earnedAt: instant,
  fulfillmentStatus: z.enum(fulfillmentStatuses),
  fulfillment: fulfillmentRecord.nullable(),
  revocation: fulfillmentRecord.nullable(),
  delivery: z.object({
    method: z.enum(fulfillmentMethods),
    status: z.enum(fulfillmentStatuses),
    reason: z.enum(fulfillmentReasons).nullable(),
  }),
  void: z
    .object({
      id: z.string(),
      reasonCode: z.enum(voidReasonCodes),
      reason: z.string(),
      voidedAt: instant,
    })
    .nullable(),
});
export type PublicReward = z.infer<typeof publicRewardSchema>;

/** A page size of a `/v1` list. A query string sends it as a decimal string. */
const limit = (max: number, fallback: number) =>
  z.coerce.number().int().min(1).max(max).default(fallback);

export const listRewardsSchema = z.strictObject({
  projectId: id,
  programId: id.optional(),
  beneficiaryKind: z.enum(participantKinds).optional(),
  beneficiaryExternalId: id.optional(),
  // The RefRef ID of the beneficiary.
  beneficiaryParticipantId: id.optional(),
  benefitKind: z.enum(benefitKinds).optional(),
  fulfillmentStatus: z.enum(fulfillmentStatuses).optional(),
  // Who delivers the Reward: your product grants `operator` and `manual`.
  deliveryMethod: z.enum(fulfillmentMethods).optional(),
  // The opaque `next` of the previous page.
  after: z.string().min(1).max(1024).optional(),
  limit: limit(100, 50),
});

export const getRewardSchema = z.strictObject({ projectId: id, rewardId: id });

/**
 * The product granted the Reward, or took a voided Reward back, for a Reward of
 * the method `operator` or `manual`.
 * `occurredAt` defaults to the server time and is not in the future.
 */
export const fulfillRewardSchema = z.strictObject({
  projectId: id,
  rewardId: id,
  externalReference: z
    .string()
    .min(1)
    .max(512)
    .refine((value) => value.trim().length > 0)
    .optional(),
  occurredAt: referralInstantSchema.optional(),
});

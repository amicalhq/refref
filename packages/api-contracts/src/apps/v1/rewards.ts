import {
  evaluationOutcomes,
  fulfillmentMethods,
  fulfillmentReasons,
  fulfillmentStatuses,
  referralInstantSchema,
  voidReasonCodes,
} from "@refref/types";
import { z } from "zod";
import { fulfillRewardSchema } from "../../v1/reward-delivery";
import { rewardNoteSchema } from "../../v1/rewards";
import {
  beneficiaryRole,
  benefitKind,
  consoleBigintSchema as bigint,
  byId,
  type ConsoleContract,
  consoleDateSchema as date,
  id,
  jsonObject,
  nullableText,
  page,
  projectRecord,
  text,
} from "./common";

/** An operator void of one earned Reward. A void is final. */
export const voidRewardSchema = z.strictObject({
  projectId: id,
  rewardId: id,
  operationKey: id,
  reasonCode: z.enum(voidReasonCodes),
  reason: rewardNoteSchema,
});

/** The grant of a Reward, or the removal of a voided grant. */
const fulfillment = z
  .object({
    id: text,
    externalReference: nullableText,
    occurredAt: date,
    actor: text,
  })
  .nullable();

/**
 * The one fulfillment record of a Reward: its method, its status, and why it
 * waits. Earning creates it with the Reward; the read joins it, so the type
 * allows null.
 */
const delivery = z
  .object({
    method: z.enum(fulfillmentMethods),
    status: z.enum(fulfillmentStatuses),
    reason: z.enum(fulfillmentReasons).nullable(),
  })
  .nullable();

/** A row of the `rewardLedger` projection. */
export const reward = z.object({
  ...projectRecord,
  evaluationId: text,
  // The participant of the Event: the referee.
  participantId: text,
  programId: text,
  ruleId: text,
  termsVersionId: text,
  allowanceId: nullableText,
  beneficiaryRole,
  // The referrer or the referee of the referral, as `beneficiaryRole` says.
  beneficiaryParticipantId: text,
  benefitKind,
  amountMinor: bigint.nullable(),
  currency: nullableText,
  currencyExponent: z.int().nullable(),
  typedBenefitSnapshot: jsonObject.nullable(),
  purchaseId: nullableText,
  void: z
    .object({
      id: text,
      reasonCode: voidRewardSchema.shape.reasonCode,
      reason: text,
      actor: text,
      voidedAt: date,
    })
    .nullable(),
  netAmountMinor: bigint.nullable(),
  fulfillmentStatus: z.enum(fulfillmentStatuses),
  fulfillment,
  revocation: fulfillment,
  delivery,
});
const rewardVoid = z.object({
  voidId: text,
  rewardId: text,
  reasonCode: voidRewardSchema.shape.reasonCode,
  reason: text,
  actor: text,
  voidedAt: referralInstantSchema,
});
const rewardEvaluation = z.object({
  ...projectRecord,
  eventId: text,
  // Null for a subject evaluation.
  conversionAttributionId: nullableText,
  participantId: text,
  programId: text,
  ruleId: text,
  termsVersionId: text,
  beneficiaryRole,
  allowanceId: nullableText,
  outcome: z.enum(evaluationOutcomes),
  reason: text,
  calculationSnapshot: jsonObject,
  evaluatedAt: date,
});
const rewardAdjustment = z.object({
  ...projectRecord,
  purchaseAdjustmentId: text,
  rewardId: text,
  purchaseId: text,
  currency: text,
  signedAmountMinor: bigint,
  calculationSnapshot: jsonObject,
});

export const rewardContracts = {
  "rewards.getAll": { request: page, response: z.array(reward) },
  "rewards.getById": { request: byId, response: reward },
  "rewards.void": {
    request: voidRewardSchema.omit({ projectId: true }),
    response: rewardVoid,
  },
  // An operator records a grant or a removal by hand.
  "rewards.fulfill": {
    request: fulfillRewardSchema.omit({ projectId: true }),
    response: reward,
  },
  "rewards.revoke": {
    request: fulfillRewardSchema.omit({ projectId: true }),
    response: reward,
  },
  // A page of 100 evaluations or adjustments, newest first.
  "rewards.evaluations": {
    request: page,
    response: z.array(rewardEvaluation),
  },
  "rewards.adjustments": {
    request: page,
    response: z.array(rewardAdjustment),
  },
} satisfies Record<string, ConsoleContract>;

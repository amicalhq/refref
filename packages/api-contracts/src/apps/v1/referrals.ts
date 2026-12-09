import { touchKinds, voidReasonCodes } from "@refref/types";
import { z } from "zod";
import {
  recordedReferralSchema,
  recordReferralInProjectSchema,
  referralVoidSchema,
  voidReferralSchema,
} from "../../v1/referrals";
import {
  byId,
  type ConsoleContract,
  consoleDateSchema as date,
  nullableText,
  page,
  projectRecord,
  text,
} from "./common";

/**
 * A referral: the referrer participant referred the referee participant in
 * a Program. The referrer owns the code of the touch; the
 * referee is the participant of the binding fact, or the one that the
 * tenant recorded.
 */
export const referral = z.object({
  ...projectRecord,
  referrerParticipantId: text,
  refereeParticipantId: text,
  enrollmentId: text,
  programId: text,
  touchId: text,
  // `recorded`: the tenant recorded the referral; it has
  // no binding fact and is bound when it was recorded.
  touchKind: z.enum(touchKinds),
  bindingEventId: nullableText,
  bindingSubscriptionFactId: nullableText,
  bindingOccurredAt: date,
  selectedAt: date,
  policyVersionId: text,
  // The operator void of the referral, or null.
  void: z
    .object({
      voidId: text,
      reasonCode: z.enum(voidReasonCodes),
      reason: text,
      actor: text,
      voidedAt: date,
    })
    .nullable(),
});

export const referralContracts = {
  "referrals.getAll": { request: page, response: z.array(referral) },
  "referrals.getById": { request: byId, response: referral },
  // The operation of POST /v1/referrals.
  "referrals.record": {
    request: recordReferralInProjectSchema,
    response: recordedReferralSchema,
  },
  "referrals.void": {
    request: voidReferralSchema.omit({ projectId: true }),
    response: referralVoidSchema,
  },
} satisfies Record<string, ConsoleContract>;

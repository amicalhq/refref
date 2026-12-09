import {
  referralIdentifierSchema,
  referralInstantSchema,
  touchKinds,
  voidReasonCodes,
} from "@refref/types";
import { z } from "zod";
import { participantRefSchema } from "./participants";
import { rewardNoteSchema } from "./rewards";

const id = referralIdentifierSchema;

/** One line of plain text of at most `max` characters, trimmed. */
export const plainLineSchema = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}]*$/u, "Use one line of plain text.");

/** The note of a recorded referral, such as where the tenant learned it. */
export const recordedReferralNoteSchema = plainLineSchema(500);

/**
 * `POST /v1/referrals`: records a referral that the tenant already knows,
 * for example from a support ticket or a sales call. The referee is named by
 * the tenant's `(kind, externalId)`, and RefRef creates it when it does not
 * know it. The referrer is named the same way, or by its referral code
 * (`refCode`). Exactly one of `referrer` and `refCode`.
 */
const recordFields = {
  programId: id,
  referee: participantRefSchema,
  referrer: participantRefSchema.optional(),
  refCode: id.optional(),
  note: recordedReferralNoteSchema.optional(),
};
const oneReferrer = (body: { referrer?: unknown; refCode?: unknown }) =>
  (body.referrer === undefined) !== (body.refCode === undefined);
const oneReferrerError = {
  message: "Name the referrer or its refCode, not both.",
  path: ["referrer"],
};
export const recordReferralSchema = z
  .strictObject({ projectId: id, ...recordFields })
  .refine(oneReferrer, oneReferrerError);
/** The Console form of the same request: the route names the Project. */
export const recordReferralInProjectSchema = z
  .strictObject(recordFields)
  .refine(oneReferrer, oneReferrerError);

/** A recorded referral. It has no binding fact; it is bound at `boundAt`. */
export const recordedReferralSchema = z.object({
  referralId: z.string(),
  programId: z.string(),
  referrerParticipantId: z.string(),
  refereeParticipantId: z.string(),
  touchId: z.string(),
  touchKind: z.enum(touchKinds),
  boundAt: z.string(),
});

/**
 * `POST /v1/referrals/{referralId}/void`: voids a referral with a reason. The
 * void is final. The referral stays in the history, each of its Rewards is
 * voided, and later facts of the referee get no referral. A retry with the
 * same `operationKey` and facts returns the same void.
 */
export const voidReferralSchema = z.strictObject({
  projectId: id,
  referralId: id,
  operationKey: id,
  reasonCode: z.enum(voidReasonCodes),
  reason: rewardNoteSchema,
});

/** A referral void, with the Rewards that it voided. */
export const referralVoidSchema = z.object({
  voidId: z.string(),
  referralId: z.string(),
  reasonCode: z.enum(voidReasonCodes),
  reason: z.string(),
  actor: z.string(),
  voidedAt: referralInstantSchema,
  rewardIds: z.array(z.string()),
});

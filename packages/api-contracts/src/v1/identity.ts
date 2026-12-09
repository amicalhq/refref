import { referralIdentifierSchema, referralInstantSchema } from "@refref/types";
import { z } from "zod";
import { widgetBrandSchema } from "./brand";
import { participantRefSchema } from "./participants";

const id = referralIdentifierSchema;

/**
 * `POST /v1/capture`: the landing script exchanges the
 * handoff of a referral click for the browser's handle. The handoff is the
 * credential. `handle` is the handle that the browser already holds, if any;
 * an unknown or foreign one counts as absent.
 */
export const captureSchema = z.strictObject({
  handoffToken: z.string().min(1).max(16384),
  handle: id.optional(),
});
/**
 * The Project's app, for the landing script on a phone: the
 * Google Play package and the App Store ID, the switches of the Android
 * redirect and the iOS interstitial, the Project's brand, and the Widget's
 * "Powered by RefRef" rule for the Program of the click.
 */
const captureAppSchema = z.object({
  playPackageName: z.string().nullable(),
  appStoreId: z.string().nullable(),
  androidRedirect: z.boolean(),
  iosInterstitial: z.boolean(),
  brand: widgetBrandSchema,
  showBranding: z.boolean(),
});
/**
 * The handle that the browser keeps in its first-party cookie, and `app` when
 * a store redirect of the Project is on.
 */
export const captureResponseSchema = z.object({
  handle: z.string(),
  app: captureAppSchema.optional(),
});

/**
 * The key of a flow that starts before the account exists,
 * such as a digest of a magic-link token. The call that names an unknown key
 * creates its reference, which expires at `expiresAt`: after the receipt and
 * at most 90 days after it; the default is 24 hours after it. A known key
 * keeps its first expiry.
 */
const referenceSchema = z.strictObject({
  key: id,
  expiresAt: referralInstantSchema.optional(),
});
/**
 * `POST /v1/identify`: the handle of the browser belongs to
 * the participant. A handle is identified once. `observedAt` is the time of
 * the identity moment; the default is the receipt. An `observedAt` up to 5
 * minutes after the receipt, from a caller clock that runs ahead, records the
 * receipt; a later one is `invalid`.
 */
export const identifyParticipantSchema = z.strictObject({
  projectId: id,
  handle: id,
  participant: participantRefSchema,
  observedAt: referralInstantSchema.optional(),
});
/**
 * The handle belongs to the person of a flow that started in its browser:
 * the reference resolves to the participant when the account exists. The
 * click window of the handle ends at `observedAt` or the receipt.
 */
const identifyReferenceSchema = z.strictObject({
  projectId: id,
  handle: id,
  reference: referenceSchema,
  observedAt: referralInstantSchema.optional(),
});
/**
 * The reference resolves once to the participant, which the call creates when
 * the Project does not have it. The handles identified to the reference then
 * belong to the participant.
 */
const resolveReferenceSchema = z.strictObject({
  projectId: id,
  reference: referenceSchema,
  participant: participantRefSchema,
});
/** The body of `POST /v1/identify`: one of its three forms. */
export const identifySchema = z.union([
  identifyParticipantSchema,
  identifyReferenceSchema,
  resolveReferenceSchema,
]);
const bodyKeys = z.looseObject({
  handle: z.unknown().optional(),
  reference: z.unknown().optional(),
});
/**
 * The form of `identifySchema` that a body selects by its keys: a reference
 * with a handle, a reference alone, or else a handle and a participant. A
 * parse with the form reports the fields of that form.
 */
export const identifyMember = (input: unknown) => {
  const keys = bodyKeys.safeParse(input).data;
  if (keys?.reference === undefined) return identifyParticipantSchema;
  return keys.handle === undefined
    ? resolveReferenceSchema
    : identifyReferenceSchema;
};

const referenceResultSchema = z.object({
  key: z.string(),
  expiresAt: referralInstantSchema,
  // Null until the reference resolves.
  resolvedAt: referralInstantSchema.nullable(),
});
const identificationFields = {
  success: z.literal(true),
  identificationId: z.string(),
  handle: z.string(),
  identifiedAt: referralInstantSchema,
};
/**
 * The identification of the handle, to the participant or to the reference,
 * or the resolved reference. A repeated call returns the first result.
 */
export const identifyResponseSchema = z.union([
  z.object({ ...identificationFields, participantId: z.string() }),
  z.object({ ...identificationFields, reference: referenceResultSchema }),
  z.object({
    success: z.literal(true),
    reference: referenceResultSchema,
    participantId: z.string(),
  }),
]);

export type CaptureInput = z.infer<typeof captureSchema>;

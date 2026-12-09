import {
  referralIdentifierSchema,
  referralInstantSchema,
  widgetConfigSchema,
  widgetScopes,
} from "@refref/types";
import { z } from "zod";
import { widgetBrandSchema } from "./brand";
import { participantEmailSchema, participantKindSchema } from "./participants";
import { programOfferSchema } from "./program-offer";

const widgetIdentityFields = {
  // The Project of the token's Program.
  projectId: z.string().min(1),
  participantId: z.string().min(1),
  // `url` is null for a Program without a landing page, which shares the
  // code instead of a link.
  referralLinks: z.array(
    z.object({
      refCodeId: z.string(),
      refCode: z.string(),
      url: z.string().nullable(),
    }),
  ),
};
/**
 * The offer of the Program shown: the terms in force of the rules that
 * credit the participant (`referrer`) and of those that credit the people
 * it refers (`referee`). Data, not sentences: the Widget writes the text.
 */
export const widgetOfferSchema = z.object({
  referrer: z.array(programOfferSchema),
  referee: z.array(programOfferSchema),
});
export type WidgetOffer = z.output<typeof widgetOfferSchema>;

/**
 * The newest Reward of the participant in the Program that is not voided,
 * or null. The Widget shows a dot on the launcher when it is newer than the
 * newest Reward that the participant saw.
 */
const latestRewardAt = referralInstantSchema.nullable();

/**
 * `enrolled` shows the referral Program of the token.
 * `not_enrolled` has no open enrollment in that Program while it is active;
 * its `history` is that Program when the participant was enrolled in it, so
 * the Widget can still show its Rewards tab, or else null.
 */
export const widgetInitResponseSchema = z.discriminatedUnion("status", [
  z.object({
    ...widgetIdentityFields,
    status: z.literal("enrolled"),
    enrollmentId: z.string(),
    programId: z.string(),
    // The Program's Widget settings, with the participant's link and code.
    widgetConfig: widgetConfigSchema,
    // The Project's brand: name, logos, icon, and color.
    brand: widgetBrandSchema,
    // Whether the Widget shows the "Powered by RefRef" mark.
    showBranding: z.boolean(),
    offer: widgetOfferSchema,
    latestRewardAt,
  }),
  z.object({
    ...widgetIdentityFields,
    status: z.literal("not_enrolled"),
    referralLinks: widgetIdentityFields.referralLinks.max(0),
    history: z
      .object({
        programId: z.string(),
        widgetConfig: widgetConfigSchema,
        brand: widgetBrandSchema,
        showBranding: z.boolean(),
        latestRewardAt,
      })
      .nullable(),
  }),
]);

/**
 * The `scope` claim of a Widget JWT: one or more distinct `widgetScopes`,
 * separated by one space, for example `"widget:read"`. An
 * unknown scope, an empty item, or a scope that appears twice refuses the
 * token. The parsed value is the list of scopes.
 */
const widgetScopeClaimSchema = z
  .string()
  .transform((scope) => scope.split(" "))
  .pipe(
    z
      .array(z.enum(widgetScopes))
      .max(widgetScopes.length)
      .refine((scopes) => new Set(scopes).size === scopes.length, {
        message: "Each scope appears once.",
      }),
  );

/**
 * The claims of the Widget JWT that the tenant backend signs. `sub` is the
 * external ID of the participant and `participantKind` its kind. `programId` is
 * the referral Program of the Widget; its Project
 * gives the signing secret, and a Widget request names no Project and no
 * Program. Widget init resolves that participant or creates
 * it, and the init response gives its `participantId`. The token names no
 * actor. Each Widget route needs one scope of `scope`: init and the referral
 * and Reward reads need `widget:read`. The optional `email` is the contact
 * email of the participant, which init stores.
 */
export const jwtPayloadSchema = z
  .object({
    sub: referralIdentifierSchema,
    participantKind: participantKindSchema,
    programId: referralIdentifierSchema,
    aud: z.literal("refref-widget"),
    scope: widgetScopeClaimSchema,
    email: participantEmailSchema.optional(),
    iat: z.number().int(),
    exp: z.number().int(),
  })
  .refine((value) => value.exp > value.iat);
export type JwtPayloadType = z.infer<typeof jwtPayloadSchema>;

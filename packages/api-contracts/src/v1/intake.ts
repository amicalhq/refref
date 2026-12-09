import {
  commencementPhases,
  eventTypeSchema,
  isDerivedPurchaseKey,
  isDerivedSignupKey,
  minorUnitsSchema,
  referralCurrencySchema,
  referralFactKeySchema,
  referralIdentifierSchema,
  referralInstantSchema,
  resourceTypes,
  subscriptionFactKinds,
} from "@refref/types";
import { z } from "zod";
import { actorRefSchema, participantRefSchema } from "./participants";

const id = referralIdentifierSchema;
const instant = referralInstantSchema;
const jsonObject = z.record(z.string(), z.json());
const resourceType = z.enum(resourceTypes);

/**
 * A body names no source namespace: the API puts the fact in the Project's
 * API source.
 */
const factFields = {
  projectId: id,
  sourceDeliveryId: id.optional(),
  // Intake resolves the participant of the fact and the actor, or creates them.
  participant: participantRefSchema,
  actor: actorRefSchema.optional(),
};
/**
 * The handle of the browser where the account was created,
 * only on a signup: sales carry no browser data. Intake identifies the
 * handle to the participant of the signup before it accepts the Event; it is
 * not part of the facts. The value comes from a browser-writable cookie, so
 * any string up to the cookie size is accepted: a value that is not a handle
 * identifies nothing and never fails the Event.
 */
const identifyField = {
  identify: z.strictObject({ handle: z.string().max(4096) }).optional(),
};
/**
 * The one referral code that the referee entered, for example at signup, at
 * checkout, or in a demo booking. Any Event can
 * carry one, so a tenant-defined qualifying type can create a referral from a
 * code. It is part of the facts. Intake records a code touch when it is a code
 * of the Project whose owner was enrolled in the code's Program when the fact
 * occurred, and ignores it otherwise. An eligible code wins over every click.
 */
const refCodeField = { refCode: id.optional() };
/** A tenant key cannot take the form of a key that intake derives. */
const derivedKeyIssues = (
  sourceEventId: string | undefined,
  ctx: z.RefinementCtx,
) => {
  if (sourceEventId === undefined) return;
  if (isDerivedPurchaseKey(sourceEventId))
    ctx.addIssue({
      code: "custom",
      path: ["sourceEventId"],
      message: "Only a purchase uses a derived invoice or order key",
    });
  if (isDerivedSignupKey(sourceEventId))
    ctx.addIssue({
      code: "custom",
      path: ["sourceEventId"],
      message: "Only a signup without sourceEventId uses a derived signup key",
    });
};

export const purchaseFactsSchema = z
  .strictObject({
    resourceType,
    externalResourceId: id,
    sourceOrderIndex: z.int().positive().safe().optional(),
    externalSubscriptionId: id.optional(),
    externalProviderSubscriptionId: id.optional(),
    paidAt: instant,
    currency: referralCurrencySchema,
    currencyExponent: z.int().min(0).max(6),
    paidAmountMinor: minorUnitsSchema,
    taxMinor: minorUnitsSchema,
    commissionableAmountMinor: minorUnitsSchema,
  })
  .superRefine((value, ctx) => {
    const amounts = [
      value.paidAmountMinor,
      value.taxMinor,
      value.commissionableAmountMinor,
    ];
    if (amounts.some((amount) => !minorUnitsSchema.safeParse(amount).success))
      return;
    const paid = BigInt(value.paidAmountMinor);
    const tax = BigInt(value.taxMinor);
    const base = BigInt(value.commissionableAmountMinor);
    if (tax > paid || base > paid - tax) {
      ctx.addIssue({
        code: "custom",
        path: ["commissionableAmountMinor"],
        message: "Commissionable revenue must fit paid revenue excluding tax",
      });
    }
    if (value.externalProviderSubscriptionId && !value.externalSubscriptionId) {
      ctx.addIssue({
        code: "custom",
        path: ["externalSubscriptionId"],
        message:
          "A provider subscription requires its canonical Subscription ID",
      });
    }
  });

/**
 * The Event key is derived from the purchase, and its time is `paidAt`.
 * `type` is part of the fact identity.
 */
const purchaseEventSchema = z.strictObject({
  ...factFields,
  ...refCodeField,
  type: z.literal("purchase"),
  purchase: purchaseFactsSchema,
});
/**
 * A participant has one signup, so its key and time are optional: the
 * default key is derived from the participant, and the default time is the
 * receipt.
 */
const signupEventSchema = z
  .strictObject({
    ...factFields,
    ...identifyField,
    ...refCodeField,
    type: z.literal("signup"),
    occurredAt: instant.optional(),
    sourceEventId: id.optional(),
  })
  .superRefine((value, ctx) => derivedKeyIssues(value.sourceEventId, ctx));
/** A tenant-defined `custom_` type. */
const commonEventSchema = z
  .strictObject({
    ...factFields,
    ...refCodeField,
    type: eventTypeSchema,
    occurredAt: instant,
    sourceEventId: id,
  })
  .superRefine((value, ctx) => {
    if (value.type === "purchase")
      ctx.addIssue({
        code: "custom",
        path: ["purchase"],
        message: "A purchase Event sends its economic facts in purchase",
      });
    if (value.type === "signup")
      ctx.addIssue({
        code: "custom",
        path: ["type"],
        message: "A signup Event uses the signup fields",
      });
    derivedKeyIssues(value.sourceEventId, ctx);
  });
/**
 * The body of `POST /v1/track/events`: a purchase, a signup, or a
 * tenant-defined type.
 */
export const eventIntakeSchema = z.union([
  purchaseEventSchema,
  signupEventSchema,
  commonEventSchema,
]);
const eventType = z.looseObject({ type: z.string() });
/**
 * The member of `eventIntakeSchema` that a body selects by its `type`. A
 * parse with the member reports the fields of that member; a parse with the
 * union would report the issues of every member.
 */
export const eventIntakeMember = (input: unknown) => {
  const type = eventType.safeParse(input).data?.type;
  return type === "purchase"
    ? purchaseEventSchema
    : type === "signup"
      ? signupEventSchema
      : commonEventSchema;
};

const subscriptionFields = {
  ...factFields,
  occurredAt: instant,
  externalSubscriptionId: id,
  externalProviderSubscriptionId: id.optional(),
};
/** The fact key is `commencementSourceFactId(externalSubscriptionId)`. */
const subscriptionStartedSchema = z.strictObject({
  ...subscriptionFields,
  kind: z.literal("subscription.started"),
  commencementPhase: z.enum(commencementPhases),
});
const subscriptionStatusSchema = z.strictObject({
  ...subscriptionFields,
  sourceFactId: referralFactKeySchema,
  kind: z
    .enum(subscriptionFactKinds)
    .exclude(["subscription.started", "subscription.resource_mapped"]),
});
const subscriptionResourceMappedSchema = z.strictObject({
  ...subscriptionFields,
  sourceFactId: referralFactKeySchema,
  kind: z.literal("subscription.resource_mapped"),
  externalProviderSubscriptionId: id,
  // The predecessor resource is in the same source.
  predecessorExternalProviderSubscriptionId: id,
  continuityEvidence: jsonObject,
});

export const subscriptionFactIntakeSchema = z.discriminatedUnion("kind", [
  subscriptionStartedSchema,
  subscriptionStatusSchema,
  subscriptionResourceMappedSchema,
]);

const paidHistoryPurchaseKeySchema = z.strictObject({
  resourceType,
  externalResourceId: id,
});
/**
 * It only resolves the participant: an unknown participant fails. The proof
 * covers the purchases of the participant from every source of the Project,
 * and a key names a purchase by its resource.
 */
export const paidHistoryEvidenceIntakeSchema = z
  .strictObject({
    projectId: id,
    sourceEvidenceId: id,
    participant: participantRefSchema,
    supersedesEvidenceId: id.optional(),
    coverage: z.strictObject({
      from: instant,
      through: instant,
      complete: z.boolean(),
      purchaseKeys: z.array(paidHistoryPurchaseKeySchema).max(10000),
    }),
    sourceSnapshot: jsonObject.refine(
      (value) => Object.keys(value).length > 0,
      "Retain the source verification snapshot",
    ),
  })
  .superRefine((value, ctx) => {
    const coverage = value.coverage;
    if (Date.parse(coverage.from) > Date.parse(coverage.through)) {
      ctx.addIssue({
        code: "custom",
        path: ["coverage", "through"],
        message: "Coverage must end at or after its start",
      });
    }
    const keys = new Set<string>();
    coverage.purchaseKeys.forEach((key, index) => {
      const identity = JSON.stringify([
        key.resourceType,
        key.externalResourceId,
      ]);
      if (keys.has(identity)) {
        ctx.addIssue({
          code: "custom",
          path: ["coverage", "purchaseKeys", index],
          message: "Purchase keys must be unique",
        });
      }
      keys.add(identity);
    });
  });

/** Fields that clients of POST /v1/track/events rely on. */
export const trackResponseSchema = z.object({
  success: z.literal(true),
  eventId: z.string(),
  participantId: z.string(),
  // Present only when the request had `identify`: whether the handle is now
  // identified to the participant of the Event.
  identified: z.boolean().optional(),
});

export type EventIntake = z.infer<typeof eventIntakeSchema>;
export type PurchaseEventIntake = z.infer<typeof purchaseEventSchema>;
export type SignupEventIntake = z.infer<typeof signupEventSchema>;
export type CommonEventIntake = z.infer<typeof commonEventSchema>;
export type SubscriptionFactIntake = z.infer<
  typeof subscriptionFactIntakeSchema
>;
export type PaidHistoryEvidenceIntake = z.infer<
  typeof paidHistoryEvidenceIntakeSchema
>;

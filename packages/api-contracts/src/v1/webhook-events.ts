import {
  attributionOutcomes,
  attributionReasons,
  minorUnitsSchema,
  projectEnvironments,
  referralCurrencySchema,
  referralIdentifierSchema,
  referralInstantSchema,
  resourceTypes,
  touchKinds,
  voidReasonCodes,
  webhookApiVersions,
  webhookEventTypes,
  type WebhookEventType,
} from "@refref/types";
import { z } from "zod";
import {
  participantSummarySchema,
  publicRewardSchema,
} from "./reward-delivery";

const id = z.string();
const instant = referralInstantSchema;
const participant = participantSummarySchema;
const reward = z.object({ reward: publicRewardSchema });
/**
 * The `data` of each webhook event type. An event carries the
 * object as its fact left it. Inside one `apiVersion`, fields are only added.
 */
export const webhookEventDataSchemas = {
  "participant.created": z.object({ participant }),
  "referral.created": z.object({
    referral: z.object({
      id,
      programId: id,
      referrer: participant,
      referee: participant,
      // How RefRef learned the referral: a link `click`, a `code` on the
      // binding fact, or a referral that you `recorded` (POST /v1/referrals).
      touchKind: z.enum(touchKinds),
      // The Event or the Subscription fact that bound the referral. A
      // recorded referral has neither; it is bound when it is recorded.
      bindingEventId: id.nullable(),
      bindingSubscriptionFactId: id.nullable(),
      boundAt: instant,
    }),
  }),
  "referral.voided": z.object({
    referral: z.object({
      id,
      programId: id,
      referrer: participant,
      referee: participant,
    }),
    void: z.object({
      id,
      reasonCode: z.enum(voidReasonCodes),
      reason: z.string(),
      voidedAt: instant,
    }),
    // The Rewards of the referral that the void voided. Each also gets a
    // `reward.voided` event.
    rewardIds: z.array(id),
  }),
  "event.recorded": z.object({
    event: z.object({
      id,
      type: z.string(),
      participant,
      actor: participant.nullable(),
      sourceEventId: id,
      occurredAt: instant,
      purchase: z
        .object({
          resourceType: z.enum(resourceTypes),
          externalResourceId: id,
          currency: referralCurrencySchema,
          currencyExponent: z.int(),
          paidAmountMinor: minorUnitsSchema,
          taxMinor: minorUnitsSchema,
          commissionableAmountMinor: minorUnitsSchema,
        })
        .nullable(),
    }),
    // Every Event gets a decision, of every type.
    attribution: z.object({
      outcome: z.enum(attributionOutcomes),
      reason: z.enum(attributionReasons),
      referralId: id.nullable(),
      programId: id.nullable(),
      referrer: participant.nullable(),
    }),
  }),
  "reward.earned": reward,
  "reward.voided": reward,
  "reward.fulfilled": reward,
  "reward.revoked": reward,
} satisfies Record<WebhookEventType, z.ZodObject>;

export type WebhookEventData<T extends WebhookEventType> = z.output<
  (typeof webhookEventDataSchemas)[T]
>;

const envelope = <T extends WebhookEventType>(type: T) =>
  z.object({
    // The same for every delivery of the event: deduplicate on it.
    id,
    type: z.literal(type),
    apiVersion: z.enum(webhookApiVersions),
    occurredAt: instant,
    projectId: id,
    environment: z.enum(projectEnvironments),
    data: webhookEventDataSchemas[type],
  });

/** What each type tells, for the API documentation and the Console. */
export const webhookEventDescriptions: Record<WebhookEventType, string> = {
  "participant.created":
    "RefRef created a participant: a trusted call or a Widget token named one that the Project did not have.",
  "referral.created":
    "RefRef bound a referral: attribution found a referrer for the referee of an Event or a Subscription, or you recorded the referral.",
  "referral.voided":
    "An operator voided a referral. Its Rewards are voided, and later Events of the referee get no referral.",
  "event.recorded": "RefRef recorded an Event with its attribution decision.",
  "reward.earned": "A participant earned a Reward.",
  "reward.voided": "An operator voided a Reward.",
  "reward.fulfilled":
    "A Reward was fulfilled: your product, the Console, or a webhook answer recorded its delivery.",
  "reward.revoked": "Your product took back a voided Reward that it granted.",
};

/** Each type's envelope, as the API documentation publishes it. */
export const webhookEventSchemas = Object.fromEntries(
  webhookEventTypes.map((type) => [type, envelope(type)]),
) as { [T in WebhookEventType]: ReturnType<typeof envelope<T>> };

/**
 * One webhook event, as the feed lists it and a webhook delivers it:
 * `{ id, type, apiVersion, occurredAt, data }`,
 * with the Project and its environment.
 */
export const webhookEventSchema = z.discriminatedUnion("type", [
  webhookEventSchemas["participant.created"],
  webhookEventSchemas["referral.created"],
  webhookEventSchemas["referral.voided"],
  webhookEventSchemas["event.recorded"],
  webhookEventSchemas["reward.earned"],
  webhookEventSchemas["reward.voided"],
  webhookEventSchemas["reward.fulfilled"],
  webhookEventSchemas["reward.revoked"],
]);
export type WebhookEvent = z.infer<typeof webhookEventSchema>;

/** The event feed. `after` is the `next` of a page. */
export const listWebhookEventsSchema = z.strictObject({
  projectId: referralIdentifierSchema,
  after: z.string().min(1).max(1024).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

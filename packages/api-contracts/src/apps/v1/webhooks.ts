import {
  webhookApiVersions,
  webhookDeliveryStates,
  webhookEventTypes,
  webhookFulfillmentModes,
} from "@refref/types";
import { z } from "zod";
import {
  createWebhookEndpointSchema,
  webhookDescriptionSchema,
  webhookEventTypesSchema,
  webhookUrlSchema,
} from "../../v1/webhook-endpoints";
import {
  type ConsoleContract,
  consoleDateSchema as date,
  count,
  id,
  noInput,
  nullableText,
  page,
  projectRecord,
  text,
} from "./common";

export const updateWebhookEndpointSchema = z.strictObject({
  projectId: id,
  endpointId: id,
  url: webhookUrlSchema.optional(),
  description: webhookDescriptionSchema.optional(),
  eventTypes: webhookEventTypesSchema.optional(),
  fulfillmentMode: z.enum(webhookFulfillmentModes).optional(),
  enabled: z.boolean().optional(),
});

/** A webhook endpoint. The secret shows only at creation and rotation. */
const endpoint = z.object({
  ...projectRecord,
  url: text,
  description: nullableText,
  eventTypes: z.array(z.enum(webhookEventTypes)),
  apiVersion: z.enum(webhookApiVersions),
  fulfillmentMode: z.enum(webhookFulfillmentModes),
  enabled: z.boolean(),
});
const endpointWithSecret = endpoint.extend({ secret: text });

const delivery = z.object({
  ...projectRecord,
  endpointId: text,
  eventId: text,
  eventType: z.enum(webhookEventTypes),
  // The object that the event is about: a participant, a referral, an
  // Event, or a Reward.
  subjectId: text,
  state: z.enum(webhookDeliveryStates),
  attemptCount: count,
  nextAttemptAt: date,
  lastAttemptAt: date.nullable(),
  lastStatusCode: z.int().nullable(),
  lastError: nullableText,
});

/** One POST of a delivery to its endpoint. */
const attempt = z.object({
  id: text,
  deliveryId: text,
  attemptedAt: date,
  durationMs: count,
  statusCode: z.int().nullable(),
  error: nullableText,
});

const byEndpoint = z.strictObject({ endpointId: id });

export const webhookContracts = {
  "webhooks.getAll": {
    request: noInput,
    response: z.array(endpoint),
  },
  "webhooks.create": {
    request: createWebhookEndpointSchema.omit({ projectId: true }),
    response: endpointWithSecret,
  },
  "webhooks.update": {
    request: updateWebhookEndpointSchema.omit({ projectId: true }),
    response: endpoint,
  },
  "webhooks.remove": { request: byEndpoint, response: z.object({ id: text }) },
  "webhooks.rotateSecret": {
    request: byEndpoint,
    response: endpointWithSecret,
  },
  // A signed sample event of the type, sent at once and not stored.
  "webhooks.sendTest": {
    request: byEndpoint.extend({ eventType: z.enum(webhookEventTypes) }),
    response: z.object({
      ok: z.boolean(),
      statusCode: z.int().nullable(),
      error: nullableText,
    }),
  },
  // The 50 newest deliveries after `offset`, of one endpoint or all.
  "webhooks.deliveries": {
    request: page.extend({
      endpointId: id.optional(),
      state: z.enum(webhookDeliveryStates).optional(),
    }),
    response: z.array(delivery),
  },
  // The attempts of one delivery, newest first.
  "webhooks.attempts": {
    request: z.strictObject({ deliveryId: id }),
    response: z.array(attempt),
  },
  // Replays a delivery: it starts again with a new retry window.
  "webhooks.resend": {
    request: z.strictObject({ deliveryId: id }),
    response: delivery,
  },
} satisfies Record<string, ConsoleContract>;

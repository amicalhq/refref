import {
  referralIdentifierSchema,
  referralInstantSchema,
  webhookApiVersions,
  webhookEventTypes,
  webhookFulfillmentModes,
} from "@refref/types";
import { z } from "zod";

/**
 * The URL of a webhook endpoint. Core also refuses a URL whose host resolves
 * to a private address, unless its configuration allows it.
 */
export const webhookUrlSchema = z.url({ protocol: /^https?$/ }).max(2048);
export const webhookDescriptionSchema = z.string().max(200).nullable();
export const webhookEventTypesSchema = z
  .array(z.enum(webhookEventTypes))
  .min(1);

/**
 * A new webhook endpoint. It keeps the current
 * `apiVersion`. An automation app subscribes with it and unsubscribes by
 * deleting the endpoint.
 */
export const createWebhookEndpointSchema = z.strictObject({
  projectId: referralIdentifierSchema,
  url: webhookUrlSchema,
  description: webhookDescriptionSchema.optional(),
  eventTypes: webhookEventTypesSchema.default([...webhookEventTypes]),
  fulfillmentMode: z.enum(webhookFulfillmentModes).default("on_delivery"),
});

export const listWebhookEndpointsSchema = z.strictObject({
  projectId: referralIdentifierSchema,
});

export const deleteWebhookEndpointSchema = z.strictObject({
  projectId: referralIdentifierSchema,
  endpointId: referralIdentifierSchema,
});

/** A webhook endpoint as `/v1` gives it; the secret shows only at creation. */
export const publicWebhookEndpointSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  url: z.string(),
  description: z.string().nullable(),
  eventTypes: z.array(z.enum(webhookEventTypes)),
  apiVersion: z.enum(webhookApiVersions),
  fulfillmentMode: z.enum(webhookFulfillmentModes),
  enabled: z.boolean(),
  createdAt: referralInstantSchema,
});
export type PublicWebhookEndpoint = z.infer<typeof publicWebhookEndpointSchema>;

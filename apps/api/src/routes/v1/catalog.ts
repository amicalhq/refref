import type { FastifyInstance } from "fastify";
import { Effect } from "effect";
import { z } from "zod";
import { apiErrorDetails } from "@refref/api-contracts";
import {
  catalogOperations,
  runCatalogOperation,
  type WebhookTransport,
} from "@refref/referral";
import { sendV1Error } from "@refref/utils";
import { runReferralEffect } from "../../services/referral-service.js";
import {
  keyPrincipal,
  requireKeyPermission,
} from "../../services/key-permission.js";

/**
 * The management operations of `/v1`, one route for each
 * catalog operation. The input is the query string of a
 * GET or DELETE request, or the JSON body of another request, with the path
 * fields; `projectId` names the Project. A key needs the permission of the
 * operation and reaches only its Projects. A write applies at once.
 */
const fieldsSchema = z.record(z.string(), z.unknown());

export default async function catalogRoutes(
  fastify: FastifyInstance,
  options: { webhookTransport: WebhookTransport },
) {
  for (const operation of catalogOperations) {
    const { api, permissions = [] } = operation;
    const bodyless = api.method === "GET" || api.method === "DELETE";
    fastify.route<{ Params: Record<string, string> }>({
      method: api.method,
      url: api.path,
      preHandler: [
        fastify.authenticateApiKey,
        ...permissions.map((needed) => requireKeyPermission(...needed)),
      ],
      handler: async (request, reply) => {
        if (!request.apiKey)
          return sendV1Error(reply, "AUTH_REQUIRED", "API key required.");
        const fields = fieldsSchema.safeParse(
          (bodyless ? request.query : request.body) ?? {},
        );
        if (!fields.success)
          return sendV1Error(
            reply,
            "VALIDATION_ERROR",
            bodyless ? "Invalid query." : "Invalid request body.",
            { details: apiErrorDetails(fields.error) },
          );
        const outcome = await runReferralEffect(
          request,
          reply,
          runCatalogOperation(
            operation,
            keyPrincipal(request.apiKey),
            { ...fields.data, ...request.params },
            { webhookTransport: options.webhookTransport },
          ).pipe(Effect.map((value) => ({ value }))),
        );
        if (!outcome) return reply;
        const { value } = outcome;
        return reply.send(
          api.result === "spread" &&
            typeof value === "object" &&
            value !== null &&
            !Array.isArray(value)
            ? { ...value, success: true }
            : { success: true, data: value },
        );
      },
    });
  }
}

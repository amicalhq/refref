import type { FastifyReply, FastifyRequest } from "fastify";
import type { KeyPermission } from "@refref/referral";
import { apiKeyAllows } from "@refref/types";
import { sendV1Error } from "@refref/utils";

/**
 * A preHandler that refuses a key without the permission of the route. It
 * runs after `authenticateApiKey`.
 */
export function requireKeyPermission(...[resource, action]: KeyPermission) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (
      request.apiKey &&
      !apiKeyAllows(request.apiKey.permissions, resource, action)
    )
      return sendV1Error(
        reply,
        "FORBIDDEN",
        `This API key does not have the ${resource}:${action} permission.`,
      );
  };
}

/** The `/v1` principal of the authenticated key. */
export function keyPrincipal(apiKey: NonNullable<FastifyRequest["apiKey"]>) {
  return {
    workspaceId: apiKey.workspaceId,
    kind: "api_key" as const,
    id: apiKey.id,
    environment: apiKey.environment,
    ...(apiKey.projectIds && { projectIds: apiKey.projectIds }),
  };
}

import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import fp from "fastify-plugin";
import { apiKeyEnvironment, getAuth, type AuthConfig } from "@refref/auth";
import {
  apiKeyAccess,
  type ApiKeyPermissions,
  type ProjectEnvironment,
} from "@refref/types";
import { sendV1Error } from "@refref/utils";

declare module "fastify" {
  interface FastifyRequest {
    apiKey?: {
      id: string;
      workspaceId: string;
      /** The key reaches only the Projects of this environment. */
      environment: ProjectEnvironment;
      /** The Projects of the key; absent is every Project of its environment. */
      projectIds?: readonly string[];
      /** What the key may do. */
      permissions: ApiKeyPermissions;
    };
  }

  interface FastifyInstance {
    authenticateApiKey: (
      request: FastifyRequest,
      reply: FastifyReply,
    ) => Promise<void>;
  }
}

/**
 * API key verification: the one Better Auth configuration of
 * core, with no `/api/auth/*` handler. The plugin calls only
 * `auth.api.verifyApiKey`, which checks the key hash.
 */
const betterAuthPlugin = fp(
  async (fastify: FastifyInstance, opts: { config: AuthConfig }) => {
    const auth = getAuth(opts.config);

    if (!fastify.hasRequestDecorator("apiKey")) {
      fastify.decorateRequest("apiKey", undefined);
    }

    // Create a reusable authentication hook
    fastify.decorate(
      "authenticateApiKey",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const apiKeyHeader = request.headers["x-api-key"] as string | undefined;

        if (!apiKeyHeader) {
          return sendV1Error(
            reply,
            "AUTH_REQUIRED",
            "API key required. Provide X-Api-Key header.",
          );
        }

        try {
          // Better Auth checks the key hash, enabled flag, and expiry.
          const result = await auth.api.verifyApiKey({
            body: {
              key: apiKeyHeader,
            },
          });

          // The key's configuration is its environment (@refref/auth).
          const environment = apiKeyEnvironment(result.key?.configId);
          if (!result.valid || !result.key || !environment) {
            return sendV1Error(reply, "AUTH_REQUIRED", "Invalid API key");
          }
          // A key made before scoped keys has no permissions.
          const access = apiKeyAccess(result.key.permissions);
          if (!access) {
            return sendV1Error(
              reply,
              "AUTH_REQUIRED",
              "This API key has no permissions. Create a new key in the Console.",
            );
          }

          // Keys are Workspace-owned: referenceId is the Workspace ID,
          // and its foreign key guarantees that the Workspace exists.
          request.apiKey = {
            id: result.key.id,
            workspaceId: result.key.referenceId,
            environment,
            ...access,
          };
        } catch (error) {
          request.log.error({ error }, "API key verification error");
          return sendV1Error(reply, "AUTH_REQUIRED", "Invalid API key");
        }
      },
    );
  },
  {
    name: "better-auth-plugin",
    dependencies: ["coredb-plugin"], // Ensure coredb is loaded first
  },
);

export default betterAuthPlugin;

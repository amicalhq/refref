import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import fp from "fastify-plugin";
import { eq } from "drizzle-orm";
import { decodeJwt, jwtVerify, errors } from "jose";
import {
  jwtPayloadSchema,
  type JwtPayloadType,
  type ParticipantRef,
} from "@refref/api-contracts/v1";
import { schema } from "@refref/coredb";
import type { WidgetScope } from "@refref/types";
import { sendV1Error } from "@refref/utils";

declare module "fastify" {
  interface FastifyRequest {
    /**
     * The Widget JWT claims, with the Project and the Workspace of the
     * token's Program. `scope` is the list of the scopes of the token.
     */
    user?: JwtPayloadType & { projectId: string; workspaceId: string };
  }

  interface FastifyInstance {
    /**
     * The preHandler of a Widget route. It verifies the Widget JWT (401
     * AUTH_REQUIRED), then refuses a token without `scope` (403 FORBIDDEN)
     * before the route reads its request. Each Widget route names its scope;
     * every route needs `widget:read`.
     */
    authenticateWidget: (
      scope: WidgetScope,
    ) => (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
  }
}

/**
 * The claims of the Widget JWT of the request, verified with the secret of
 * the Project of its Program, with that Project and its
 * Workspace. A refused token gets 401 AUTH_REQUIRED, and the function gives
 * undefined. It never returns the reply: a reply is thenable, so awaiting it
 * would give undefined.
 */
async function widgetTokenUser(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyRequest["user"]> {
  const refuse = (message: string) => {
    sendV1Error(reply, "AUTH_REQUIRED", message);
    return undefined;
  };
  const reject = (reason: string, message: string, programId?: string) => {
    request.log.warn(
      { event: "widget.auth_rejected", reason, programId },
      "Widget authentication rejected",
    );
    return refuse(message);
  };
  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer "))
    return reject(
      "missing_authorization",
      "Missing or invalid authorization header. Use: Authorization: Bearer <token>",
    );
  const token = authHeader.split(" ")[1];
  if (!token)
    return reject("missing_token", "Invalid authorization header format");

  try {
    // First decode the JWT without verification to get its Program.
    const payload = decodeJwt(token);
    const parsedPayload = jwtPayloadSchema.safeParse(payload);

    if (!parsedPayload.success) {
      return reject("invalid_payload", "Invalid token payload");
    }

    const { programId } = parsedPayload.data;

    // The secret of the Project of the Program, with its Workspace.
    const [secret] = await request.db
      .select({
        clientSecret: schema.projectSecrets.clientSecret,
        projectId: schema.project.id,
        workspaceId: schema.project.workspaceId,
      })
      .from(schema.program)
      .innerJoin(
        schema.project,
        eq(schema.project.id, schema.program.projectId),
      )
      .leftJoin(
        schema.projectSecrets,
        eq(schema.projectSecrets.projectId, schema.project.id),
      )
      .where(eq(schema.program.id, programId))
      .limit(1);

    if (!secret) {
      return reject(
        "unknown_program",
        "Invalid program or project not configured",
        programId,
      );
    }

    if (!secret.clientSecret) {
      request.log.error(
        {
          programId,
          projectId: secret.projectId,
          workspaceId: secret.workspaceId,
        },
        "Project secret not found",
      );
      return refuse("Invalid program or project not configured");
    }

    // Verify the JWT with the secret of the Program's Project.
    const { payload: verifiedPayload } = await jwtVerify(
      token,
      new TextEncoder().encode(secret.clientSecret),
      {
        algorithms: ["HS256"],
        typ: "refref-widget+jwt",
        audience: "refref-widget",
        maxTokenAge: "3h",
        requiredClaims: ["sub", "iat", "exp", "aud"],
      },
    );

    const validatedPayload = jwtPayloadSchema.parse(verifiedPayload);

    if (validatedPayload.exp - validatedPayload.iat > 3 * 60 * 60)
      return reject("token_lifetime", "Invalid or expired token");

    return {
      ...validatedPayload,
      projectId: secret.projectId,
      workspaceId: secret.workspaceId,
    };
  } catch (error) {
    if (
      error instanceof errors.JWTInvalid ||
      error instanceof errors.JWSInvalid ||
      error instanceof errors.JWTExpired ||
      error instanceof errors.JWTClaimValidationFailed ||
      error instanceof errors.JWSSignatureVerificationFailed ||
      error instanceof errors.JOSENotSupported ||
      error instanceof errors.JOSEAlgNotAllowed
    ) {
      return reject(error.code, "Invalid or expired token");
    }
    request.log.error({ err: error }, "Widget authentication failed");
    return refuse("Invalid or expired token");
  }
}

/** Widget JWT authentication for Fastify: `authenticateWidget(scope)`. */
const jwtAuthPlugin = fp(
  async (fastify: FastifyInstance) => {
    fastify.decorateRequest("user", undefined);
    fastify.decorate(
      "authenticateWidget",
      (scope: WidgetScope) =>
        async (request: FastifyRequest, reply: FastifyReply) => {
          const user = await widgetTokenUser(request, reply);
          if (!user) return reply;
          request.user = user;
          if (!user.scope.includes(scope))
            return sendV1Error(
              reply,
              "FORBIDDEN",
              `The Widget token does not have the ${scope} scope.`,
            );
        },
    );
  },
  {
    name: "jwt-auth-plugin",
    dependencies: ["coredb-plugin"],
  },
);

export default jwtAuthPlugin;

/**
 * The Workspace, the Project, the Program, and the participant of the Widget
 * JWT; without a verified token it sends the error and gives undefined. A
 * request never names the participant, the Project, or the
 * Program.
 */
export function tokenParticipant(
  request: FastifyRequest,
  reply: FastifyReply,
):
  | {
      workspaceId: string;
      projectId: string;
      programId: string;
      participant: ParticipantRef;
    }
  | undefined {
  if (!request.user) {
    sendV1Error(reply, "AUTH_REQUIRED", "Authentication required");
    return undefined;
  }
  return {
    workspaceId: request.user.workspaceId,
    projectId: request.user.projectId,
    programId: request.user.programId,
    participant: {
      kind: request.user.participantKind,
      externalId: request.user.sub,
    },
  };
}

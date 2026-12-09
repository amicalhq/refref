import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  projectAccess,
  sendAccessError,
} from "../../services/authorization.js";
import {
  runReferralService,
  type ReferralService,
} from "../../services/referral-service.js";
import { apiErrorDetails } from "@refref/api-contracts";
import {
  publishAttributionPolicy,
  intakePurchaseAdjustment,
  identifyHandle,
  intakeEvent,
  intakeSubscriptionFact,
  submitPaidHistory,
  fulfillReward,
  listWebhookEvents,
  revokeReward,
  upsertParticipant,
  rekeyParticipant,
  type KeyPermission,
} from "@refref/referral";
import { sendV1Error } from "@refref/utils";
import {
  keyPrincipal,
  requireKeyPermission,
} from "../../services/key-permission.js";

/**
 * The canonical /v1 operations. A body names each participant by the
 * tenant's `{ kind, externalId }`; the intake, identification, enrollment,
 * code, link, and registration services resolve it or create it. The
 * registration (`PUT /participants`) also writes its name and email, and the
 * rekey (`POST /participants/rekey`) renames it. Custom units, Reward reads,
 * fulfillment, the webhook event feed, and the webhook endpoint subscriptions
 * serve the operator's product and automation apps.
 */
export default async function referralIntakeRoutes(fastify: FastifyInstance) {
  // Backend intake operations. The management operations are catalog
  // routes (`catalog.ts`).
  const posts: [string, ReferralService<object>, KeyPermission][] = [
    ["/attribution/policies", publishAttributionPolicy, ["programs", "write"]],
    ["/purchase-adjustments", intakePurchaseAdjustment, ["intake", "write"]],
    ["/identify", identifyHandle, ["intake", "write"]],
    ["/participants/rekey", rekeyParticipant, ["participants", "write"]],
    ["/track/events", intakeEvent, ["intake", "write"]],
    ["/subscriptions/facts", intakeSubscriptionFact, ["intake", "write"]],
    ["/evidence/paid-history", submitPaidHistory, ["intake", "write"]],
    ["/rewards/:rewardId/fulfillment", fulfillReward, ["rewards", "fulfill"]],
    ["/rewards/:rewardId/revocation", revokeReward, ["rewards", "fulfill"]],
  ];
  const definitions: {
    method: "GET" | "POST" | "PUT";
    url: string;
    service: ReferralService<object>;
    permission: KeyPermission;
  }[] = [
    ...posts.map(([url, service, permission]) => ({
      method: "POST" as const,
      url,
      service,
      permission,
    })),
    {
      method: "PUT",
      url: "/participants",
      service: upsertParticipant,
      permission: ["participants", "write"],
    },
    {
      method: "GET",
      url: "/webhook-events",
      service: listWebhookEvents,
      permission: ["webhooks", "read"],
    },
  ];
  for (const { method, url, service, permission } of definitions) {
    // GET takes its input from the query, the others from the body.
    const bodyless = method === "GET";
    fastify.route<{ Params: Record<string, string> }>({
      method,
      url,
      preHandler: [
        fastify.authenticateApiKey,
        requireKeyPermission(...permission),
      ],
      handler: async (request, reply) => {
        if (!request.apiKey) {
          return sendV1Error(reply, "AUTH_REQUIRED", "API key required.");
        }

        try {
          const value = await runReferralService(
            request,
            reply,
            keyPrincipal(request.apiKey),
            service,
            !bodyless && Object.keys(request.params).length === 0
              ? request.body
              : {
                  ...z
                    .record(z.string(), z.unknown())
                    .parse(bodyless ? request.query : request.body),
                  ...request.params,
                },
          );
          if (!value) return reply;
          return reply.send({ ...value, success: true });
        } catch (error) {
          // `errorsPlugin` logs and answers every other error.
          if (!(error instanceof z.ZodError)) throw error;
          return sendV1Error(
            reply,
            "VALIDATION_ERROR",
            "Invalid request body.",
            { details: apiErrorDetails(error) },
          );
        }
      },
    });
  }

  fastify.get(
    "/reward-rules",
    {
      preHandler: [
        fastify.authenticateApiKey,
        requireKeyPermission("programs", "read"),
      ],
    },
    async (request, reply) => {
      const query = z
        .strictObject({
          projectId: z.string().min(1),
          programId: z.string().min(1),
        })
        .safeParse(request.query);
      if (!query.success)
        return sendV1Error(reply, "VALIDATION_ERROR", "Invalid query.", {
          details: apiErrorDetails(query.error),
        });
      const { projectId, programId } = query.data;
      const access = await projectAccess(request, projectId, programId);
      if (access !== "allowed")
        return sendAccessError(request, reply, access, "Program not found.");
      const rules = await request.db.query.benefitRule.findMany({
        columns: {
          id: true,
          eventType: true,
          initialEffectiveAt: true,
          beneficiaryRole: true,
        },
        where: (rule, { and, eq }) =>
          and(eq(rule.projectId, projectId), eq(rule.programId, programId)),
        orderBy: (rule, { asc }) => [
          asc(rule.initialEffectiveAt),
          asc(rule.id),
        ],
      });
      return {
        success: true,
        rules: rules.map(({ id, ...rule }) => ({ ruleId: id, ...rule })),
      };
    },
  );
}

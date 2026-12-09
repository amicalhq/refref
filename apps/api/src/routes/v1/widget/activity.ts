import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { apiErrorDetails } from "@refref/api-contracts";
import { widgetActivityQuerySchema } from "@refref/api-contracts/v1";
import { widgetReferrals, widgetRewards } from "@refref/referral";
import { sendV1Error } from "@refref/utils";
import { tokenParticipant } from "../../../plugins/jwt-auth.js";
import {
  runReferralService,
  type ReferralService,
} from "../../../services/referral-service.js";

/**
 * The Rewards tab of the Widget: the referrals and the Rewards of the
 * participant that the Widget JWT names, in the referral Program of the
 * token. Both need the `widget:read` scope. A request never names a
 * participant, a Project, or a Program; the shared services
 * read only the participant of the token and never create one. The answers
 * are personal, so no cache keeps them.
 */
export default async function widgetActivityRoutes(fastify: FastifyInstance) {
  const read =
    (service: ReferralService<object>) =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      reply.header("Cache-Control", "private, no-store");
      const parsed = widgetActivityQuerySchema.safeParse(request.query);
      if (!parsed.success)
        return sendV1Error(reply, "VALIDATION_ERROR", "Invalid request query", {
          details: apiErrorDetails(parsed.error),
        });
      const owner = tokenParticipant(request, reply);
      if (!owner) return reply;
      const result = await runReferralService(
        request,
        reply,
        { workspaceId: owner.workspaceId, kind: "system", id: "widget" },
        service,
        {
          ...parsed.data,
          projectId: owner.projectId,
          programId: owner.programId,
          participant: owner.participant,
        },
      );
      return result ?? reply;
    };
  const preHandler = fastify.authenticateWidget("widget:read");
  fastify.get("/referrals", { preHandler }, read(widgetReferrals));
  fastify.get("/rewards", { preHandler }, read(widgetRewards));
}

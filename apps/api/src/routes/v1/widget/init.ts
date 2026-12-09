import type { FastifyInstance } from "fastify";
import { initializeWidget } from "@refref/referral";
import { defaultWidgetConfig, shareUrl } from "@refref/types";
import { tokenParticipant } from "../../../plugins/jwt-auth.js";
import { runReferralService } from "../../../services/referral-service.js";

/**
 * Widget init. The request has no body: the Widget
 * JWT names the referral Program (`programId`), which gives the Project, and
 * the participant (`sub` is its external ID and `participantKind` its kind);
 * it needs the `widget:read` scope. The shared service resolves the
 * participant or creates it, enrolls it with its code when it was never
 * enrolled in the active Program, and reads its code, the
 * offer of the Program, and the time of its newest Reward; without an open
 * enrollment, the history of the Program. It records no fact. The principal
 * is `system:widget` in the Workspace of the Project of the token, which the
 * JWT plugin reads with the Project secret.
 */
export default async function widgetInitRoutes(
  fastify: FastifyInstance,
  opts: { referralHostUrl: string },
) {
  fastify.post(
    "/init",
    { preHandler: fastify.authenticateWidget("widget:read") },
    async (request, reply) => {
      // The answer is personal, so no cache keeps it.
      reply.header("Cache-Control", "private, no-store");
      const owner = tokenParticipant(request, reply);
      if (!owner) return reply;
      const init = await runReferralService(
        request,
        reply,
        { workspaceId: owner.workspaceId, kind: "system", id: "widget" },
        initializeWidget,
        {
          projectId: owner.projectId,
          programId: owner.programId,
          participant: owner.participant,
          email: request.user?.email,
        },
      );
      if (!init) return reply;
      // Without an open enrollment the Widget shows only the Rewards tab of
      // the Program, so its config has no link or code.
      if (init.status === "not_enrolled")
        return {
          status: init.status,
          projectId: owner.projectId,
          participantId: init.participantId,
          referralLinks: [],
          history: init.history && {
            programId: init.history.programId,
            widgetConfig: {
              ...(init.history.widgetConfig ?? defaultWidgetConfig),
              referralLink: "",
              referralCode: undefined,
            },
            brand: init.history.brand,
            showBranding: init.history.showBranding,
            latestRewardAt: init.history.latestRewardAt,
          },
        };
      // A participant owns at most one code, and it survives a re-enrollment.
      const referralLinks = init.refCode
        ? [
            {
              refCodeId: init.refCode.id,
              refCode: init.refCode.code,
              url: init.sharesLink
                ? shareUrl(opts.referralHostUrl, init.refCode.code)
                : null,
            },
          ]
        : [];
      return {
        widgetConfig: {
          ...(init.widgetConfig ?? defaultWidgetConfig),
          referralLink: referralLinks[0]?.url ?? "",
          referralCode: referralLinks[0]?.refCode,
        },
        brand: init.brand,
        status: init.status,
        projectId: owner.projectId,
        participantId: init.participantId,
        enrollmentId: init.enrollmentId,
        programId: init.programId,
        showBranding: init.showBranding,
        offer: init.offer,
        latestRewardAt: init.latestRewardAt,
        referralLinks,
      };
    },
  );
}

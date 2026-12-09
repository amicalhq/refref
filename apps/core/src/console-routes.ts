import type { FastifyInstance } from "fastify";
import type { Auth } from "@refref/auth";
import { Effect } from "effect";
import {
  consoleContracts,
  consoleRoutes,
  lastOwnerLeaveMessage,
  type ConsoleOperation,
  type ConsoleResponse,
} from "@refref/api-contracts/apps/v1";
import { programTemplates } from "@refref/types";
import type { Database } from "@refref/coredb/effect";
import {
  createBenefitRule,
  createCustomUnitInConsole,
  createManagedProgram,
  createProject,
  createReferralCodeForParticipant,
  createReferralLinkForCode,
  createWebhookEndpoint,
  diagnoseManagedEvent,
  duplicateProgram,
  endEnrollment,
  endProgram,
  enrollParticipant,
  enrollParticipantById,
  fulfillRewardInConsole,
  getDeliverySettings,
  getEvent,
  getParticipant,
  getProgram,
  getProgramReadiness,
  getProgramSummary,
  getProject,
  getProjectSecrets,
  getReferral,
  getReward,
  listBenefitRules,
  listCustomUnitsInConsole,
  listEvents,
  listLinks,
  listParticipants,
  listPrograms,
  listProjects,
  listPurchaseTotals,
  listPurchases,
  listReferrals,
  listReferrers,
  listRewardAdjustments,
  listRewardEvaluations,
  listRewardTerms,
  listRewards,
  listWebhookAttempts,
  listWebhookDeliveries,
  listWebhookEndpoints,
  pauseProgram,
  publishProgram,
  publishRewardTerms,
  recordReferral,
  removeCustomUnit,
  removeWebhookEndpoint,
  renameBenefitRule,
  resendWebhookDelivery,
  resumeProgram,
  revokeRewardInConsole,
  rotateProjectSecret,
  rotateWebhookSecret,
  searchProject,
  sendWebhookTest,
  updateCustomUnitInConsole,
  updateDeliverySettings,
  updateLink,
  updateManagedProgram,
  updateProject,
  updateProjectMobileApp,
  updateQualifyingEventTypes,
  updateWebhookEndpoint,
  voidReferral,
  voidReward,
  ReferralError,
  type Principal,
  type WebhookTransport,
} from "@refref/referral";
import {
  appsV1Request,
  appsV1RouteSchema,
  sendServiceResult,
  type AppsV1RouteTypes,
} from "./apps-v1-route.js";

/**
 * The Console route of one operation. Its method and path are in
 * `consoleRoutes` of the Console contracts.
 */
type ConsoleService<Operation extends ConsoleOperation> = (
  principal: Principal,
  input: unknown,
) => Effect.Effect<ConsoleResponse<Operation>, ReferralError, Database>;
type ConsoleRoute<Operation extends ConsoleOperation> = {
  /** Only a Workspace owner or admin can use the route (the guard checks it). */
  admin?: boolean;
  /** The service input, when it is not the request. */
  input?: (request: Record<string, unknown>) => object;
  service: ConsoleService<Operation>;
};
type ConsoleRoutes = {
  [Operation in ConsoleOperation]: ConsoleRoute<Operation>;
};

// The service calls a Program ID `programId`; the Program routes call it `id`.
const programInput = ({ id, ...request }: Record<string, unknown>) => ({
  ...request,
  programId: id,
});

export const consoleServiceRoutes = (
  webhookTransport: WebhookTransport,
  /** Leaves a Workspace (`leaveWorkspace` of `@refref/auth`). */
  leaveWorkspace: Auth["leaveWorkspace"],
): ConsoleRoutes => ({
  // Every member can leave, except the last owner.
  "workspace.leave": {
    service: (principal) =>
      Effect.promise(() =>
        leaveWorkspace(principal.id, principal.workspaceId),
      ).pipe(
        Effect.flatMap((result) => {
          switch (result.status) {
            case "left":
              return Effect.succeed({ workspaceId: result.workspaceId });
            case "last_owner":
              return Effect.fail(
                new ReferralError({
                  code: "conflict",
                  message: lastOwnerLeaveMessage,
                }),
              );
            case "not_member":
              return Effect.fail(
                new ReferralError({
                  code: "not_found",
                  message: "Workspace not found.",
                }),
              );
          }
        }),
      ),
  },
  "project.getAll": { service: listProjects },
  // The template gallery.
  "programTemplates.getAll": {
    service: () => Effect.succeed(programTemplates),
  },
  "project.create": { admin: true, service: createProject },

  // Project routes: they act on the Project that the route names.
  "project.get": { service: getProject },
  // Every member can edit the Project.
  "project.update": { service: updateProject },
  "project.updateMobileApp": { admin: true, service: updateProjectMobileApp },
  "project.updateQualifyingEventTypes": {
    admin: true,
    service: updateQualifyingEventTypes,
  },
  "projectSecrets.get": { admin: true, service: getProjectSecrets },
  "projectSecrets.rotate": { admin: true, service: rotateProjectSecret },

  "program.getAll": { service: listPrograms },
  "program.create": { admin: true, service: createManagedProgram },
  "program.getById": { service: getProgram },
  "program.readiness": { service: getProgramReadiness, input: programInput },
  "program.publish": {
    admin: true,
    service: publishProgram,
    input: programInput,
  },
  "program.pause": { admin: true, service: pauseProgram, input: programInput },
  "program.resume": {
    admin: true,
    service: resumeProgram,
    input: programInput,
  },
  "program.end": { admin: true, service: endProgram, input: programInput },
  "program.updateName": {
    admin: true,
    service: updateManagedProgram,
    input: programInput,
  },
  "program.updateConfig": {
    admin: true,
    service: updateManagedProgram,
    input: programInput,
  },
  "program.duplicate": {
    admin: true,
    service: duplicateProgram,
    input: programInput,
  },
  "analytics.summary": { service: getProgramSummary },

  "participants.getAll": { service: listParticipants },
  "participants.getById": { service: getParticipant },

  // The Referrers page. The enroll form of the list names the participant by
  // the tenant's (kind, externalId), as /v1 does, and resolves it or creates
  // it. The Program actions of one participant use RefRef IDs from the
  // Console lists.
  "referrers.getAll": { service: listReferrers },
  "referrers.enroll": { admin: true, service: enrollParticipant },
  "referrers.enrollById": { admin: true, service: enrollParticipantById },
  "referrers.endEnrollment": { admin: true, service: endEnrollment },
  "referrers.createRefCode": {
    admin: true,
    service: createReferralCodeForParticipant,
  },
  "referrers.createLink": { admin: true, service: createReferralLinkForCode },

  // The vanity links of the Project.
  "links.getAll": { service: listLinks },
  "links.update": { admin: true, service: updateLink },

  "referrals.getAll": { service: listReferrals },
  "referrals.getById": { service: getReferral },
  // The operation of POST /v1/referrals.
  "referrals.record": { admin: true, service: recordReferral },
  // A void is final; it voids each Reward of the referral.
  "referrals.void": { admin: true, service: voidReferral },

  "events.getAll": { service: listEvents },
  "events.getById": { service: getEvent },
  "events.diagnosis": { service: diagnoseManagedEvent },
  "events.purchases": { service: listPurchases },
  "events.purchaseTotals": { service: listPurchaseTotals },

  "rewards.getAll": { service: listRewards },
  "rewards.getById": { service: getReward },
  // An earned Reward is immutable; a void appends a record.
  "rewards.void": { admin: true, service: voidReward },
  // An operator records a grant or a removal by hand.
  "rewards.fulfill": { admin: true, service: fulfillRewardInConsole },
  "rewards.revoke": { admin: true, service: revokeRewardInConsole },
  "rewards.evaluations": { service: listRewardEvaluations },
  "rewards.adjustments": { service: listRewardAdjustments },

  "benefitRules.getByProgram": { service: listBenefitRules },
  "benefitRules.create": { admin: true, service: createBenefitRule },
  "benefitRules.terms": { service: listRewardTerms },
  "benefitRules.publishTerms": { admin: true, service: publishRewardTerms },
  "benefitRules.rename": { admin: true, service: renameBenefitRule },

  // The Project's custom units; the Program editor edits them inline.
  "customUnits.getAll": { service: listCustomUnitsInConsole },
  "customUnits.create": { admin: true, service: createCustomUnitInConsole },
  "customUnits.update": { admin: true, service: updateCustomUnitInConsole },
  "customUnits.remove": { admin: true, service: removeCustomUnit },

  // Webhook endpoints and their deliveries.
  "webhooks.getAll": { service: listWebhookEndpoints },
  "webhooks.create": {
    admin: true,
    service: (principal, input) =>
      createWebhookEndpoint(principal, input, webhookTransport),
  },
  "webhooks.update": {
    admin: true,
    service: (principal, input) =>
      updateWebhookEndpoint(principal, input, webhookTransport),
  },
  "webhooks.remove": { admin: true, service: removeWebhookEndpoint },
  "webhooks.rotateSecret": { admin: true, service: rotateWebhookSecret },
  "webhooks.sendTest": {
    admin: true,
    service: (principal, input) =>
      sendWebhookTest(principal, input, webhookTransport),
  },
  "webhooks.deliveries": { service: listWebhookDeliveries },
  "webhooks.attempts": { service: listWebhookAttempts },
  "webhooks.resend": { admin: true, service: resendWebhookDelivery },

  // How each benefit kind of a Program is delivered.
  "deliverySettings.get": { service: getDeliverySettings },
  "deliverySettings.update": { admin: true, service: updateDeliverySettings },

  "search.global": { service: searchProject },
});

/** The Workspace and the Project of a path; the scope guard reads them. */
const scopeParams = new Set(["workspaceId", "projectId"]);

/**
 * Registers the route of one operation as a thin adapter. The route schemas
 * come from the Console contract: the path fields in `params`, the other
 * fields in the query string of a GET request or in the JSON body of another
 * request, the response, and the `/apps/v1` error body. The handler calls the
 * service with the session principal, the request, and the Project of the
 * route. The response serializer sends the wire form of the result. A
 * `ReferralError` becomes the error envelope.
 */
function addConsoleRoute<Operation extends ConsoleOperation>(
  fastify: FastifyInstance,
  operation: Operation,
  route: ConsoleRoutes[Operation],
) {
  const { method, path } = consoleRoutes[operation];
  fastify.route<AppsV1RouteTypes>({
    method,
    url: path,
    config: { consoleAdmin: route.admin },
    schema: appsV1RouteSchema(
      method,
      path,
      consoleContracts[operation],
      scopeParams,
    ),
    handler: async (request, reply) => {
      // The guard checked the path Workspace, and `consoleAccess` carries it.
      const values = appsV1Request(request, method, scopeParams);
      const access = request.consoleAccess;
      const principal: Principal = {
        workspaceId: access.workspaceId,
        kind: "user",
        id: access.userId,
      };
      let input = route.input ? route.input(values) : values;
      if (request.params.projectId !== undefined) {
        if (!access.project)
          throw new Error("The /apps/v1 guard did not find the Project.");
        input = { ...input, projectId: access.project.id };
      }
      return sendServiceResult(request, reply, route.service(principal, input));
    },
  });
}

/**
 * The Console REST API: one route for each Console operation, in the Console
 * scope of `/apps/v1` behind its guard. The scope sets the Zod compilers that
 * validate each request and serialize each response.
 */
export default async function consoleRoutePlugin(
  fastify: FastifyInstance,
  options: {
    webhookTransport: WebhookTransport;
    leaveWorkspace: Auth["leaveWorkspace"];
  },
) {
  const table = consoleServiceRoutes(
    options.webhookTransport,
    options.leaveWorkspace,
  );
  for (const operation of Object.keys(table) as ConsoleOperation[])
    addConsoleRoute(fastify, operation, table[operation]);
}

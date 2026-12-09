import type { Database } from "@refref/coredb/effect";
import {
  consoleContracts,
  type ConsoleOperation,
} from "@refref/api-contracts/apps/v1";
import {
  createBenefitRuleSchema,
  createCustomUnitSchema,
  createReferralCodeSchema,
  createReferralLinkSchema,
  createWebhookEndpointSchema,
  deleteWebhookEndpointSchema,
  endEnrollmentSchema,
  enrollParticipantSchema,
  getRewardSchema,
  listCustomUnitsSchema,
  listRewardsSchema,
  listWebhookEndpointsSchema,
  publishRewardTermsSchema,
  recordedReferralSchema,
  recordReferralSchema,
  updateCustomUnitSchema,
} from "@refref/api-contracts/v1";
import {
  programTemplates,
  type ApiKeyAction,
  type ApiKeyResource,
} from "@refref/types";
import { Effect } from "effect";
import { z } from "zod";
import {
  getProgramSummary,
  listBenefitRules,
  listEvents,
  getEvent,
  getParticipant,
  getReferral,
  listParticipants,
  listPrograms,
  listPurchases,
  listReferrals,
  listReferrers,
  listRewardAdjustments,
  listRewardEvaluations,
  listRewardTerms,
  updateQualifyingEventTypes,
} from "./console.js";
import {
  endProgram,
  getProgramReadiness,
  pauseProgram,
  publishProgram,
  resumeProgram,
} from "./program-lifecycle.js";
import {
  getDeliverySettings,
  updateDeliverySettings,
} from "./delivery-settings.js";
import {
  checkManagementAccess,
  createManagedProgram,
  createProgramSchema,
  diagnoseManagedEvent,
  inspectManagedProgram,
  listManagedProjects,
  listProjectsSchema,
  patchManagedProgram,
  patchProgramSchema,
  programScopeSchema,
} from "./management.js";
import { recordReferral } from "./recorded-referrals.js";
import { voidReward } from "./rewards.js";
import { voidReferral } from "./referral-void.js";
import {
  createBenefitRule,
  publishRewardTerms,
  renameBenefitRule,
} from "./terms.js";
import {
  createCustomUnit,
  listCustomUnits,
  updateCustomUnit,
} from "./custom-units.js";
import {
  createReferralCode,
  createReferralLink,
  endEnrollment,
  enrollParticipant,
} from "./programs.js";
import { getPublicReward, listPublicRewards } from "./delivery.js";
import {
  listPublicWebhookEndpoints,
  listWebhookDeliveries,
  subscribeWebhookEndpoint,
  unsubscribeWebhookEndpoint,
  type WebhookTransport,
} from "./webhooks.js";
import {
  knownFailure,
  parse,
  type Principal,
  type ReferralError,
} from "./service.js";

/** What some catalog services need from the server that runs them. */
export interface CatalogDeps {
  webhookTransport: WebhookTransport;
}

type CatalogService = (
  principal: Principal,
  input: unknown,
  deps: CatalogDeps,
) => Effect.Effect<unknown, ReferralError, Database>;

/** One resource and one of its actions. */
export type KeyPermission = {
  [R in ApiKeyResource]: readonly [R, ApiKeyAction<R>];
}[ApiKeyResource];

/**
 * One operation of the public management surface: its `/v1` route, its
 * input, and the shared service that runs it. A write applies at once.
 */
export interface CatalogOperation {
  /** The operation ID. */
  name: string;
  description: string;
  access: "read" | "write";
  /**
   * The key permissions of the `/v1` route; absent: any key of the
   * Workspace. More than one when the result also holds data of another
   * resource (a participant with its referrals and Events).
   */
  permissions?: readonly KeyPermission[];
  /** The `/v1` route. `data` wraps the result as `{ data }`. */
  api: {
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    path: string;
    result: "data" | "spread";
  };
  /** The wire input: path, query, and body fields, with `projectId`. */
  input: z.ZodType;
  /** Encodes the result for the wire (a Console contract response). */
  response?: z.ZodType;
  service: CatalogService;
}

const projectId = z.string().min(1).max(128);
/** The input of a Console operation, with the Project that it names. */
const consoleInput = (operation: ConsoleOperation) =>
  (consoleContracts[operation].request as z.ZodObject).safeExtend({
    projectId,
  });
const consoleResponse = (operation: ConsoleOperation) =>
  consoleContracts[operation].response as z.ZodType;
/**
 * A Console operation reused as is: same input, service, and response. Its
 * input is the Console contract in its wire form (a page offset that a query
 * string sends as text), which the Console route decodes before the service;
 * so does this adapter.
 */
const consoleRead = (
  operation: ConsoleOperation,
  service: (
    principal: Principal,
    input: unknown,
  ) => Effect.Effect<unknown, ReferralError, Database>,
) => {
  const input = consoleInput(operation);
  return {
    input,
    response: consoleResponse(operation),
    service: (principal: Principal, raw: unknown) =>
      Effect.flatMap(
        Effect.try({
          try: (): unknown => parse(input, raw),
          catch: knownFailure,
        }),
        (body) => service(principal, body),
      ),
  };
};

const lifecycleServices = {
  publish: publishProgram,
  pause: pauseProgram,
  resume: resumeProgram,
  end: endProgram,
};

export const catalogOperations: readonly CatalogOperation[] = [
  // Workspace and Project
  {
    name: "listProjects",
    description:
      "List the Projects that this credential reaches in the Workspace, with environment (sandbox or live) and qualifying event types. Every other operation names its Project with `projectId`.",
    access: "read",
    api: { method: "GET", path: "/projects", result: "spread" },
    input: listProjectsSchema,
    service: listManagedProjects,
  },
  {
    name: "setQualifyingEventTypes",
    description:
      "Set the Event types that create a referral in the Project (default signup and purchase).",
    access: "write",
    permissions: [["programs", "write"]],
    api: { method: "PUT", path: "/qualifying-event-types", result: "data" },
    ...consoleRead(
      "project.updateQualifyingEventTypes",
      updateQualifyingEventTypes,
    ),
  },
  {
    name: "listProgramTemplates",
    description:
      "List the Program templates (starting points for common business models) with their suggested rules.",
    access: "read",
    api: { method: "GET", path: "/program-templates", result: "data" },
    input: z.strictObject({}),
    service: () => Effect.succeed(programTemplates),
  },
  // Programs
  {
    name: "listPrograms",
    description:
      "List the Programs of a Project, oldest first, with their enrollment and referral counts.",
    access: "read",
    permissions: [["programs", "read"]],
    api: { method: "GET", path: "/programs", result: "data" },
    ...consoleRead("program.getAll", listPrograms),
  },
  {
    name: "getProgram",
    description:
      "Read one Program with its config (Widget and brand), benefit rules, and reward terms versions.",
    access: "read",
    permissions: [["programs", "read"]],
    api: { method: "GET", path: "/programs/:programId", result: "data" },
    input: programScopeSchema,
    service: inspectManagedProgram,
  },
  {
    name: "getProgramSummary",
    description:
      "Read the totals of a Program: participants, referrals, conversions, and Rewards.",
    access: "read",
    permissions: [["referrals", "read"]],
    api: {
      method: "GET",
      path: "/programs/:programId/summary",
      result: "data",
    },
    ...consoleRead("analytics.summary", getProgramSummary),
  },
  {
    name: "createProgram",
    description:
      "Create a Program in one step: name, kind (referral for customers with the Widget, or loyalty), landing page URL, and optionally Widget settings, enrollment at sign-up (referral), and benefit rules with their first terms. A new Program is a draft; `publishProgram` makes it live.",
    access: "write",
    permissions: [["programs", "write"]],
    api: { method: "POST", path: "/programs", result: "data" },
    input: createProgramSchema,
    service: createManagedProgram,
  },
  {
    name: "updateProgram",
    description:
      "Change the name or some settings of a Program: brandConfig, widgetConfig, enrollAtSignup. Settings that you leave out keep their current values.",
    access: "write",
    permissions: [["programs", "write"]],
    api: { method: "PATCH", path: "/programs/:programId", result: "data" },
    input: patchProgramSchema,
    service: patchManagedProgram,
  },
  {
    name: "getProgramReadiness",
    description:
      "Check whether a Program can go live: the problems that block `publishProgram` (no enabled rule, no referrer rule).",
    access: "read",
    permissions: [["programs", "read"]],
    api: {
      method: "GET",
      path: "/programs/:programId/readiness",
      result: "data",
    },
    input: programScopeSchema,
    service: getProgramReadiness,
  },
  ...(
    [
      [
        "publishProgram",
        "publish",
        "Make a draft Program live, so it takes referrals, enrollments, and Rewards. Refused with the problems of `getProgramReadiness` when it is not ready.",
      ],
      [
        "pauseProgram",
        "pause",
        "Pause a live Program: no new referrals or enrollments, and links open the landing page without tracking. Earlier referrals keep earning Rewards. `resumeProgram` undoes it.",
      ],
      ["resumeProgram", "resume", "Make a paused Program live again."],
      [
        "endProgram",
        "end",
        "End a live or paused Program for good. Nothing new is tracked, and Events after the end earn nothing; earned Rewards are kept and still delivered. An ended Program cannot be reopened or changed.",
      ],
    ] as const
  ).map(([name, action, description]): CatalogOperation => ({
    name,
    description,
    access: "write",
    permissions: [["programs", "write"]],
    api: {
      method: "POST",
      path: `/programs/:programId/${action}`,
      result: "data",
    },
    input: programScopeSchema,
    service: lifecycleServices[action],
  })),
  {
    // Not `listBenefitRules`: GET /v1/reward-rules has that operationId.
    name: "listProgramRules",
    description: "List the benefit rules of a Program.",
    access: "read",
    permissions: [["programs", "read"]],
    api: {
      method: "GET",
      path: "/programs/:programId/benefit-rules",
      result: "data",
    },
    ...consoleRead("benefitRules.getByProgram", listBenefitRules),
  },
  {
    name: "createBenefitRule",
    description:
      "Create a benefit rule of a Program with its first reward terms. One primary rule per Event type and beneficiary role; bonus rules stack.",
    access: "write",
    permissions: [["programs", "write"]],
    api: { method: "POST", path: "/benefit-rules", result: "spread" },
    input: createBenefitRuleSchema,
    service: createBenefitRule,
  },
  {
    name: "listRewardTerms",
    description:
      "List the reward terms versions of a benefit rule, newest first.",
    access: "read",
    permissions: [["programs", "read"]],
    api: {
      method: "GET",
      path: "/benefit-rules/:ruleId/terms",
      result: "data",
    },
    ...consoleRead("benefitRules.terms", listRewardTerms),
  },
  {
    name: "publishRewardTerms",
    description:
      'Publish new reward terms for a benefit rule. Terms take effect at publication and never change; earlier Rewards keep their terms. If the rule\'s name states a value that the new terms replace (for example "15% off"), rename the rule with `renameBenefitRule`.',
    access: "write",
    permissions: [["programs", "write"]],
    api: {
      method: "POST",
      path: "/benefit-rules/:ruleId/terms",
      result: "spread",
    },
    input: publishRewardTermsSchema,
    service: publishRewardTerms,
  },
  {
    name: "renameBenefitRule",
    description:
      "Change the name of a benefit rule. The rule and its terms do not change.",
    access: "write",
    permissions: [["programs", "write"]],
    api: { method: "PUT", path: "/benefit-rules/:ruleId/name", result: "data" },
    ...consoleRead("benefitRules.rename", renameBenefitRule),
  },
  {
    name: "getDeliverySettings",
    description:
      "Read how a Program delivers Rewards: the method of each benefit kind.",
    access: "read",
    permissions: [["programs", "read"]],
    api: {
      method: "GET",
      path: "/programs/:programId/delivery-settings",
      result: "data",
    },
    ...consoleRead("deliverySettings.get", getDeliverySettings),
  },
  {
    name: "updateDeliverySettings",
    description:
      "Change how a Program delivers Rewards: the method of each benefit kind. Fields that you leave out keep their values.",
    access: "write",
    permissions: [["programs", "write"]],
    api: {
      method: "PUT",
      path: "/programs/:programId/delivery-settings",
      result: "data",
    },
    ...consoleRead("deliverySettings.update", updateDeliverySettings),
  },
  {
    name: "listCustomUnits",
    description:
      "List the custom units of a Project (for custom rewards, such as MB of storage).",
    access: "read",
    permissions: [["programs", "read"]],
    api: { method: "GET", path: "/custom-units", result: "spread" },
    input: listCustomUnitsSchema,
    service: listCustomUnits,
  },
  {
    name: "createCustomUnit",
    description:
      "Create a custom unit of the Project: a key, a name, and a plural name.",
    access: "write",
    permissions: [["programs", "write"]],
    api: { method: "POST", path: "/custom-units", result: "spread" },
    input: createCustomUnitSchema,
    service: createCustomUnit,
  },
  {
    name: "updateCustomUnit",
    description: "Rename or archive a custom unit; its key stays.",
    access: "write",
    permissions: [["programs", "write"]],
    api: { method: "PATCH", path: "/custom-units/:key", result: "spread" },
    input: updateCustomUnitSchema,
    service: updateCustomUnit,
  },
  // Participants and enrollment
  {
    name: "listParticipants",
    description:
      "List the participants of a Project, newest first, 50 per page (offset as a decimal string). kind filters individual or group.",
    access: "read",
    permissions: [["participants", "read"]],
    api: { method: "GET", path: "/participants", result: "data" },
    ...consoleRead("participants.getAll", listParticipants),
  },
  {
    name: "getParticipant",
    description:
      "Read one participant with its enrollments, referral codes and links, the referral that names it as referee, its newest referrals as referrer, and its newest Events.",
    access: "read",
    permissions: [
      ["participants", "read"],
      ["referrals", "read"],
    ],
    api: { method: "GET", path: "/participants/:id", result: "data" },
    ...consoleRead("participants.getById", getParticipant),
  },
  {
    name: "listReferrers",
    description:
      "List the participants with an enrollment (open or ended), newest first, 50 per page.",
    access: "read",
    permissions: [["participants", "read"]],
    api: { method: "GET", path: "/referrers", result: "data" },
    ...consoleRead("referrers.getAll", listReferrers),
  },
  {
    name: "enrollParticipant",
    description:
      "Enroll a participant (named by kind and your external ID) in a Program. RefRef creates the participant when it does not know it.",
    access: "write",
    permissions: [["participants", "write"]],
    api: { method: "POST", path: "/enrollments", result: "spread" },
    input: enrollParticipantSchema,
    service: enrollParticipant,
  },
  {
    name: "endEnrollment",
    description:
      "End an open enrollment. The participant keeps its referral code and history.",
    access: "write",
    permissions: [["participants", "write"]],
    api: {
      method: "POST",
      path: "/enrollments/:enrollmentId/end",
      result: "spread",
    },
    input: endEnrollmentSchema,
    service: endEnrollment,
  },
  {
    name: "createReferralCode",
    description:
      "Create (or return) the referral code of a participant in a referral Program.",
    access: "write",
    permissions: [["participants", "write"]],
    api: { method: "POST", path: "/referral-codes", result: "spread" },
    input: createReferralCodeSchema,
    service: createReferralCode,
  },
  {
    name: "createReferralLink",
    description:
      "Add a vanity slug to the existing referral code of a participant.",
    access: "write",
    permissions: [["participants", "write"]],
    api: { method: "POST", path: "/referral-links", result: "spread" },
    input: createReferralLinkSchema,
    service: createReferralLink,
  },
  // Referrals and Events
  {
    name: "listReferrals",
    description: "List the referrals of a Project, newest first, 50 per page.",
    access: "read",
    permissions: [["referrals", "read"]],
    api: { method: "GET", path: "/referrals", result: "data" },
    ...consoleRead("referrals.getAll", listReferrals),
  },
  {
    name: "getReferral",
    description:
      "Read one referral: referrer, referee, Program, enrollment, and touch.",
    access: "read",
    permissions: [["referrals", "read"]],
    api: { method: "GET", path: "/referrals/:id", result: "data" },
    ...consoleRead("referrals.getById", getReferral),
  },
  {
    name: "recordReferral",
    description:
      "Record a referral that you already know, for example from a support ticket or a sales call: the referee (by kind and your external ID; RefRef creates it when it does not know it), the referrer (by kind and external ID, or by its referral code), and the Program. The referrer must be enrolled in the Program now. A referee that already has a referral is a conflict, and so is a referee with a purchase when the attribution policy accepts only new customers. The referral has no binding fact: Events that RefRef receives after it use it.",
    access: "write",
    permissions: [["referrals", "write"]],
    api: { method: "POST", path: "/referrals", result: "spread" },
    input: recordReferralSchema,
    response: recordedReferralSchema,
    service: recordReferral,
  },
  {
    name: "voidReferral",
    description:
      "Void a referral with a reason code and a reason, for example when the referee is a fake or duplicate account. A void is final: the referral stays in the history, each of its Rewards is voided, later Events of the referee get no referral, and no new referral forms for the referee.",
    access: "write",
    permissions: [["referrals", "void"]],
    api: {
      method: "POST",
      path: "/referrals/:referralId/void",
      result: "data",
    },
    ...consoleRead("referrals.void", voidReferral),
  },
  {
    name: "listEvents",
    description:
      "List the Events of a Project, newest first, 50 per page, with their processing state. `diagnoseEvent` explains one Event.",
    access: "read",
    permissions: [["referrals", "read"]],
    api: { method: "GET", path: "/events", result: "data" },
    ...consoleRead("events.getAll", listEvents),
  },
  {
    name: "getEvent",
    description: "Read one Event with its facts.",
    access: "read",
    permissions: [["referrals", "read"]],
    api: { method: "GET", path: "/events/:id", result: "data" },
    ...consoleRead("events.getById", getEvent),
  },
  {
    name: "diagnoseEvent",
    description:
      "Explain an Event: processing, attribution decision, and reward evaluations. A pending Event is not yet decided; an earned Reward is not yet a delivered Reward.",
    access: "read",
    permissions: [["referrals", "read"]],
    api: { method: "GET", path: "/events/:eventId/diagnosis", result: "data" },
    ...consoleRead("events.diagnosis", diagnoseManagedEvent),
  },
  {
    name: "listPurchases",
    description:
      "List the purchases of a Project, newest first, 100 per page (offset).",
    access: "read",
    permissions: [["referrals", "read"]],
    api: { method: "GET", path: "/purchases", result: "data" },
    ...consoleRead("events.purchases", listPurchases),
  },
  {
    name: "listRewardEvaluations",
    description:
      "List the reward evaluations, newest first, 100 per page (offset): each rule decision of each Event.",
    access: "read",
    permissions: [["referrals", "read"]],
    api: { method: "GET", path: "/reward-evaluations", result: "data" },
    ...consoleRead("rewards.evaluations", listRewardEvaluations),
  },
  {
    name: "listRewardAdjustments",
    description:
      "List the reward adjustments (refunds, disputes, restorations), newest first, 100 per page (offset).",
    access: "read",
    permissions: [["referrals", "read"]],
    api: { method: "GET", path: "/reward-adjustments", result: "data" },
    ...consoleRead("rewards.adjustments", listRewardAdjustments),
  },
  // Rewards
  {
    name: "listRewards",
    description:
      "List Rewards newest first, with fulfillment status and delivery. Filters: programId, beneficiaryKind with beneficiaryExternalId, beneficiaryParticipantId, benefitKind, fulfillmentStatus, deliveryMethod.",
    access: "read",
    permissions: [["rewards", "read"]],
    api: { method: "GET", path: "/rewards", result: "spread" },
    input: listRewardsSchema,
    service: listPublicRewards,
  },
  {
    name: "getReward",
    description: "Read one Reward with its delivery.",
    access: "read",
    permissions: [["rewards", "read"]],
    api: { method: "GET", path: "/rewards/:rewardId", result: "spread" },
    input: getRewardSchema,
    service: getPublicReward,
  },
  {
    name: "voidReward",
    description:
      "Void an earned Reward with a reason code and a reason. A void is final; the Reward stays in the history.",
    access: "write",
    permissions: [["rewards", "void"]],
    api: { method: "POST", path: "/rewards/:rewardId/void", result: "data" },
    ...consoleRead("rewards.void", voidReward),
  },
  // Webhooks
  {
    name: "listWebhookEndpoints",
    description: "List the webhook endpoints of a Project, without secrets.",
    access: "read",
    permissions: [["webhooks", "read"]],
    api: { method: "GET", path: "/webhook-endpoints", result: "spread" },
    input: listWebhookEndpointsSchema,
    service: listPublicWebhookEndpoints,
  },
  {
    name: "subscribeWebhookEndpoint",
    description:
      "Subscribe a webhook endpoint; the response shows its secret once.",
    access: "write",
    permissions: [["webhooks", "write"]],
    api: { method: "POST", path: "/webhook-endpoints", result: "spread" },
    input: createWebhookEndpointSchema,
    service: (principal, input, deps) =>
      subscribeWebhookEndpoint(principal, input, deps.webhookTransport),
  },
  {
    name: "unsubscribeWebhookEndpoint",
    description: "Delete a webhook endpoint and its deliveries.",
    access: "write",
    permissions: [["webhooks", "write"]],
    api: {
      method: "DELETE",
      path: "/webhook-endpoints/:endpointId",
      result: "spread",
    },
    input: deleteWebhookEndpointSchema,
    service: unsubscribeWebhookEndpoint,
  },
  {
    name: "listWebhookDeliveries",
    description:
      "List webhook deliveries newest first, 50 per page; filter by endpointId or state.",
    access: "read",
    permissions: [["webhooks", "read"]],
    api: { method: "GET", path: "/webhook-deliveries", result: "data" },
    ...consoleRead("webhooks.deliveries", listWebhookDeliveries),
  },
];

/** For a caller that runs no operation that sends a webhook. */
export const noWebhookTransport: WebhookTransport = {
  allowPrivateTargets: false,
};

/**
 * Runs one catalog operation for a principal: the live Workspace role of a
 * user first (member for a read, owner or admin for a write), then the
 * service. The service checks the Workspace and the Project of the principal,
 * also the Projects of a key.
 */
export function runCatalogOperation(
  operation: CatalogOperation,
  principal: Principal,
  input: unknown,
  deps: CatalogDeps,
) {
  const check =
    principal.kind === "user"
      ? checkManagementAccess(principal, operation.access === "write")
      : Effect.void;
  return Effect.flatMap(check, () =>
    operation
      .service(principal, input, deps)
      .pipe(
        Effect.map((value) =>
          operation.response ? z.encode(operation.response, value) : value,
        ),
      ),
  );
}

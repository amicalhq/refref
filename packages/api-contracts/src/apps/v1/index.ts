import type { z } from "zod";
import { analyticsContracts } from "./analytics";
import { benefitRuleContracts } from "./benefit-rules";
import type { ConsoleContract } from "./common";
import { customUnitContracts } from "./custom-units";
import { deliverySettingsContracts } from "./delivery-settings";
import { eventContracts } from "./events";
import { linkContracts } from "./links";
import { participantContracts } from "./participants";
import { programTemplateContracts } from "./program-templates";
import { programContracts } from "./programs";
import { projectContracts } from "./projects";
import { referralContracts } from "./referrals";
import { referrerContracts } from "./referrers";
import { rewardContracts } from "./rewards";
import { searchContracts } from "./search";
import { webhookContracts } from "./webhooks";
import { workspaceContracts } from "./workspace";

/**
 * The Console contracts: the request and response schema of each Console
 * operation. Core validates a request and encodes a response with them. The
 * webapp encodes a request and parses a response.
 *
 * JSON has no bigint and no date. A bigint goes on the wire
 * as a decimal string, and a date as an ISO 8601 string. `z.encode` gives the
 * wire form; `parse` (`z.decode`) gives the bigint and Date values again.
 * A request refuses the fields that it does not name. A response drops them.
 */

export * from "./error";
export { type AppsV1Contract, type ProjectBrand } from "./common";
export { renameBenefitRuleSchema } from "./benefit-rules";
export { voidRewardSchema } from "./rewards";
export { lastOwnerLeaveMessage } from "./workspace";
export { updateWebhookEndpointSchema } from "./webhooks";
export { updateDeliverySettingsSchema } from "./delivery-settings";
export { templateTermsInput } from "./program-templates";

/**
 * Every Console operation, by name. The `project.getAll`, `project.create`,
 * `programTemplates.getAll`, and `workspace.leave` operations act on the
 * Workspace of their path. Each other operation acts on the Project that its
 * route names.
 */
export const consoleContracts = {
  ...projectContracts,
  ...programContracts,
  ...programTemplateContracts,
  ...analyticsContracts,
  ...participantContracts,
  ...referrerContracts,
  ...linkContracts,
  ...referralContracts,
  ...eventContracts,
  ...rewardContracts,
  ...benefitRuleContracts,
  ...customUnitContracts,
  ...webhookContracts,
  ...deliverySettingsContracts,
  ...searchContracts,
  ...workspaceContracts,
} satisfies Record<string, ConsoleContract>;

export type ConsoleOperation = keyof typeof consoleContracts;
/** The request of an operation after parsing: what the service receives. */
export type ConsoleRequest<Operation extends ConsoleOperation> = z.output<
  (typeof consoleContracts)[Operation]["request"]
>;
/** The response of an operation after parsing: what the webapp receives. */
export type ConsoleResponse<Operation extends ConsoleOperation> = z.output<
  (typeof consoleContracts)[Operation]["response"]
>;

/** The REST route of a Console operation. */
export interface ConsoleRoute {
  method: "GET" | "POST" | "PUT" | "PATCH";
  /**
   * The path under `/apps/v1` of core. Every route starts with
   * `/workspaces/:workspaceId`, the Workspace of the page, and a Project
   * route goes on with `/projects/:projectId`. Each other
   * parameter is a field of the request. A GET request sends its other
   * fields in the query string, and another request in a JSON body.
   */
  path: string;
}

const workspacePath = "/workspaces/:workspaceId";
const projectPath = `${workspacePath}/projects/:projectId`;

/**
 * The route of each Console operation. Core registers each route at its path,
 * and the webapp calls it there.
 */
export const consoleRoutes = {
  "project.getAll": { method: "GET", path: `${workspacePath}/projects` },
  "project.create": { method: "POST", path: `${workspacePath}/projects` },
  "programTemplates.getAll": {
    method: "GET",
    path: `${workspacePath}/program-templates`,
  },
  "workspace.leave": { method: "POST", path: `${workspacePath}/leave` },
  "project.get": { method: "GET", path: projectPath },
  "project.update": { method: "PATCH", path: projectPath },
  "project.updateMobileApp": {
    method: "PUT",
    path: `${projectPath}/mobile-app`,
  },
  "project.updateQualifyingEventTypes": {
    method: "PUT",
    path: `${projectPath}/qualifying-event-types`,
  },
  "projectSecrets.get": { method: "GET", path: `${projectPath}/secrets` },
  "projectSecrets.rotate": {
    method: "POST",
    path: `${projectPath}/secrets/rotate`,
  },
  "program.getAll": { method: "GET", path: `${projectPath}/programs` },
  "program.create": { method: "POST", path: `${projectPath}/programs` },
  "program.getById": { method: "GET", path: `${projectPath}/programs/:id` },
  "program.readiness": {
    method: "GET",
    path: `${projectPath}/programs/:id/readiness`,
  },
  "program.publish": {
    method: "POST",
    path: `${projectPath}/programs/:id/publish`,
  },
  "program.pause": {
    method: "POST",
    path: `${projectPath}/programs/:id/pause`,
  },
  "program.resume": {
    method: "POST",
    path: `${projectPath}/programs/:id/resume`,
  },
  "program.end": { method: "POST", path: `${projectPath}/programs/:id/end` },
  "program.updateName": {
    method: "PUT",
    path: `${projectPath}/programs/:id/name`,
  },
  "program.updateConfig": {
    method: "PUT",
    path: `${projectPath}/programs/:id/config`,
  },
  "program.duplicate": {
    method: "POST",
    path: `${projectPath}/programs/:id/duplicate`,
  },
  "analytics.summary": {
    method: "GET",
    path: `${projectPath}/programs/:programId/summary`,
  },
  "participants.getAll": { method: "GET", path: `${projectPath}/participants` },
  "participants.getById": {
    method: "GET",
    path: `${projectPath}/participants/:id`,
  },
  "referrers.getAll": { method: "GET", path: `${projectPath}/referrers` },
  "referrers.enroll": { method: "POST", path: `${projectPath}/enrollments` },
  "referrers.enrollById": {
    method: "POST",
    path: `${projectPath}/participants/:participantId/enrollments`,
  },
  "referrers.endEnrollment": {
    method: "POST",
    path: `${projectPath}/enrollments/:enrollmentId/end`,
  },
  "referrers.createRefCode": {
    method: "POST",
    path: `${projectPath}/referral-codes`,
  },
  "referrers.createLink": {
    method: "POST",
    path: `${projectPath}/referral-links`,
  },
  "links.getAll": { method: "GET", path: `${projectPath}/referral-links` },
  "links.update": {
    method: "POST",
    path: `${projectPath}/referral-links/:linkId`,
  },
  "referrals.getAll": { method: "GET", path: `${projectPath}/referrals` },
  "referrals.getById": { method: "GET", path: `${projectPath}/referrals/:id` },
  "referrals.record": { method: "POST", path: `${projectPath}/referrals` },
  "referrals.void": {
    method: "POST",
    path: `${projectPath}/referrals/:referralId/void`,
  },
  "events.getAll": { method: "GET", path: `${projectPath}/events` },
  "events.getById": { method: "GET", path: `${projectPath}/events/:id` },
  "events.diagnosis": {
    method: "GET",
    path: `${projectPath}/events/:eventId/diagnosis`,
  },
  "events.purchases": { method: "GET", path: `${projectPath}/purchases` },
  "events.purchaseTotals": {
    method: "GET",
    path: `${projectPath}/purchase-totals`,
  },
  "rewards.getAll": { method: "GET", path: `${projectPath}/rewards` },
  "rewards.getById": { method: "GET", path: `${projectPath}/rewards/:id` },
  "rewards.void": {
    method: "POST",
    path: `${projectPath}/rewards/:rewardId/void`,
  },
  "rewards.fulfill": {
    method: "POST",
    path: `${projectPath}/rewards/:rewardId/fulfillment`,
  },
  "rewards.revoke": {
    method: "POST",
    path: `${projectPath}/rewards/:rewardId/revocation`,
  },
  "rewards.evaluations": {
    method: "GET",
    path: `${projectPath}/reward-evaluations`,
  },
  "rewards.adjustments": {
    method: "GET",
    path: `${projectPath}/reward-adjustments`,
  },
  "benefitRules.getByProgram": {
    method: "GET",
    path: `${projectPath}/programs/:programId/benefit-rules`,
  },
  "benefitRules.create": {
    method: "POST",
    path: `${projectPath}/benefit-rules`,
  },
  "benefitRules.terms": {
    method: "GET",
    path: `${projectPath}/benefit-rules/:ruleId/terms`,
  },
  "benefitRules.publishTerms": {
    method: "POST",
    path: `${projectPath}/benefit-rules/:ruleId/terms`,
  },
  "benefitRules.rename": {
    method: "PUT",
    path: `${projectPath}/benefit-rules/:ruleId/name`,
  },
  "customUnits.getAll": { method: "GET", path: `${projectPath}/custom-units` },
  "customUnits.create": { method: "POST", path: `${projectPath}/custom-units` },
  "customUnits.update": {
    method: "PATCH",
    path: `${projectPath}/custom-units/:key`,
  },
  "customUnits.remove": {
    method: "POST",
    path: `${projectPath}/custom-units/:key/remove`,
  },
  "webhooks.getAll": { method: "GET", path: `${projectPath}/webhooks` },
  "webhooks.create": { method: "POST", path: `${projectPath}/webhooks` },
  "webhooks.update": {
    method: "PATCH",
    path: `${projectPath}/webhooks/:endpointId`,
  },
  "webhooks.remove": {
    method: "POST",
    path: `${projectPath}/webhooks/:endpointId/remove`,
  },
  "webhooks.rotateSecret": {
    method: "POST",
    path: `${projectPath}/webhooks/:endpointId/rotate-secret`,
  },
  "webhooks.sendTest": {
    method: "POST",
    path: `${projectPath}/webhooks/:endpointId/test`,
  },
  "webhooks.deliveries": {
    method: "GET",
    path: `${projectPath}/webhook-deliveries`,
  },
  "webhooks.attempts": {
    method: "GET",
    path: `${projectPath}/webhook-deliveries/:deliveryId/attempts`,
  },
  "webhooks.resend": {
    method: "POST",
    path: `${projectPath}/webhook-deliveries/:deliveryId/resend`,
  },
  "deliverySettings.get": {
    method: "GET",
    path: `${projectPath}/programs/:programId/delivery-settings`,
  },
  "deliverySettings.update": {
    method: "PUT",
    path: `${projectPath}/programs/:programId/delivery-settings`,
  },
  "search.global": { method: "GET", path: `${projectPath}/search` },
} as const satisfies Record<ConsoleOperation, ConsoleRoute>;

export { fillPath, pathParams } from "../../path-params";

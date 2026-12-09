import { z } from "zod";
import { apiErrorStatus } from "@refref/api-contracts";
import {
  currentWebhookApiVersion,
  webhookEventTypes,
  type WebhookEventType,
} from "@refref/types";
import {
  catalogOperations,
  publishAttributionPolicySchema,
} from "@refref/referral";
import {
  captureResponseSchema,
  captureSchema,
  createBenefitRuleSchema,
  createCustomUnitSchema,
  customUnitSchema,
  fulfillRewardSchema,
  identifyResponseSchema,
  identifySchema,
  publicRewardSchema,
  publicWebhookEndpointSchema,
  updateCustomUnitShape,
  createWebhookEndpointSchema,
  webhookEventDescriptions,
  webhookEventExample,
  webhookEventSchema,
  webhookEventSchemas,
  createReferralCodeSchema,
  createReferralLinkSchema,
  endEnrollmentSchema,
  enrollParticipantSchema,
  paidHistoryEvidenceIntakeSchema,
  participantSchema,
  publishRewardTermsSchema,
  rekeyParticipantSchema,
  eventIntakeSchema,
  purchaseAdjustmentInputSchema,
  subscriptionFactIntakeSchema,
  upsertParticipantSchema,
  v1ErrorCodeSchema,
  v1ErrorSchema,
  widgetInitResponseSchema,
  widgetReferralsResponseSchema,
  widgetRewardsResponseSchema,
} from "@refref/api-contracts/v1";

/**
 * A Zod contract as an openapi.yaml schema component. The `$defs` references
 * of z.toJSONSchema are relative to its root, so they are rewritten to point
 * into the component.
 */
export function jsonSchemaComponent(
  name: string,
  schema: z.ZodType,
  io: "input" | "output",
) {
  const json = JSON.stringify({
    ...z.toJSONSchema(schema, { io }),
    $schema: undefined,
  }).replaceAll('"#/$defs/', `"#/components/schemas/${name}/$defs/`);
  return z.record(z.string(), z.unknown()).parse(JSON.parse(json));
}

/**
 * Request bodies. An operation that takes an ID from its path has a body
 * without that ID; the contract test adds the path parameter back and compares
 * the whole contract.
 */
const requestBodies = {
  eventIntakeSchema,
  subscriptionFactIntakeSchema,
  paidHistoryEvidenceIntakeSchema,
  identifySchema,
  captureSchema,
  createBenefitRuleSchema,
  publishRewardTermsInput: publishRewardTermsSchema.omit({ ruleId: true }),
  purchaseAdjustmentInputSchema,
  enrollParticipantInput: enrollParticipantSchema,
  endEnrollmentInput: endEnrollmentSchema.omit({ enrollmentId: true }),
  createReferralCodeInput: createReferralCodeSchema,
  createReferralLinkInput: createReferralLinkSchema,
  publishAttributionPolicyInput: publishAttributionPolicySchema,
  createCustomUnitSchema,
  updateCustomUnitInput: updateCustomUnitShape.omit({ key: true }),
  fulfillRewardInput: fulfillRewardSchema.omit({ rewardId: true }),
  upsertParticipantInput: upsertParticipantSchema,
  rekeyParticipantInput: rekeyParticipantSchema,
  createWebhookEndpointSchema,
} satisfies Record<string, z.ZodType>;

const success = { success: z.literal(true) };
const next = z
  .string()
  .nullable()
  .meta({ description: "The cursor of the following page, or null." });

/** Each `/v1` code with its status, from the one code-to-status record. */
const v1ErrorStatuses = v1ErrorCodeSchema.options
  .map((code) => `${code} ${apiErrorStatus[code]}`)
  .join(", ");

/** Response bodies that a shared client schema describes. */
const responseBodies = {
  IdentifyResponse: identifyResponseSchema.meta({
    description:
      "The result of the form of the body: for { handle, participant }, the identification of the handle to the participant (identificationId, handle, identifiedAt, participantId); for { handle, reference }, the identification of the handle to the reference (identificationId, handle, identifiedAt, reference); for { reference, participant }, the resolved reference and its participant (reference, participantId), with no identification. A repeated call with the same target returns the first result.",
  }),
  CaptureResponse: captureResponseSchema.meta({
    description:
      "The handle of the browser. Keep it in a first-party cookie and send it with POST /v1/identify or the identify field of a signup. app is present only when a store redirect of the Project is on (the Android redirect or the iOS interstitial): the identifiers, the switches of the Android redirect to Google Play and the iOS interstitial, the Project's brand, and showBranding, the Widget's \"Powered by RefRef\" rule for the Program of the click. The landing script uses it on a phone.",
  }),
  WidgetResponse: widgetInitResponseSchema.meta({
    description:
      "Every response gives the projectId of the token's Program and the participantId of the participant that the Widget token names. Enrolled responses contain full presentation settings, canonical referral links, the offer of the Program (the referrer and referee terms in force, as data), and latestRewardAt, the newest Reward of the participant that is not voided. Not-enrolled responses have no links or enrollment; their history is the Program of the token when the participant was enrolled in it, for its Rewards tab, or else null.",
  }),
  WidgetReferralsResponse: widgetReferralsResponseSchema.meta({
    description:
      "The referrals where the participant that the Widget token names is the referrer, newest first. label is a short form of the referee's name, or null; a response never has a referee's external ID, email, or participant ID. nextCursor is the cursor of the following page, or null.",
  }),
  WidgetRewardsResponse: widgetRewardsResponseSchema.meta({
    description:
      "The Rewards that credit the participant that the Widget token names, as the referrer or as the referee, newest first, each with its Widget status. summary has the totals of the participant in the Program on the first page, and is null on a later page. A response never has a void reason or a Purchase.",
  }),
  ParticipantResponse: participantSchema.extend(success).meta({
    description:
      "The participant that the body names, with its current external ID, name, and email after the call.",
  }),
  CustomUnitResponse: customUnitSchema.extend(success),
  CustomUnitsResponse: z.object({
    customUnits: z.array(customUnitSchema),
    ...success,
  }),
  RewardResponse: publicRewardSchema.extend(success).meta({
    description:
      "A Reward with its fulfillment status. One of money, discount, and custom is set, as benefitKind says. A custom reward is a quantity of a custom unit. delivery.method says how your product delivers the Reward: operator or manual.",
  }),
  RewardsResponse: z.object({
    rewards: z.array(publicRewardSchema),
    next,
    ...success,
  }),
  WebhookEventsResponse: z
    .object({ events: z.array(webhookEventSchema), next, ...success })
    .meta({
      description:
        "Webhook events in commit order. A webhook delivery sends one event in this envelope, signed with the Standard Webhooks headers webhook-id, webhook-timestamp, and webhook-signature.",
    }),
  WebhookEndpointResponse: z
    .object({
      endpoint: publicWebhookEndpointSchema,
      secret: z.string(),
      ...success,
    })
    .meta({
      description:
        "The new endpoint and its signing secret (whsec_...). The secret shows only in this response.",
    }),
  WebhookEndpointsResponse: z.object({
    endpoints: z.array(publicWebhookEndpointSchema),
    ...success,
  }),
  WebhookEndpointDeletedResponse: z.object({ id: z.string(), ...success }),
  ErrorResponse: v1ErrorSchema.meta({
    description: `Every API error body. Each code has one status: ${v1ErrorStatuses}. A request that fails schema validation gets VALIDATION_ERROR, and details lists its field issues. A Fastify or Node.js 4xx error, such as a malformed JSON body or URL, keeps its own status with INVALID_REQUEST. requestId identifies the request; give it when you report a problem. A request that Node.js refuses before routing has no requestId. New codes can be added: handle an unknown code by its HTTP status. The message is for people.`,
  }),
} satisfies Record<string, z.ZodType>;

/** `participant.created` becomes `ParticipantCreated`. */
const pascalCase = (type: WebhookEventType) =>
  type
    .split(/[._]/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("");
const webhookEventComponentName = (type: WebhookEventType) =>
  `${pascalCase(type)}Event`;

/**
 * One component for each webhook event type: its envelope as
 * JSON Schema, with a sample event.
 */
const webhookEvents = Object.fromEntries(
  webhookEventTypes.map((type) => [
    webhookEventComponentName(type),
    webhookEventSchemas[type].meta({
      description: webhookEventDescriptions[type],
      examples: [
        {
          id: "wev_example",
          type,
          apiVersion: currentWebhookApiVersion,
          occurredAt: "2026-10-04T12:00:00.000Z",
          projectId: "prj_example",
          environment: "live",
          data: webhookEventExample(type, "prj_example"),
        },
      ],
    }),
  ]),
);

/** The components that `pnpm -F @refref/api openapi:generate` writes. */
export const generatedComponents: Record<
  string,
  Record<string, unknown>
> = Object.fromEntries([
  ...Object.entries(requestBodies).map(
    ([name, schema]) =>
      [name, jsonSchemaComponent(name, schema, "input")] as const,
  ),
  ...Object.entries({ ...responseBodies, ...webhookEvents }).map(
    ([name, schema]) =>
      [name, jsonSchemaComponent(name, schema, "output")] as const,
  ),
]);

const signatureHeaders = [
  [
    "webhook-id",
    "The event ID. Every delivery of an event has the same one; deduplicate on it.",
  ],
  [
    "webhook-timestamp",
    "Unix seconds when RefRef signed the request. Refuse an old timestamp.",
  ],
  [
    "webhook-signature",
    "One v1,<base64 HMAC-SHA256> for each active secret, separated by spaces, of <webhook-id>.<webhook-timestamp>.<raw body>. The key is the base64 text after whsec_ in the endpoint secret.",
  ],
].map(([name, description]) => ({
  name,
  in: "header",
  required: true,
  description,
  schema: { type: "string" },
}));

/**
 * The `webhooks` section that `openapi:generate` writes: one
 * operation for each event type, signed with the Standard Webhooks headers.
 */
export const generatedWebhooks = Object.fromEntries(
  webhookEventTypes.map((type) => [
    type,
    {
      post: {
        operationId: `${pascalCase(type).replace(/^./, (first) => first.toLowerCase())}Webhook`,
        description: `${webhookEventDescriptions[type]} RefRef POSTs the event to each enabled endpoint of the Project that subscribes to ${type}, and retries for about 72 hours until the endpoint answers 2xx.`,
        parameters: signatureHeaders,
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: `#/components/schemas/${webhookEventComponentName(type)}`,
              },
            },
          },
        },
        responses: {
          "2XX": {
            description:
              type === "reward.earned"
                ? "Received. On an on_delivery endpoint, a 202 only acknowledges the Reward; another 2xx also records its fulfillment."
                : "Received.",
          },
        },
      },
    },
  ]),
);

/**
 * The catalog routes whose paths openapi.yaml writes by hand,
 * with richer response schemas. `openapi:generate` writes the other catalog
 * routes from the catalog.
 */
const handDocumented = new Set([
  "POST /v1/enrollments",
  "POST /v1/enrollments/{enrollmentId}/end",
  "POST /v1/referral-codes",
  "POST /v1/referral-links",
  "POST /v1/benefit-rules",
  "POST /v1/benefit-rules/{ruleId}/terms",
  "GET /v1/custom-units",
  "POST /v1/custom-units",
  "PATCH /v1/custom-units/{key}",
  "GET /v1/rewards",
  "GET /v1/rewards/{rewardId}",
  "GET /v1/webhook-endpoints",
  "POST /v1/webhook-endpoints",
  "DELETE /v1/webhook-endpoints/{endpointId}",
]);

/** `listPrograms` becomes `ListProgramsInput`. */
const inputComponentName = (name: string) =>
  `${name.charAt(0).toUpperCase()}${name.slice(1)}Input`;

const json = z.record(z.string(), z.unknown());
const generatedOperations = catalogOperations.flatMap((operation) => {
  const path = `/v1${operation.api.path.replace(/:(\w+)/g, "{$1}")}`;
  const key = `${operation.api.method} ${path}`;
  if (handDocumented.has(key)) return [];
  const input = jsonSchemaComponent("", operation.input, "input");
  return [
    {
      operation,
      api: operation.api,
      path,
      key,
      // Computed once for the body component and the path item.
      bodyless:
        operation.api.method === "GET" || operation.api.method === "DELETE",
      pathFields: [...path.matchAll(/\{(\w+)\}/g)].flatMap((match) =>
        match[1] ? [match[1]] : [],
      ),
      properties: json.parse(input.properties ?? {}),
      required: z.array(z.string()).parse(input.required ?? []),
    },
  ];
});

/** The error statuses of each generated route, besides the 401 of its key. */
export const generatedErrorStatuses: Record<string, number[]> =
  Object.fromEntries(
    generatedOperations.map(({ key }) => [key, [400, 403, 404, 409]]),
  );

/** The input contract of each generated route, for the contract test. */
export const generatedRequestContracts: Record<string, z.ZodType> =
  Object.fromEntries(
    generatedOperations
      .filter(
        ({ operation }) =>
          Object.keys(
            z.toJSONSchema(operation.input, { io: "input" }).properties ?? {},
          ).length > 0,
      )
      .map(({ key, operation }) => [key, operation.input]),
  );

const errorResponse = (description: string) => ({
  description,
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/ErrorResponse" },
    },
  },
});

/** The request body components of the generated routes. */
export const generatedBodyComponents: Record<
  string,
  Record<string, unknown>
> = Object.fromEntries(
  generatedOperations.flatMap(({ operation, bodyless, pathFields }) => {
    if (bodyless) return [];
    const name = inputComponentName(operation.name);
    // A named component: its `$defs` references point into it.
    const schema = jsonSchemaComponent(name, operation.input, "input");
    const properties = json.parse(schema.properties ?? {});
    for (const field of pathFields) delete properties[field];
    const required = z
      .array(z.string())
      .parse(schema.required ?? [])
      .filter((field) => !pathFields.includes(field));
    return [[name, { ...schema, properties, required }]];
  }),
);

/**
 * The paths that `openapi:generate` writes for the catalog routes: path and
 * query parameters from the input contract, a body component, the result
 * envelope, and the error statuses.
 */
export const generatedPaths: Record<string, Record<string, unknown>> = {};
for (const {
  operation,
  api,
  path,
  bodyless,
  pathFields,
  properties,
  required,
} of generatedOperations) {
  const parameters = [
    ...pathFields.map((name) => ({
      name,
      in: "path",
      required: true,
      schema: properties[name] ?? { type: "string" },
    })),
    ...(bodyless
      ? Object.entries(properties)
          .filter(([name]) => !pathFields.includes(name))
          .map(([name, schema]) => ({
            name,
            in: "query",
            ...(required.includes(name) && { required: true }),
            schema,
          }))
      : []),
  ];
  const result = operation.response
    ? // The wire form of a Console response is the input side of its codecs.
      jsonSchemaComponent("", operation.response, "input")
    : { type: "object" };
  const spread = result as { properties?: unknown; required?: unknown };
  const responseSchema =
    api.result === "data"
      ? {
          type: "object",
          properties: {
            success: { type: "boolean", const: true },
            data: result,
          },
          required: ["success", "data"],
        }
      : // A spread result has its fields beside `success`.
        {
          type: "object",
          properties: {
            success: { type: "boolean", const: true },
            ...json.parse(spread.properties ?? {}),
          },
          ...(spread.required !== undefined && {
            required: [
              "success",
              ...z.array(z.string()).parse(spread.required),
            ],
          }),
        };
  generatedPaths[path] = {
    ...generatedPaths[path],
    [api.method.toLowerCase()]: {
      operationId: operation.name,
      tags: ["Management"],
      description: `${operation.description}${operation.access === "write" ? " A write applies at once." : ""}${operation.permissions ? ` Needs the ${operation.permissions.map((needed) => needed.join(":")).join(" and ")} key permission.` : ""}`,
      security: [{ WorkspaceApiKey: [] }],
      ...(parameters.length > 0 && { parameters }),
      ...(!bodyless && {
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: `#/components/schemas/${inputComponentName(operation.name)}`,
              },
            },
          },
        },
      }),
      responses: {
        "200": {
          description: "Success.",
          content: { "application/json": { schema: responseSchema } },
        },
        "400": errorResponse("The request does not match the contract."),
        "401": errorResponse("A missing, invalid, or unscoped API key."),
        "403": errorResponse(
          "The key does not have the permission, or the Project is of the other environment.",
        ),
        "404": errorResponse(
          "No such record in a Project that the key reaches.",
        ),
        "409": errorResponse("The change conflicts with the current state."),
      },
    },
  };
}

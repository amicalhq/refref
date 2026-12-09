import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { connect } from "node:net";
import { text } from "node:stream/consumers";
import type {
  FastifyInstance,
  FastifyServerOptions,
  InjectOptions,
} from "fastify";
import { Effect } from "effect";
import { z } from "zod";
import type { DBType } from "@refref/coredb";
import {
  publishAttributionPolicySchema,
  ReferralError,
  type identifyHandle,
  type intakeEvent,
} from "@refref/referral";
import { eventProcessingReasons, processingStates } from "@refref/types";
import {
  captureResponseSchema,
  captureSchema,
  createBenefitRuleSchema,
  createCustomUnitSchema,
  fulfillRewardSchema,
  getRewardSchema,
  identifyResponseSchema,
  identifySchema,
  listCustomUnitsSchema,
  listWebhookEventsSchema,
  createWebhookEndpointSchema,
  listWebhookEndpointsSchema,
  deleteWebhookEndpointSchema,
  listRewardsSchema,
  updateCustomUnitSchema,
  createReferralCodeSchema,
  createReferralLinkSchema,
  endEnrollmentSchema,
  enrollParticipantSchema,
  eventIntakeSchema,
  paidHistoryEvidenceIntakeSchema,
  participantSchema,
  publishRewardTermsSchema,
  purchaseAdjustmentInputSchema,
  rekeyParticipantSchema,
  subscriptionFactIntakeSchema,
  trackResponseSchema,
  upsertParticipantSchema,
  widgetInitResponseSchema,
  widgetActivityQuerySchema,
  widgetReferralsResponseSchema,
  widgetRewardsResponseSchema,
} from "@refref/api-contracts/v1";
import { parse } from "yaml";
import {
  generatedBodyComponents,
  generatedComponents,
  generatedErrorStatuses,
  generatedPaths,
  generatedRequestContracts,
  generatedWebhooks,
  jsonSchemaComponent,
} from "../scripts/openapi-components.js";
import { buildApp } from "../src/app.js";
import { silentProductionEnv } from "./utils/env.js";
import {
  captureApp,
  fullAccessKeyPermissions,
  makeDb,
  requestId,
  widgetActivity,
  widgetInit,
  widgetToken,
} from "./utils/fixtures.js";

const { registeredRoutes, verifyApiKey, services } = vi.hoisted(() => ({
  registeredRoutes: new Set<string>(),
  verifyApiKey: vi.fn(),
  services: {
    intakeEvent: vi.fn(),
    identifyHandle: vi.fn(),
    rekeyParticipant: vi.fn(),
    captureHandle: vi.fn(),
    initializeWidget: vi.fn(),
    widgetReferrals: vi.fn(),
    widgetRewards: vi.fn(),
  },
}));

// Record every route that buildApp registers, including plugin routes.
vi.mock("fastify", async (importOriginal) => {
  const fastify = await importOriginal<typeof import("fastify")>();
  return {
    ...fastify,
    default: (options?: FastifyServerOptions) =>
      fastify.default(options).addHook("onRoute", ({ method, url }) => {
        for (const verb of [method].flat())
          registeredRoutes.add(`${verb} ${url}`);
      }),
  };
});
vi.mock("@refref/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@refref/auth")>()),
  getAuth: () => ({ api: { verifyApiKey } }),
}));
vi.mock("@refref/referral", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@refref/referral")>()),
  ...services,
}));

type JsonSchema = Record<string, unknown>;
const jsonSchema = z.record(z.string(), z.unknown());
const reference = z.object({ $ref: z.string() });
const content = z.object({ schema: jsonSchema });
const operationSchema = z.object({
  security: z.array(z.record(z.string(), z.array(z.string()))).optional(),
  parameters: z
    .array(
      z.object({
        name: z.string(),
        in: z.enum(["path", "query", "header", "cookie"]),
        required: z.boolean().optional(),
        schema: jsonSchema,
      }),
    )
    .optional(),
  requestBody: z
    .object({
      content: z.object({
        "application/json": z.object({ schema: reference }),
      }),
    })
    .optional(),
  responses: z.record(
    z.string(),
    z.object({ content: z.record(z.string(), content).optional() }),
  ),
});
type Operation = z.infer<typeof operationSchema>;

const openapi = z
  .object({
    paths: z.record(z.string(), z.record(z.string(), operationSchema)),
    components: z.object({ schemas: z.record(z.string(), jsonSchema) }),
  })
  .parse(
    parse(readFileSync(new URL("../openapi.yaml", import.meta.url), "utf8")),
  );
const operations = new Map<string, Operation>(
  Object.entries(openapi.paths).flatMap(([path, item]) =>
    Object.entries(item).map(([method, operation]) => [
      `${method.toUpperCase()} ${path}`,
      operation,
    ]),
  ),
);

function operation(key: string): Operation {
  const found = operations.get(key);
  if (!found) throw new Error(`openapi.yaml does not document ${key}`);
  return found;
}

/** The name and schema of the component that a `$ref` names. */
function component(ref: string): [string, JsonSchema] {
  const name = ref.replace(/^#\/components\/schemas\//, "");
  const schema = openapi.components.schemas[name];
  if (!schema) throw new Error(`Unresolved $ref ${ref}`);
  return [name, schema];
}

/**
 * The documented input of an operation as one object schema, as the route
 * gives it to the service: the JSON body (or no body) with the path and query
 * parameters. Without a body, the parameters form a closed object, because
 * each service contract is strict. The top-level required list is sorted.
 */
function documentedInput(documented: Operation): [string, JsonSchema] {
  const media = documented.requestBody?.content["application/json"];
  const [name, body] = media
    ? component(media.schema.$ref)
    : [
        "",
        {
          type: "object",
          properties: {},
          required: [],
          additionalProperties: false,
        },
      ];
  const parameters = (documented.parameters ?? []).filter(
    (parameter) => parameter.in === "path" || parameter.in === "query",
  );
  if (parameters.length === 0) return [name, sortRequired(body)];
  const properties = jsonSchema.parse(body.properties);
  for (const parameter of parameters) {
    // The route overwrites body fields with path values, so a duplicate is drift.
    if (parameter.name in properties)
      throw new Error(`${parameter.name} is both a parameter and a body field`);
    properties[parameter.name] = parameter.schema;
  }
  const required = [
    ...z.array(z.string()).parse(body.required ?? []),
    ...parameters
      .filter((parameter) => parameter.required)
      .map((parameter) => parameter.name),
  ];
  // z.toJSONSchema leaves out an empty required list.
  const { required: _required, ...rest } = body;
  return [
    name,
    sortRequired({
      ...rest,
      properties,
      ...(required.length > 0 && { required }),
    }),
  ];
}

function sortRequired(schema: JsonSchema): JsonSchema {
  const required = z.array(z.string()).optional().parse(schema.required);
  return required ? { ...schema, required: [...required].sort() } : schema;
}

/**
 * Checks a response body against every keyword of the component that `ref`
 * names. z.fromJSONSchema resolves only `#/$defs` references, so the component
 * reference is resolved here; response components have no other references.
 */
function documentedParse(body: unknown, ref: string) {
  return z.fromJSONSchema(component(ref)[1]).safeParse(body);
}

/**
 * Routes that openapi.yaml does not describe. Health (GET /, GET /health) and
 * the document route (GET /openapi) are documented, so they are compared.
 */
const undocumentedRoutes = new Set([
  // @fastify/cors answers preflight requests for every path.
  "OPTIONS *",
]);
// Fastify adds a HEAD route for each GET route (exposeHeadRoutes).
const isImplicitHead = (route: string, routes: Set<string>) =>
  route.startsWith("HEAD ") && routes.has(route.replace(/^HEAD /, "GET "));

/**
 * The contract that validates the input of each operation, from
 * @refref/api-contracts or @refref/referral.
 */
const requestContracts = {
  "POST /v1/track/events": eventIntakeSchema,
  "POST /v1/subscriptions/facts": subscriptionFactIntakeSchema,
  "POST /v1/identify": identifySchema,
  "POST /v1/capture": captureSchema,
  "POST /v1/evidence/paid-history": paidHistoryEvidenceIntakeSchema,
  "POST /v1/benefit-rules": createBenefitRuleSchema,
  "POST /v1/benefit-rules/{ruleId}/terms": publishRewardTermsSchema,
  "POST /v1/purchase-adjustments": purchaseAdjustmentInputSchema,
  "GET /v1/widget/referrals": widgetActivityQuerySchema,
  "GET /v1/widget/rewards": widgetActivityQuerySchema,
  "POST /v1/enrollments": enrollParticipantSchema,
  "POST /v1/enrollments/{enrollmentId}/end": endEnrollmentSchema,
  "PUT /v1/participants": upsertParticipantSchema,
  "POST /v1/participants/rekey": rekeyParticipantSchema,
  "POST /v1/referral-codes": createReferralCodeSchema,
  "POST /v1/referral-links": createReferralLinkSchema,
  "POST /v1/attribution/policies": publishAttributionPolicySchema,
  "GET /v1/custom-units": listCustomUnitsSchema,
  "POST /v1/custom-units": createCustomUnitSchema,
  "PATCH /v1/custom-units/{key}": updateCustomUnitSchema,
  "GET /v1/rewards": listRewardsSchema,
  "GET /v1/rewards/{rewardId}": getRewardSchema,
  "POST /v1/rewards/{rewardId}/fulfillment": fulfillRewardSchema,
  "POST /v1/rewards/{rewardId}/revocation": fulfillRewardSchema,
  "GET /v1/webhook-events": listWebhookEventsSchema,
  "GET /v1/webhook-endpoints": listWebhookEndpointsSchema,
  "POST /v1/webhook-endpoints": createWebhookEndpointSchema,
  "DELETE /v1/webhook-endpoints/{endpointId}": deleteWebhookEndpointSchema,
  // The catalog routes that openapi:generate writes.
  ...generatedRequestContracts,
} satisfies Record<string, z.ZodType>;
/**
 * Operations with input that no shared contract validates: the route-local
 * reward-rules query and the unvalidated Program path ID. These are not compared.
 */
const privateContracts = ["GET /v1/reward-rules"];

/**
 * Error statuses that a canonical route (referral-intake.ts) returns for a
 * ReferralError of its service. Each service runs in `operation`: 400 for its
 * contract and 404 for a Project outside the key's Workspace. 409 needs a
 * CONFLICT or FACTS_CONFLICT failure, or a unique or exclusion violation that
 * no lock prevents. The route itself adds 401, which a credential case tests.
 */
const serviceErrorStatuses = Object.fromEntries([
  ...Object.entries(generatedErrorStatuses),
  ...[
    "POST /v1/subscriptions/facts",
    // A handle identified to another participant.
    "POST /v1/identify",
    "POST /v1/evidence/paid-history",
    "POST /v1/benefit-rules",
    "POST /v1/purchase-adjustments",
    "POST /v1/enrollments",
    "POST /v1/enrollments/{enrollmentId}/end",
    "POST /v1/referral-links",
    "POST /v1/attribution/policies",
    // A participant that another call creates at the same time.
    "PUT /v1/participants",
    // A new ID that a participant holds or retired.
    "POST /v1/participants/rekey",
    // A key that exists, or a fulfillment with other facts.
    "POST /v1/custom-units",
    "POST /v1/rewards/{rewardId}/fulfillment",
    "POST /v1/rewards/{rewardId}/revocation",
  ].map((key): [string, number[]] => [key, [400, 403, 404, 409]]),
  // Also 422: a type that no benefit rule of the Project names.
  ...["POST /v1/track/events"].map((key): [string, number[]] => [
    key,
    [400, 403, 404, 409, 422],
  ]),
  // No 409: a read, a new random ID, or unique keys under a participant or
  // rule lock. A new participant is inserted with ON CONFLICT DO NOTHING.
  ...[
    "POST /v1/referral-codes",
    "POST /v1/benefit-rules/{ruleId}/terms",
    "GET /v1/custom-units",
    "PATCH /v1/custom-units/{key}",
    "GET /v1/rewards",
    "GET /v1/rewards/{rewardId}",
    "GET /v1/webhook-events",
    // A subscription takes a new random ID.
    "GET /v1/webhook-endpoints",
    "POST /v1/webhook-endpoints",
    "DELETE /v1/webhook-endpoints/{endpointId}",
    // A cursor that is not valid, a Program of another Project or kind.
    "GET /v1/widget/referrals",
    "GET /v1/widget/rewards",
  ].map((key): [string, number[]] => [key, [400, 403, 404]]),
]);
const healthRoutes = ["GET /", "GET /health"];

const accepted: Effect.Success<ReturnType<typeof intakeEvent>> = {
  eventId: "event-a",
  participantId: "participant-a",
  processingState: "pending",
  processingReason: null,
};
const identification: Effect.Success<ReturnType<typeof identifyHandle>> = {
  identificationId: "identification-a",
  handle: "hdl_browser",
  participantId: "participant-a",
  identifiedAt: "2026-10-07T12:00:00.000Z",
};
const flow = {
  key: "magic-link-digest",
  expiresAt: "2026-10-08T12:00:00.000Z",
  resolvedAt: null,
};
/** The other two forms of POST /v1/identify. */
const referenceResults: Effect.Success<ReturnType<typeof identifyHandle>>[] = [
  {
    identificationId: "identification-b",
    handle: "hdl_flow",
    identifiedAt: "2026-10-07T12:00:00.000Z",
    reference: flow,
  },
  {
    reference: { ...flow, resolvedAt: "2026-10-07T12:05:00.000Z" },
    participantId: "participant-a",
  },
];

describe("OpenAPI contract", () => {
  let app: FastifyInstance;
  let db: ReturnType<typeof makeDb>;

  beforeAll(async () => {
    verifyApiKey.mockResolvedValue({
      valid: true,
      key: {
        id: "key-a",
        referenceId: "workspace-a",
        configId: "live",
        enabled: true,
        permissions: fullAccessKeyPermissions,
      },
    });
    services.intakeEvent.mockReturnValue(Effect.succeed(accepted));
    services.identifyHandle.mockReturnValue(Effect.succeed(identification));
    services.captureHandle.mockReturnValue(
      Effect.succeed({ handle: "hdl_browser" }),
    );
    services.initializeWidget.mockReturnValue(
      Effect.succeed(widgetInit.enrolled),
    );
    services.widgetReferrals.mockReturnValue(
      Effect.succeed(widgetActivity.referrals),
    );
    services.widgetRewards.mockReturnValue(
      Effect.succeed(widgetActivity.rewards),
    );
    db = makeDb();
    app = await buildApp({
      env: silentProductionEnv,
      db: db as unknown as DBType,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("registers exactly the operations that openapi.yaml documents", () => {
    const registered = [...registeredRoutes]
      .filter(
        (route) =>
          !undocumentedRoutes.has(route) &&
          !isImplicitHead(route, registeredRoutes),
      )
      .map((route) => route.replace(/:(\w+)/g, "{$1}"));
    expect(registered.sort()).toEqual([...operations.keys()].sort());
    for (const route of undocumentedRoutes)
      expect(registeredRoutes).toContain(route);
  });

  it("classifies every documented operation that has input", () => {
    const withInput = [...operations]
      .filter(
        ([, documented]) =>
          documented.requestBody !== undefined ||
          (documented.parameters ?? []).length > 0,
      )
      .map(([key]) => key);
    expect(
      [...Object.keys(requestContracts), ...privateContracts].sort(),
    ).toEqual(withInput.sort());
  });

  it("describes every form of the identify response", () => {
    const documented = z
      .object({
        paths: z.object({
          "/v1/identify": z.object({
            post: z.object({
              responses: z.object({
                "200": z.object({ description: z.string() }),
              }),
            }),
          }),
        }),
        components: z.object({
          schemas: z.object({
            IdentifyResponse: z.object({ description: z.string() }),
          }),
        }),
      })
      .parse(
        parse(
          readFileSync(new URL("../openapi.yaml", import.meta.url), "utf8"),
        ),
      );
    const { description } = documented.components.schemas.IdentifyResponse;
    for (const form of [
      "{ handle, participant }",
      "{ handle, reference }",
      "{ reference, participant }",
    ])
      expect(description).toContain(form);
    expect(
      documented.paths["/v1/identify"].post.responses["200"].description,
    ).toContain("resolved reference");
  });

  // After a contract change, run `pnpm -F @refref/api openapi:generate`.
  it.each(
    Object.entries({ ...generatedComponents, ...generatedBodyComponents }),
  )("openapi.yaml contains the generated %s component", (name, generated) => {
    expect(openapi.components.schemas[name]).toEqual(generated);
  });

  it("openapi.yaml contains the generated webhooks section", () => {
    const document = z
      .object({ webhooks: z.record(z.string(), z.unknown()) })
      .parse(
        parse(
          readFileSync(new URL("../openapi.yaml", import.meta.url), "utf8"),
        ),
      );
    expect(document.webhooks).toEqual(generatedWebhooks);
  });

  it.each(Object.entries(generatedPaths))(
    "openapi.yaml contains the generated catalog path %s",
    (path, methods) => {
      for (const [method, generated] of Object.entries(methods))
        expect(
          z
            .object({
              paths: z.record(z.string(), z.record(z.string(), z.unknown())),
            })
            .parse(
              parse(
                readFileSync(
                  new URL("../openapi.yaml", import.meta.url),
                  "utf8",
                ),
              ),
            ).paths[path]?.[method],
        ).toEqual(generated);
    },
  );

  it.each(Object.entries(requestContracts))(
    "%s documents the whole input schema of its contract",
    (key, contract) => {
      const [name, documented] = documentedInput(operation(key));
      expect(documented).toEqual(
        sortRequired(jsonSchemaComponent(name, contract, "input")),
      );
    },
  );

  // The hand-written TrackResponse lists two value sets of @refref/types.
  // The generated components take theirs from the contracts.
  it("TrackResponse lists the processing states and Event reasons of @refref/types", () => {
    const { properties } = z
      .object({
        properties: z.record(
          z.string(),
          z.object({ enum: z.array(z.string().nullable()).optional() }),
        ),
      })
      .parse(component("#/components/schemas/TrackResponse")[1]);
    expect(properties.processingState?.enum).toEqual([...processingStates]);
    expect(properties.processingReason?.enum).toEqual([
      ...eventProcessingReasons,
      null,
    ]);
  });

  const responseCases: {
    name: string;
    operation: string;
    request: () => Promise<InjectOptions>;
    before?: () => void;
    client?: z.ZodType;
  }[] = [
    {
      name: "enrolled Widget",
      operation: "POST /v1/widget/init",
      request: async () => ({
        method: "POST",
        url: "/v1/widget/init",
        headers: { authorization: `Bearer ${await widgetToken("program-a")}` },
      }),
      client: widgetInitResponseSchema,
    },
    {
      name: "notEnrolled Widget",
      operation: "POST /v1/widget/init",
      before: () =>
        services.initializeWidget.mockReturnValueOnce(
          Effect.succeed(widgetInit.notEnrolled),
        ),
      request: async (): Promise<InjectOptions> => ({
        method: "POST",
        url: "/v1/widget/init",
        headers: { authorization: `Bearer ${await widgetToken("program-a")}` },
      }),
      client: widgetInitResponseSchema,
    },
    ...(["referrals", "rewards"] as const).map((list) => ({
      name: `Widget ${list}`,
      operation: `GET /v1/widget/${list}`,
      request: async (): Promise<InjectOptions> => ({
        method: "GET",
        url: `/v1/widget/${list}`,
        headers: { authorization: `Bearer ${await widgetToken("program-a")}` },
      }),
      client:
        list === "referrals"
          ? widgetReferralsResponseSchema
          : widgetRewardsResponseSchema,
    })),
    {
      name: "Event intake",
      operation: "POST /v1/track/events",
      request: async (): Promise<InjectOptions> => ({
        method: "POST",
        url: "/v1/track/events",
        headers: { "x-api-key": "key-a" },
        payload: { projectId: "project-a" },
      }),
      client: trackResponseSchema,
    },
    {
      name: "Event intake with identify",
      operation: "POST /v1/track/events",
      before: () =>
        services.intakeEvent.mockReturnValueOnce(
          Effect.succeed({ ...accepted, identified: false }),
        ),
      request: async (): Promise<InjectOptions> => ({
        method: "POST",
        url: "/v1/track/events",
        headers: { "x-api-key": "key-a" },
        payload: { projectId: "project-a" },
      }),
      client: trackResponseSchema,
    },
    {
      name: "identification",
      operation: "POST /v1/identify",
      request: async (): Promise<InjectOptions> => ({
        method: "POST",
        url: "/v1/identify",
        headers: { "x-api-key": "key-a" },
        payload: { projectId: "project-a" },
      }),
      client: identifyResponseSchema,
    },
    ...referenceResults.map((result, index) => ({
      name: index ? "resolved reference" : "identification to a reference",
      operation: "POST /v1/identify",
      before: () =>
        services.identifyHandle.mockReturnValueOnce(Effect.succeed(result)),
      request: async (): Promise<InjectOptions> => ({
        method: "POST",
        url: "/v1/identify",
        headers: { "x-api-key": "key-a" },
        payload: { projectId: "project-a" },
      }),
      client: identifyResponseSchema,
    })),
    {
      name: "participant rekey",
      operation: "POST /v1/participants/rekey",
      before: () =>
        services.rekeyParticipant.mockReturnValueOnce(
          Effect.succeed({
            participantId: "participant-a",
            kind: "individual",
            externalId: "uuid-42",
            name: null,
            email: null,
          }),
        ),
      request: async (): Promise<InjectOptions> => ({
        method: "POST",
        url: "/v1/participants/rekey",
        headers: { "x-api-key": "key-a" },
        payload: { projectId: "project-a" },
      }),
      client: participantSchema,
    },
    {
      name: "handoff exchange",
      operation: "POST /v1/capture",
      request: async (): Promise<InjectOptions> => ({
        method: "POST",
        url: "/v1/capture",
        payload: { handoffToken: "handoff.of.click" },
      }),
      client: captureResponseSchema,
    },
    {
      name: "handoff exchange in a Project with an app",
      operation: "POST /v1/capture",
      before: () =>
        services.captureHandle.mockReturnValueOnce(
          Effect.succeed({ handle: "hdl_browser", app: captureApp }),
        ),
      request: async (): Promise<InjectOptions> => ({
        method: "POST",
        url: "/v1/capture",
        payload: { handoffToken: "handoff.of.click" },
      }),
      client: captureResponseSchema,
    },
    {
      name: "benefit rules",
      operation: "GET /v1/reward-rules",
      request: async () => ({
        method: "GET",
        url: "/v1/reward-rules?projectId=project-a&programId=program-a",
        headers: { "x-api-key": "key-a" },
      }),
    },
    {
      name: "health",
      operation: "GET /health",
      request: async () => ({ method: "GET", url: "/health" }),
    },
  ];

  // Every error body is the documented envelope. A case with
  // an operation is the witness of a status that the route code decides.
  const errorCases: {
    name: string;
    operation?: string;
    code: string;
    status: number;
    before?: () => void;
    request: () => Promise<InjectOptions>;
  }[] = [
    {
      name: "unknown route",
      code: "NOT_FOUND",
      status: 404,
      request: async (): Promise<InjectOptions> => ({
        method: "GET",
        url: "/v1/unknown",
      }),
    },
    {
      name: "Widget init of a loyalty Program",
      operation: "POST /v1/widget/init",
      code: "INVALID_REQUEST",
      status: 400,
      before: () =>
        services.initializeWidget.mockReturnValueOnce(
          Effect.fail(
            new ReferralError({
              code: "invalid",
              message: "The Widget shows only a referral Program.",
            }),
          ),
        ),
      request: async (): Promise<InjectOptions> => ({
        method: "POST",
        url: "/v1/widget/init",
        headers: { authorization: `Bearer ${await widgetToken("program-a")}` },
      }),
    },
    {
      name: "Widget init whose service finds no Project",
      operation: "POST /v1/widget/init",
      code: "NOT_FOUND",
      status: 404,
      before: () =>
        services.initializeWidget.mockReturnValueOnce(
          Effect.fail(
            new ReferralError({
              code: "not_found",
              message: "Project not found.",
            }),
          ),
        ),
      request: async (): Promise<InjectOptions> => ({
        method: "POST",
        url: "/v1/widget/init",
        headers: { authorization: `Bearer ${await widgetToken("program-a")}` },
      }),
    },
    {
      name: "Widget Program other than the enrollment",
      operation: "POST /v1/widget/init",
      code: "CONFLICT",
      status: 409,
      before: () =>
        services.initializeWidget.mockReturnValueOnce(
          Effect.fail(
            new ReferralError({
              code: "conflict",
              message: "Participant is enrolled in another Program.",
            }),
          ),
        ),
      request: async (): Promise<InjectOptions> => ({
        method: "POST",
        url: "/v1/widget/init",
        headers: { authorization: `Bearer ${await widgetToken("program-a")}` },
      }),
    },
    ...(["referrals", "rewards"] as const).flatMap((list) => [
      {
        name: `Widget ${list} with a limit above 50`,
        operation: `GET /v1/widget/${list}`,
        code: "VALIDATION_ERROR",
        status: 400,
        request: async (): Promise<InjectOptions> => ({
          method: "GET",
          url: `/v1/widget/${list}?limit=51`,
          headers: {
            authorization: `Bearer ${await widgetToken("program-a")}`,
          },
        }),
      },
    ]),
    // The handoff is the credential of the exchange: it has
    // no 401, and its Project comes from the handoff, so no 403 or 404.
    {
      name: "handoff that does not verify",
      operation: "POST /v1/capture",
      code: "INVALID_REQUEST",
      status: 400,
      before: () =>
        services.captureHandle.mockReturnValueOnce(
          Effect.fail(
            new ReferralError({
              code: "invalid",
              message: "Handoff does not identify a server-observed touch.",
            }),
          ),
        ),
      request: async (): Promise<InjectOptions> => ({
        method: "POST",
        url: "/v1/capture",
        payload: { handoffToken: "handoff.of.click" },
      }),
    },
    {
      name: "benefit rules without a Program",
      operation: "GET /v1/reward-rules",
      code: "VALIDATION_ERROR",
      status: 400,
      request: async (): Promise<InjectOptions> => ({
        method: "GET",
        url: "/v1/reward-rules?projectId=project-a",
        headers: { "x-api-key": "key-a" },
      }),
    },
    {
      name: "benefit rules of a Project in another Workspace",
      operation: "GET /v1/reward-rules",
      code: "NOT_FOUND",
      status: 404,
      before: () => db.query.project.findFirst.mockResolvedValueOnce(undefined),
      request: async (): Promise<InjectOptions> => ({
        method: "GET",
        url: "/v1/reward-rules?projectId=project-a&programId=program-a",
        headers: { "x-api-key": "key-a" },
      }),
    },
    // A Sandbox key with a Live Project.
    ...(
      [
        [
          "GET /v1/reward-rules",
          "/v1/reward-rules?projectId=project-a&programId=program-a",
        ],
      ] as const
    ).map(([operation, url]) => ({
      name: `${operation} with a key of the other environment`,
      operation,
      code: "ENVIRONMENT_MISMATCH",
      status: 403,
      before: () =>
        verifyApiKey.mockResolvedValueOnce({
          valid: true,
          key: {
            id: "key-s",
            referenceId: "workspace-a",
            configId: "sandbox",
            permissions: fullAccessKeyPermissions,
          },
        }),
      request: async (): Promise<InjectOptions> => ({
        method: "GET",
        url,
        headers: { "x-api-key": "key-s" },
      }),
    })),
    {
      name: "malformed JSON body",
      code: "INVALID_REQUEST",
      status: 400,
      request: async (): Promise<InjectOptions> => ({
        method: "POST",
        url: "/v1/track/events",
        headers: { "x-api-key": "key-a", "content-type": "application/json" },
        payload: "{",
      }),
    },
    {
      name: "unsupported media type, which keeps its Fastify status",
      code: "INVALID_REQUEST",
      status: 415,
      request: async (): Promise<InjectOptions> => ({
        method: "POST",
        url: "/v1/track/events",
        headers: { "x-api-key": "key-a", "content-type": "application/xml" },
        payload: "<signup/>",
      }),
    },
    // Fastify finds these errors before routing, so the error handler does
    // not receive them (FST_ERR_BAD_URL and FST_ERR_MAX_PARAM_LENGTH).
    {
      name: "malformed URL component",
      code: "INVALID_REQUEST",
      status: 400,
      request: async (): Promise<InjectOptions> => ({
        method: "GET",
        url: "/v1/programs/%E0",
      }),
    },
    {
      name: "path parameter that is too long, which keeps its Fastify status",
      code: "INVALID_REQUEST",
      status: 414,
      request: async (): Promise<InjectOptions> => ({
        method: "GET",
        url: `/v1/programs/${"a".repeat(101)}`,
      }),
    },
  ];
  // Each operation with a security scheme returns 401 without its credential.
  const credentialCases: typeof errorCases = [...operations]
    .filter(([, documented]) => (documented.security ?? []).length > 0)
    .map(([key]) => {
      const [method, path] = z
        .tuple([z.enum(["GET", "POST", "PATCH", "PUT", "DELETE"]), z.string()])
        .parse(key.split(" "));
      return {
        name: `${key} without a credential`,
        operation: key,
        code: "AUTH_REQUIRED",
        status: 401,
        request: async (): Promise<InjectOptions> => ({
          method,
          url: path.replace(/\{(\w+)\}/g, "$1-a"),
          payload: method === "GET" || method === "DELETE" ? undefined : {},
        }),
      };
    });
  const witnesses = [...errorCases, ...credentialCases];

  // 500 and a Fastify transport 4xx, such as 415, can occur on any operation;
  // openapi.yaml describes them once, not per operation.
  it("documents exactly the error statuses that each route returns", () => {
    const byOperation = (statuses: (key: string) => (number | string)[]) =>
      Object.fromEntries(
        [...operations.keys()].map((key) => [
          key,
          [...new Set(statuses(key).map(Number))].sort((a, b) => a - b),
        ]),
      );
    expect(
      byOperation((key) =>
        Object.keys(operation(key).responses).filter(
          (status) => !status.startsWith("2"),
        ),
      ),
    ).toEqual(
      byOperation((key) => [
        ...witnesses
          .filter((example) => example.operation === key)
          .map((example) => example.status),
        ...(serviceErrorStatuses[key] ?? []),
        ...(healthRoutes.includes(key) ? [503] : []),
      ]),
    );
  });

  it.each(healthRoutes)(
    "%s returns 503 with its check report when the database fails",
    async (key) => {
      db.execute.mockRejectedValueOnce(new Error("Database unavailable"));
      const response = await app.inject({
        method: "GET",
        url: key.replace(/^GET /, ""),
      });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({
        ok: false,
        checks: { database: { ok: false } },
      });
    },
  );

  it.each(witnesses)(
    "$name returns the ErrorResponse envelope",
    async (example) => {
      example.before?.();
      const response = await app.inject(await example.request());
      expect(response.statusCode).toBe(example.status);
      const body: unknown = response.json();
      expect(body).toMatchObject({ error: { code: example.code, requestId } });
      expect(
        documentedParse(body, "#/components/schemas/ErrorResponse").error,
      ).toBeUndefined();
    },
  );

  // Node.js rejects this request before Fastify makes a request object, so
  // the body has no requestId.
  it("a request that is not valid HTTP returns the ErrorResponse envelope", async () => {
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    const socket = connect(Number(new URL(address).port), "127.0.0.1");
    socket.write("GET / HTTP/1.1\r\nBad Header\r\n\r\n");
    const response = await text(socket);
    expect(response).toMatch(/^HTTP\/1\.1 400 Bad Request\r\n/);
    const body: unknown = JSON.parse(
      response.slice(response.indexOf("\r\n\r\n") + 4),
    );
    expect(body).toEqual({
      error: { code: "INVALID_REQUEST", message: "Bad Request" },
    });
    expect(
      documentedParse(body, "#/components/schemas/ErrorResponse").error,
    ).toBeUndefined();
  });

  it.each(responseCases)(
    "$name success response matches its client and OpenAPI schemas",
    async ({ operation: key, request, before, client }) => {
      before?.();
      const response = await app.inject(await request());
      expect(response.statusCode).toBe(200);
      const body: unknown = response.json();
      if (client) expect(client.safeParse(body).error).toBeUndefined();
      const media =
        operation(key).responses["200"]?.content?.["application/json"];
      if (!media) throw new Error(`${key} documents no JSON 200 response`);
      expect(
        documentedParse(body, reference.parse(media.schema).$ref).error,
      ).toBeUndefined();
    },
  );
});

import Fastify, { type FastifyInstance } from "fastify";
import { Effect } from "effect";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import {
  appsV1Prefix,
  type ConsoleOperation,
} from "@refref/api-contracts/apps/v1";
import type { DBType } from "@refref/coredb";
import { defaultWidgetConfig } from "@refref/types";
import { coredbPlugin, errorServerOptions, errorsPlugin } from "@refref/utils";
import {
  consoleRequest,
  consoleRouteTable,
  requestId,
} from "./console-route-table.js";

// The services of @refref/referral own the queries and their tests. Here each
// one is a mock, so a test sees only the route adapter. The error class
// stays real.
vi.mock("@refref/referral", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@refref/referral")>();
  return Object.fromEntries(
    Object.entries(actual).map(([name, value]) => [
      name,
      typeof value === "function" && value !== actual.ReferralError
        ? vi.fn()
        : value,
    ]),
  );
});

import * as referral from "@refref/referral";
import consoleRoutes from "../src/console-routes.js";

const at = new Date("2026-09-28T10:11:12.345Z");
const projectA = {
  id: "project-a",
  workspaceId: "workspace-a",
  environment: "live" as const,
  liveProjectId: null,
  name: "Project A",
  slug: "slug-a",
  logo: null,
  logoDark: null,
  icon: null,
  brandColor: null,
  url: "https://a.example.test",
  playPackageName: null,
  appStoreId: null,
  androidRedirect: false,
  iosInterstitial: false,
  metadata: null,
  qualifyingEventTypes: ["signup", "purchase"],
  createdAt: at,
  updatedAt: at,
};
const principal = { workspaceId: "workspace-a", kind: "user", id: "user-a" };
/** The path of Project A's routes. */
const projectAUrl = `${appsV1Prefix}/workspaces/workspace-a/projects/project-a`;
const program = {
  id: "program-a",
  projectId: projectA.id,
  kind: "referral",
  name: "Program",
  status: "active",
  startDate: null,
  endDate: null,
  config: null,
  createdAt: at,
  updatedAt: at,
};
const participant = {
  id: "participant-a",
  projectId: projectA.id,
  kind: "group",
  externalId: "org-42",
  name: null,
  email: null,
  provenance: { principal: "api_key:key-a", operation: "intakeEvent" },
  createdAt: at,
  updatedAt: at,
} as const;
const terms = {
  benefitKind: "cash",
  calculation: "percentage",
  rateBps: 1000,
  changeNote: "New rate",
} as const;
let app: FastifyInstance;
/** The `consoleAdmin` flag of each registered route, by "METHOD /path". */
const registered: Record<string, boolean> = {};

// The routes run in a stand-in for the /apps/v1 scope, with its Zod compilers
// and a guard that accepts the owner of Workspace A, whatever Workspace the
// path names, and finds Project A for each Project route.
beforeAll(async () => {
  app = Fastify(errorServerOptions);
  await app.register(errorsPlugin);
  await app.register(coredbPlugin, { db: {} as DBType });
  await app.register(
    async (scope) => {
      scope.setValidatorCompiler(validatorCompiler);
      scope.setSerializerCompiler(serializerCompiler);
      scope.decorateRequest("consoleAccess");
      scope.addHook("onRoute", (route) => {
        for (const method of [route.method].flat())
          if (method !== "HEAD")
            registered[`${method} ${route.url}`] = Boolean(
              route.config?.consoleAdmin,
            );
      });
      scope.addHook("onRequest", async (request) => {
        request.consoleAccess = {
          userId: "user-a",
          workspaceId: "workspace-a",
          role: "owner",
          project:
            "projectId" in (request.params as object) ? projectA : undefined,
        };
      });
      await scope.register(consoleRoutes, {
        webhookTransport: { allowPrivateTargets: false },
        leaveWorkspace: () =>
          Promise.reject(new Error("No route test leaves a Workspace.")),
      });
    },
    { prefix: appsV1Prefix },
  );
});
afterAll(async () => {
  await app.close();
});
beforeEach(() => vi.clearAllMocks());

const send = (
  operation: ConsoleOperation,
  request?: Record<string, unknown>,
  projectId: string | undefined = projectA.id,
) =>
  app.inject(
    consoleRequest(
      operation,
      { workspaceId: "workspace-a", projectId },
      request,
    ),
  );

describe("Console routes", () => {
  it("mark each owner or admin route", () => {
    expect(registered).toEqual(
      Object.fromEntries(
        Object.values(consoleRouteTable).map((route) => [
          `${route.method} ${route.url}`,
          route.admin,
        ]),
      ),
    );
  });

  // Each service gets the session principal and the request, with the ID of
  // the Project that the route names.
  it.each([
    {
      operation: "project.getAll" as const,
      service: referral.listProjects,
      request: {},
      projectId: undefined,
      input: {},
      result: [],
    },
    {
      operation: "project.create" as const,
      service: referral.createProject,
      request: { name: "New", url: "https://new.example.test" },
      projectId: undefined,
      input: { name: "New", url: "https://new.example.test" },
      result: {
        ...projectA,
        clientId: "client",
        clientSecret: "secret",
        sandbox: { ...projectA, clientId: "client", clientSecret: "secret" },
      },
    },
    {
      operation: "referrers.getAll" as const,
      service: referral.listReferrers,
      request: { offset: "50" },
      projectId: projectA.id,
      input: { offset: 50, projectId: projectA.id },
      result: [],
    },
    {
      operation: "participants.getAll" as const,
      service: referral.listParticipants,
      request: { kind: "group" },
      projectId: projectA.id,
      input: { offset: 0, kind: "group", projectId: projectA.id },
      result: [{ ...participant, isReferrer: true, isReferee: false }],
    },
    {
      operation: "participants.getById" as const,
      service: referral.getParticipant,
      request: { id: participant.id },
      projectId: projectA.id,
      input: { id: participant.id, projectId: projectA.id },
      result: {
        participant,
        enrollments: [],
        refCodes: [],
        links: [],
        referredBy: null,
        referrals: [],
        events: [],
      },
    },
    // The enroll form names the participant by the tenant's (kind,
    // externalId); the service resolves it or creates it.
    {
      operation: "referrers.enroll" as const,
      service: referral.enrollParticipant,
      request: {
        participant: { kind: "group", externalId: "org-42" },
        programId: "program-a",
      },
      projectId: projectA.id,
      input: {
        participant: { kind: "group", externalId: "org-42" },
        programId: "program-a",
        projectId: projectA.id,
      },
      result: {
        enrollmentId: "enrollment-a",
        participantId: participant.id,
        programId: "program-a",
        startsAt: at.toISOString(),
        endsAt: null,
      },
    },
    // The Program actions of one participant name RefRef IDs from the
    // Console lists. The path names the participant.
    {
      operation: "referrers.enrollById" as const,
      service: referral.enrollParticipantById,
      request: { participantId: participant.id, programId: "program-a" },
      projectId: projectA.id,
      input: {
        programId: "program-a",
        participantId: participant.id,
        projectId: projectA.id,
      },
      result: {
        enrollmentId: "enrollment-a",
        participantId: participant.id,
        programId: "program-a",
        startsAt: at.toISOString(),
        endsAt: null,
      },
    },
    {
      operation: "referrers.createRefCode" as const,
      service: referral.createReferralCodeForParticipant,
      request: { participantId: participant.id, programId: "program-a" },
      projectId: projectA.id,
      input: {
        participantId: participant.id,
        programId: "program-a",
        projectId: projectA.id,
      },
      result: {
        refCodeId: "code-a",
        participantId: participant.id,
        programId: "program-a",
        code: "abc1234",
      },
    },
    {
      operation: "referrers.createLink" as const,
      service: referral.createReferralLinkForCode,
      request: { refCodeId: "code-a", slug: "org-42" },
      projectId: projectA.id,
      input: { refCodeId: "code-a", slug: "org-42", projectId: projectA.id },
      result: {
        reflinkId: "link-a",
        refCodeId: "code-a",
        slug: "org-42",
        destinationUrl: null,
      },
    },
    {
      operation: "program.updateName" as const,
      service: referral.updateManagedProgram,
      request: { id: "program-a", name: "Renamed" },
      projectId: projectA.id,
      input: {
        programId: "program-a",
        name: "Renamed",
        projectId: projectA.id,
      },
      result: program,
    },
    {
      operation: "benefitRules.publishTerms" as const,
      service: referral.publishRewardTerms,
      request: { ruleId: "rule-a", terms },
      projectId: projectA.id,
      // The contract adds the defaults of the terms.
      input: {
        ruleId: "rule-a",
        terms: {
          ...terms,
          enabled: true,
          durationMode: "once",
          roundingPolicy: "half_up",
          refundPolicy: "proportional",
        },
        projectId: projectA.id,
      },
      result: {
        ruleId: "rule-a",
        termsVersionId: "terms-a",
        version: 2,
        publishedAt: at.toISOString(),
        effectiveAt: at.toISOString(),
      },
    },
    // The event types that can create a referral.
    {
      operation: "project.updateQualifyingEventTypes" as const,
      service: referral.updateQualifyingEventTypes,
      request: { qualifyingEventTypes: ["purchase", "custom_demo_booked"] },
      projectId: projectA.id,
      input: {
        qualifyingEventTypes: ["purchase", "custom_demo_booked"],
        projectId: projectA.id,
      },
      result: {
        ...projectA,
        qualifyingEventTypes: ["purchase", "custom_demo_booked"],
      },
    },
    // The Project's app and the store redirects.
    {
      operation: "project.updateMobileApp" as const,
      service: referral.updateProjectMobileApp,
      request: {
        playPackageName: "com.acme.app",
        appStoreId: "123456789",
        androidRedirect: true,
        iosInterstitial: false,
      },
      projectId: projectA.id,
      input: {
        playPackageName: "com.acme.app",
        appStoreId: "123456789",
        androidRedirect: true,
        iosInterstitial: false,
        projectId: projectA.id,
      },
      result: {
        ...projectA,
        playPackageName: "com.acme.app",
        appStoreId: "123456789",
        androidRedirect: true,
      },
    },
    // A Program config goes to the service as the request gives it.
    {
      operation: "program.updateConfig" as const,
      service: referral.updateManagedProgram,
      request: {
        id: "program-a",
        config: {
          schemaVersion: 1,
          widgetConfig: defaultWidgetConfig,
          enrollAtSignup: true,
        },
      },
      projectId: projectA.id,
      input: {
        programId: "program-a",
        config: {
          schemaVersion: 1,
          widgetConfig: defaultWidgetConfig,
          enrollAtSignup: true,
        },
        projectId: projectA.id,
      },
      result: program,
    },
  ])(
    "call the $operation service with the principal and the route's Project",
    async ({ operation, service, request, projectId, input, result }) => {
      vi.mocked(service).mockReturnValue(Effect.succeed(result) as never);
      const response = await send(operation, request, projectId);
      expect(response.statusCode, response.body).toBe(200);
      expect(service).toHaveBeenCalledExactlyOnceWith(principal, input);
    },
  );

  // The guard checks the Workspace of the path and puts it in
  // `consoleAccess`. The stand-in guard accepts Workspace A for any path, so
  // a service that got Workspace B would have read it from the path.
  it("give the service the guard's Workspace, not the path value", async () => {
    vi.mocked(referral.listReferrers).mockReturnValue(Effect.succeed([]));
    vi.mocked(referral.listProjects).mockReturnValue(Effect.succeed([]));
    const scope = { workspaceId: "workspace-b", projectId: projectA.id };
    for (const response of [
      await app.inject(consoleRequest("referrers.getAll", scope)),
      await app.inject(
        consoleRequest("project.getAll", { workspaceId: "workspace-b" }),
      ),
    ])
      expect(response.statusCode, response.body).toBe(200);
    expect(referral.listReferrers).toHaveBeenCalledExactlyOnceWith(principal, {
      offset: 0,
      projectId: projectA.id,
    });
    expect(referral.listProjects).toHaveBeenCalledExactlyOnceWith(
      principal,
      {},
    );
  });

  it.each([
    ["the Project ID", { projectId: "foreign" }],
    ["the principal", { workspaceId: "foreign", kind: "api_key" }],
    // The path names the Workspace.
    ["the Workspace ID", { workspaceId: "workspace-b" }],
    // The enroll form names the participant only by (kind, externalId).
    ["a RefRef participant ID", { participantId: participant.id }],
  ])("refuse a request that names %s", async (_name, extra) => {
    const response = await app.inject({
      method: "POST",
      url: `${projectAUrl}/enrollments`,
      payload: {
        participant: { kind: "individual", externalId: "user-42" },
        programId: "program-a",
        ...extra,
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
    expect(referral.enrollParticipant).not.toHaveBeenCalled();
  });

  it.each([
    ["a retired kind", { kind: "account", externalId: "org-42" }],
    ["a blank external ID", { kind: "group", externalId: " " }],
    ["a RefRef ID", { kind: "group", id: participant.id }],
  ])("refuse an enrollment of %s", async (_name, reference) => {
    const response = await send("referrers.enroll", {
      participant: reference,
      programId: "program-a",
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
    expect(referral.enrollParticipant).not.toHaveBeenCalled();
  });

  it("refuse a participant list of a retired kind", async () => {
    const response = await send("participants.getAll", { kind: "account" });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        details: [{ path: "kind" }],
      },
    });
    expect(referral.listParticipants).not.toHaveBeenCalled();
  });

  it("refuse a request field that the route path sets", async () => {
    const response = await app.inject({
      method: "POST",
      url: `${projectAUrl}/benefit-rules/rule-a/terms`,
      payload: { ruleId: "rule-b", terms },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid request.",
        details: [{ path: "", message: 'Unrecognized key: "ruleId"' }],
        requestId,
      },
    });
    const query = await app.inject({
      method: "GET",
      url: `${projectAUrl}/participants/participant-a?id=participant-b`,
    });
    expect(query.statusCode).toBe(400);
    expect(query.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
    const workspaceQuery = await app.inject({
      method: "GET",
      url: `${projectAUrl}/participants?workspaceId=workspace-b`,
    });
    expect(workspaceQuery.statusCode).toBe(400);
    expect(workspaceQuery.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
    const enroll = await app.inject({
      method: "POST",
      url: `${projectAUrl}/participants/participant-a/enrollments`,
      payload: { participantId: "participant-b", programId: "program-a" },
    });
    expect(enroll.statusCode).toBe(400);
    expect(enroll.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
    expect(referral.publishRewardTerms).not.toHaveBeenCalled();
    expect(referral.listParticipants).not.toHaveBeenCalled();
    expect(referral.getParticipant).not.toHaveBeenCalled();
    expect(referral.enrollParticipantById).not.toHaveBeenCalled();
  });

  it("refuse a body that is not a JSON object, and no body", async () => {
    for (const payload of [[{ participantId: "participant-a" }], undefined]) {
      const response = await app.inject({
        method: "POST",
        url: `${projectAUrl}/referral-codes`,
        payload,
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: { code: "VALIDATION_ERROR" },
      });
    }
    expect(referral.createReferralCodeForParticipant).not.toHaveBeenCalled();
  });

  it.each(["ftp://example.com", "example.com", "", "HTTPS://example.com"])(
    "refuse the Project URL %j before a Project is created or changed",
    async (url) => {
      for (const response of [
        await send("project.create", { name: "Example", url }, undefined),
        await send("project.update", { url }),
      ]) {
        expect(response.statusCode).toBe(400);
        const { error } = response.json<{
          error: { code: string; details: { path: string }[] };
        }>();
        expect(error.code).toBe("VALIDATION_ERROR");
        expect(new Set(error.details.map(({ path }) => path))).toEqual(
          new Set(["url"]),
        );
      }
      expect(referral.createProject).not.toHaveBeenCalled();
      expect(referral.updateProject).not.toHaveBeenCalled();
    },
  );

  it("refuse empty, repeated, and reserved qualifying event types before the service", async () => {
    for (const qualifyingEventTypes of [
      [],
      ["signup", "signup"],
      ["demo_booked"],
    ]) {
      const response = await send("project.updateQualifyingEventTypes", {
        qualifyingEventTypes,
      });
      expect(response.statusCode).toBe(400);
    }
    expect(referral.updateQualifyingEventTypes).not.toHaveBeenCalled();
  });

  it("refuses a store redirect without its store's identifier before the service", async () => {
    const response = await send("project.updateMobileApp", {
      playPackageName: null,
      appStoreId: null,
      androidRedirect: true,
      iosInterstitial: false,
    });
    expect(response.statusCode).toBe(400);
    expect(referral.updateProjectMobileApp).not.toHaveBeenCalled();
  });

  it("refuse a null Project URL, a non-HTTPS logo, and a bad brand color", async () => {
    for (const request of [
      { url: null },
      { logo: "http://acme.example/logo.svg" },
      { brandColor: "teal" },
    ]) {
      const response = await send("project.update", request);
      expect(response.statusCode).toBe(400);
    }
    expect(referral.updateProject).not.toHaveBeenCalled();
  });

  it.each(["", "ftp://example.test/signup", "javascript:alert(1)"])(
    "refuse the Program landing URL %j before the service",
    async (landingPageUrl) => {
      const response = await send("program.create", {
        name: "Program",
        landingPageUrl,
      });
      expect(response.statusCode).toBe(400);
      expect(referral.createManagedProgram).not.toHaveBeenCalled();
    },
  );

  // Only a failed service contract gives `details`. A Console service sends
  // no fact failure; each one gets the code with its status.
  const details = [{ path: "participant.kind", message: "Rejected" }];
  it.each([
    ["invalid", details, "VALIDATION_ERROR", 400],
    ["invalid", undefined, "INVALID_REQUEST", 400],
    ["unknown_event_type", undefined, "INVALID_REQUEST", 400],
    ["not_found", undefined, "NOT_FOUND", 404],
    ["environment_mismatch", undefined, "ENVIRONMENT_MISMATCH", 403],
    ["conflict", undefined, "CONFLICT", 409],
    ["facts_conflict", undefined, "CONFLICT", 409],
    ["rate_limited", undefined, "RATE_LIMIT_EXCEEDED", 429],
  ] as const)(
    "send a %s service failure (details: %j) as %s with status %i",
    async (serviceCode, serviceDetails, code, status) => {
      vi.mocked(referral.enrollParticipant).mockReturnValue(
        Effect.fail(
          new referral.ReferralError({
            code: serviceCode,
            message: "Rejected",
            details: serviceDetails,
          }),
        ),
      );
      const response = await send("referrers.enroll", {
        participant: { kind: "individual", externalId: "user-42" },
        programId: "program-a",
      });
      expect(response.statusCode).toBe(status);
      expect(response.json()).toEqual({
        error: {
          code,
          message: "Rejected",
          ...(serviceDetails && { details: serviceDetails }),
          requestId,
        },
      });
    },
  );

  it("send a participant without its provenance", async () => {
    vi.mocked(referral.listParticipants).mockReturnValue(
      Effect.succeed([{ ...participant, isReferrer: true, isReferee: true }]),
    );
    const response = await send("participants.getAll");
    expect(response.statusCode, response.body).toBe(200);
    const { provenance: _, ...row } = participant;
    expect(response.json()).toEqual([
      {
        ...row,
        isReferrer: true,
        isReferee: true,
        createdAt: at.toISOString(),
        updatedAt: at.toISOString(),
      },
    ]);
  });

  it("send bigints and dates as strings", async () => {
    vi.mocked(referral.getReward).mockReturnValue(
      Effect.succeed({
        id: "reward-a",
        projectId: projectA.id,
        evaluationId: "evaluation-a",
        participantId: "participant-referee",
        programId: "program-a",
        ruleId: "rule-a",
        termsVersionId: "terms-a",
        allowanceId: null,
        beneficiaryRole: "referrer",
        beneficiaryParticipantId: participant.id,
        benefitKind: "cash",
        amountMinor: 9223372036854775807n,
        currency: "USD",
        currencyExponent: 2,
        typedBenefitSnapshot: null,
        purchaseId: null,
        void: null,
        netAmountMinor: 9223372036854775807n,
        fulfillmentStatus: "pending",
        fulfillment: null,
        revocation: null,
        delivery: {
          method: "manual",
          status: "pending",
          reason: null,
        },
        createdAt: at,
        updatedAt: at,
      }),
    );
    const response = await send("rewards.getById", { id: "reward-a" });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      amountMinor: "9223372036854775807",
      netAmountMinor: "9223372036854775807",
      createdAt: "2026-09-28T10:11:12.345Z",
    });
  });

  it("answer a service defect with 500 and no detail", async () => {
    vi.mocked(referral.listParticipants).mockReturnValue(
      Effect.die(new Error("SELECT secret FROM participant")),
    );
    const response = await send("participants.getAll");
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "Internal Server Error",
        requestId,
      },
    });
  });

  it("answer a result that its response schema refuses with 500 and no detail", async () => {
    // The response codec refuses an invalid date.
    vi.mocked(referral.listParticipants).mockReturnValue(
      Effect.succeed([
        {
          ...participant,
          externalId: "SELECT secret FROM participant",
          isReferrer: false,
          isReferee: false,
          createdAt: new Date(Number.NaN),
        },
      ]),
    );
    const response = await send("participants.getAll");
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "Internal Server Error",
        requestId,
      },
    });
  });
});

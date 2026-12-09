import { defaultWidgetConfig } from "@refref/types";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { consoleBigintSchema, consoleDateSchema } from "./common";
import {
  consoleContracts,
  type ConsoleOperation,
  type ConsoleResponse,
  consoleRoutes,
  pathParams,
} from "./index";

/** The response as core sends it and as the webapp reads it. */
function roundTrip<Operation extends ConsoleOperation>(
  operation: Operation,
  value: ConsoleResponse<Operation>,
) {
  const { response } = consoleContracts[operation];
  const wire: unknown = JSON.parse(
    JSON.stringify(z.encode(response as z.ZodType, value)),
  );
  return { wire, decoded: response.parse(wire) };
}

const at = new Date("2026-09-28T10:11:12.345Z");
const later = new Date("2026-09-29T00:00:00.000Z");
const max = 9223372036854775807n;
const min = -9223372036854775808n;
const record = {
  id: "record",
  createdAt: at,
  updatedAt: later,
  projectId: "project",
};
const reward = {
  ...record,
  evaluationId: "evaluation",
  participantId: "referee",
  programId: "program",
  ruleId: "rule",
  termsVersionId: "terms",
  allowanceId: null,
  beneficiaryRole: "referrer" as const,
  beneficiaryParticipantId: "referrer",
  benefitKind: "credit" as const,
  amountMinor: max,
  currency: "USD",
  currencyExponent: 2,
  typedBenefitSnapshot: null,
  purchaseId: "purchase",
  void: {
    id: "void",
    reasonCode: "fraud" as const,
    reason: "Test",
    actor: "user:operator",
    voidedAt: later,
  },
  netAmountMinor: 0n,
  fulfillmentStatus: "revocation_pending" as const,
  fulfillment: {
    id: "fulfillment",
    externalReference: "grant_1",
    occurredAt: new Date("2026-09-28T11:00:00.000Z"),
    actor: "system:webhook",
  },
  revocation: null,
  delivery: {
    method: "operator" as const,
    status: "revocation_pending" as const,
    reason: null,
  },
};

describe("Console contracts", () => {
  it("name each Console operation once", () => {
    expect(Object.keys(consoleContracts).sort()).toEqual(
      [
        "analytics.summary",
        "benefitRules.create",
        "benefitRules.getByProgram",
        "benefitRules.publishTerms",
        "benefitRules.rename",
        "benefitRules.terms",
        "customUnits.create",
        "customUnits.getAll",
        "customUnits.remove",
        "customUnits.update",
        "deliverySettings.get",
        "deliverySettings.update",
        "events.diagnosis",
        "events.getAll",
        "events.getById",
        "events.purchaseTotals",
        "events.purchases",
        "links.getAll",
        "links.update",
        "participants.getAll",
        "participants.getById",
        "project.create",
        "project.get",
        "project.getAll",
        "project.update",
        "project.updateMobileApp",
        "project.updateQualifyingEventTypes",
        "projectSecrets.get",
        "projectSecrets.rotate",
        "program.create",
        "program.duplicate",
        "program.end",
        "program.getAll",
        "program.getById",
        "program.pause",
        "program.publish",
        "program.readiness",
        "program.resume",
        "program.updateConfig",
        "program.updateName",
        "programTemplates.getAll",
        "referrals.getAll",
        "referrals.getById",
        "referrals.record",
        "referrals.void",
        "referrers.createRefCode",
        "referrers.createLink",
        "referrers.endEnrollment",
        "referrers.enroll",
        "referrers.enrollById",
        "referrers.getAll",
        "rewards.adjustments",
        "rewards.evaluations",
        "rewards.fulfill",
        "rewards.getAll",
        "rewards.getById",
        "rewards.revoke",
        "rewards.void",
        "search.global",
        "webhooks.attempts",
        "webhooks.create",
        "webhooks.deliveries",
        "webhooks.getAll",
        "webhooks.remove",
        "webhooks.resend",
        "webhooks.rotateSecret",
        "webhooks.sendTest",
        "webhooks.update",
        "workspace.leave",
      ].sort(),
    );
  });

  it("give each Console operation one route", () => {
    expect(Object.keys(consoleRoutes).sort()).toEqual(
      Object.keys(consoleContracts).sort(),
    );
  });

  it("start every route with the Workspace of the page", () => {
    for (const operation of Object.keys(consoleRoutes) as ConsoleOperation[])
      expect(consoleRoutes[operation].path, operation).toMatch(
        /^\/workspaces\/:workspaceId(\/|$)/,
      );
  });

  it("name a request field in each path parameter other than the Workspace and the Project", () => {
    expect(
      pathParams("/workspaces/:workspaceId/projects/:projectId/programs/:id"),
    ).toEqual(["workspaceId", "projectId", "id"]);
    for (const operation of Object.keys(consoleRoutes) as ConsoleOperation[])
      for (const name of pathParams(consoleRoutes[operation].path))
        if (name !== "workspaceId" && name !== "projectId")
          expect(
            Object.keys(consoleContracts[operation].request.shape),
            operation,
          ).toContain(name);
  });

  it("send dates as ISO 8601 strings and read them back as dates", () => {
    const wire = z.encode(consoleDateSchema, at);
    expect(wire).toBe("2026-09-28T10:11:12.345Z");
    expect(consoleDateSchema.parse(wire)).toEqual(at);
    expect(consoleDateSchema.parse("2026-09-28T10:11:12Z")).toEqual(
      new Date("2026-09-28T10:11:12.000Z"),
    );
    for (const value of [
      "2026-09-28",
      "2026-09-28T10:11:12+02:00",
      "2026-09-28T10:11:12.3456Z",
      "not a date",
      at,
      at.getTime(),
    ])
      expect(consoleDateSchema.safeParse(value).success).toBe(false);
    expect(() => z.encode(consoleDateSchema, new Date(Number.NaN))).toThrow();
  });

  it("send bigints as decimal strings and read them back as bigints", () => {
    for (const value of [0n, 1n, -1n, max, min]) {
      const wire = z.encode(consoleBigintSchema, value);
      expect(wire).toBe(value.toString());
      expect(consoleBigintSchema.parse(wire)).toBe(value);
    }
    for (const value of [
      "",
      "01",
      "-0",
      "1.5",
      "1e3",
      " 1",
      "9223372036854775808",
      "-9223372036854775809",
      1,
      1n,
    ])
      expect(consoleBigintSchema.safeParse(value).success).toBe(false);
    expect(() => z.encode(consoleBigintSchema, max + 1n)).toThrow();
  });

  it("round-trip a Reward with its bigint amounts and void date", () => {
    const { wire, decoded } = roundTrip("rewards.getById", reward);
    expect(wire).toMatchObject({
      createdAt: "2026-09-28T10:11:12.345Z",
      amountMinor: "9223372036854775807",
      netAmountMinor: "0",
      void: { voidedAt: "2026-09-29T00:00:00.000Z" },
    });
    expect(decoded).toEqual(reward);
    const active = { ...reward, void: null, amountMinor: null };
    expect(roundTrip("rewards.getAll", [active]).decoded).toEqual([active]);
  });

  it("round-trip Purchases, terms, adjustments, and Programs", () => {
    const purchase = {
      ...record,
      eventId: "event",
      eventType: "purchase" as const,
      participantId: "referee",
      resourceType: "invoice" as const,
      externalResourceId: "invoice",
      subscriptionId: null,
      paidAt: at,
      currency: "USD",
      currencyExponent: 2,
      paidAmountMinor: max,
      taxMinor: 0n,
      commissionableAmountMinor: 1n,
    };
    expect(roundTrip("events.purchases", [purchase]).decoded).toEqual([
      purchase,
    ]);
    const terms = {
      ...record,
      ruleId: "rule",
      programId: "program",
      beneficiaryRole: "referee" as const,
      benefitKind: "credit" as const,
      version: 2,
      publishedAt: at,
      effectiveAt: at,
      enabled: true,
      calculation: "fixed" as const,
      fixedAmountMinor: 500n,
      currency: "USD",
      currencyExponent: 2,
      rateBps: null,
      durationMode: "once" as const,
      durationMonths: null,
      customUnitId: null,
      unit: null,
      quantity: null,
      validityDays: null,
      maxRewardsPerBeneficiary: 32,
      roundingPolicy: "half_up" as const,
      refundPolicy: "proportional" as const,
      author: "user:operator",
      changeNote: "Launch",
    };
    expect(roundTrip("benefitRules.terms", [terms]).decoded).toEqual([terms]);
    const adjustment = {
      ...record,
      purchaseAdjustmentId: "adjustment",
      rewardId: "reward",
      purchaseId: "purchase",
      currency: "USD",
      signedAmountMinor: min,
      calculationSnapshot: { ratio: "1/2", nested: [1, null] },
    };
    expect(roundTrip("rewards.adjustments", [adjustment]).decoded).toEqual([
      adjustment,
    ]);
    const program = {
      ...record,
      kind: "referral" as const,
      name: "Program",
      status: "active" as const,
      startDate: null,
      endDate: later,
      config: null,
      enrollmentCount: 3,
      referralCount: 0,
    };
    expect(roundTrip("program.getAll", [program]).decoded).toEqual([program]);
  });

  it("round-trip nullable and nested dates", () => {
    const referral = {
      ...record,
      referrerParticipantId: "org_a",
      refereeParticipantId: "group",
      enrollmentId: "enrollment",
      programId: "program",
      touchId: "touch",
      touchKind: "click" as const,
      bindingEventId: "event",
      bindingSubscriptionFactId: null,
      bindingOccurredAt: at,
      selectedAt: later,
      policyVersionId: "policy",
      void: null,
    };
    const detail = {
      participant: {
        ...record,
        id: "group",
        kind: "group" as const,
        externalId: "org_b",
        name: null,
        email: null,
      },
      enrollments: [
        {
          ...record,
          participantId: "group",
          programId: "program",
          startsAt: at,
          endsAt: later,
        },
        {
          ...record,
          participantId: "group",
          programId: "program",
          startsAt: later,
          endsAt: null,
        },
      ],
      refCodes: [
        { ...record, code: "abc1234", participantId: "group", programId: "p" },
      ],
      links: [{ ...record, slug: "org-b", refCodeId: "record" }],
      referredBy: referral,
      referrals: [],
      events: [
        {
          ...record,
          participantId: "group",
          type: "signup" as const,
          actorParticipantId: "carol",
          sourceEventId: "signup:org_b",
          occurredAt: at,
          receivedAt: later,
          normalizedFacts: { participant: { kind: "group" } },
          factsHash: "hash",
          processingState: "complete" as const,
          processingReason: null,
          attemptCount: 1,
          nextAttemptAt: later,
        },
      ],
    };
    const { wire: detailWire, decoded: decodedDetail } = roundTrip(
      "participants.getById",
      detail,
    );
    expect(detailWire).toMatchObject({
      referredBy: { bindingOccurredAt: "2026-09-28T10:11:12.345Z" },
      events: [{ occurredAt: "2026-09-28T10:11:12.345Z" }],
    });
    expect(decodedDetail).toEqual(detail);
    expect(
      roundTrip("referrals.getAll", [{ ...referral, bindingEventId: null }])
        .decoded,
    ).toEqual([{ ...referral, bindingEventId: null }]);
  });

  it("send only the fields that a response names", () => {
    const { wire } = roundTrip("search.global", {
      participants: [],
      programs: [{ id: "program", name: "Program" }],
      settingsPages: [{ id: "page" }],
    } as ConsoleResponse<"search.global">);
    expect(wire).toEqual({
      participants: [],
      programs: [{ id: "program", name: "Program" }],
    });
  });

  it("drop an unknown field of a stored Program config", () => {
    const config = {
      schemaVersion: 1 as const,
      widgetConfig: defaultWidgetConfig,
    };
    const stored = { ...config, extra: 1 };
    const program = {
      ...record,
      kind: "referral" as const,
      name: "Program",
      status: "active" as const,
      startDate: null,
      endDate: null,
      config: stored,
    };
    const { wire, decoded } = roundTrip("program.getById", program);
    expect(wire).toEqual({
      ...program,
      createdAt: at.toISOString(),
      updatedAt: later.toISOString(),
      config,
    });
    expect(decoded).toEqual({ ...program, config });
  });

  it("refuse an unknown field at each level of a Program config", () => {
    const { request } = consoleContracts["program.updateConfig"];
    const config = {
      schemaVersion: 1,
      brandConfig: {
        landingPageUrl: "https://acme.example",
      },
      widgetConfig: defaultWidgetConfig,
    };
    expect(request.safeParse({ id: "program", config }).success).toBe(true);
    const { brandConfig, widgetConfig } = config;
    for (const extra of [
      { ...config, extra: 1 },
      { ...config, brandConfig: { ...brandConfig, extra: 1 } },
      { ...config, widgetConfig: { ...widgetConfig, extra: 1 } },
      {
        ...config,
        widgetConfig: {
          ...widgetConfig,
          launcher: { ...widgetConfig.launcher, extra: true },
        },
      },
      {
        ...config,
        widgetConfig: {
          ...widgetConfig,
          theme: {
            ...widgetConfig.theme,
            overrides: { ...widgetConfig.theme.overrides, extra: {} },
          },
        },
      },
    ])
      expect(
        request
          .safeParse({ id: "program", config: extra })
          .error?.issues.map((issue) => issue.code),
      ).toEqual(["unrecognized_keys"]);
  });

  it("accept only CSS colors as Widget theme overrides", () => {
    const { request } = consoleContracts["program.updateConfig"];
    const config = {
      schemaVersion: 1,
      widgetConfig: defaultWidgetConfig,
    } as const;
    const withOverride = (value: string) =>
      request.safeParse({
        id: "program",
        config: {
          ...config,
          widgetConfig: {
            ...defaultWidgetConfig,
            theme: {
              ...defaultWidgetConfig.theme,
              overrides: { light: { primary: value }, dark: {} },
            },
          },
        },
      }).success;
    for (const value of [
      "#c2410c",
      "#fff",
      "rgb(194 65 12)",
      "hsl(20 90% 40% / 0.5)",
      "oklch(0.55 0.18 40)",
    ])
      expect(withOverride(value)).toBe(true);
    for (const value of [
      "red",
      "url(https://x.test/a.png)",
      "var(--primary)",
      "oklch(0.5 0.1 40); background: red",
      "rgb(calc(1) 0 0)",
    ])
      expect(withOverride(value)).toBe(false);
  });

  it("read list offsets from a query string", () => {
    const { request } = consoleContracts["referrers.getAll"];
    expect(request.parse({})).toEqual({ offset: 0 });
    expect(request.parse({ offset: "50" })).toEqual({ offset: 50 });
    expect(z.encode(request, { offset: 50 })).toEqual({ offset: "50" });
    for (const offset of ["-1", "1.5", "", "a", 50, "99999999999999999999"])
      expect(request.safeParse({ offset }).success).toBe(false);
  });

  it("read up to 100 participant IDs of purchase totals from a query string", () => {
    const { request } = consoleContracts["events.purchaseTotals"];
    expect(request.parse({ participantIds: "ptc_a,ptc_b" })).toEqual({
      participantIds: ["ptc_a", "ptc_b"],
    });
    expect(z.encode(request, { participantIds: ["ptc_a", "ptc_b"] })).toEqual({
      participantIds: "ptc_a,ptc_b",
    });
    const many = Array.from({ length: 101 }, (_, index) => `ptc_${index}`);
    for (const participantIds of ["", "ptc_a,", ",ptc_a", many.join(",")])
      expect(request.safeParse({ participantIds }).success).toBe(false);
    expect(request.safeParse({}).success).toBe(false);
  });

  it("filter the participants by kind from a query string", () => {
    const { request } = consoleContracts["participants.getAll"];
    expect(request.parse({})).toEqual({ offset: 0 });
    expect(request.parse({ offset: "50", kind: "group" })).toEqual({
      offset: 50,
      kind: "group",
    });
    expect(z.encode(request, { offset: 0, kind: "individual" })).toEqual({
      offset: "0",
      kind: "individual",
    });
    // The kinds are individual and group.
    for (const kind of ["account", "business", "", "Group"])
      expect(request.safeParse({ kind }).success).toBe(false);
  });

  it("refuse the Project and each other unknown field in each request", () => {
    for (const [operation, contract] of Object.entries(consoleContracts)) {
      const request: z.ZodType = contract.request;
      for (const extra of [
        // The route names the Project.
        { projectId: "project" },
        { unknownField: 1 },
      ])
        expect(
          request.safeParse(extra).error?.issues.map((issue) => issue.code),
          operation,
        ).toContain("unrecognized_keys");
    }
  });

  it("enroll a participant that the form names by kind and external ID", () => {
    const enroll = consoleContracts["referrers.enroll"].request;
    const participant = { kind: "group", externalId: "org_a" };
    expect(enroll.parse({ participant, programId: "program" })).toEqual({
      participant,
      programId: "program",
    });
    for (const input of [
      { participantId: "participant", programId: "program" },
      { participant: { ...participant, kind: "business" }, programId: "p" },
      { participant: { ...participant, externalId: " " }, programId: "p" },
      { participant: { ...participant, extra: 1 }, programId: "program" },
      { participant: { kind: "group" }, programId: "program" },
    ])
      expect(enroll.safeParse(input).success).toBe(false);
    // The other actions name RefRef IDs from the Console lists.
    const byId = consoleContracts["referrers.enrollById"].request;
    expect(
      byId.safeParse({ participantId: "participant", programId: "program" })
        .success,
    ).toBe(true);
    expect(byId.safeParse({ participant, programId: "program" }).success).toBe(
      false,
    );
    const code = consoleContracts["referrers.createRefCode"].request;
    expect(
      code.safeParse({ participantId: "participant", programId: "program" })
        .success,
    ).toBe(true);
    expect(code.safeParse({ participantId: "participant" }).success).toBe(
      false,
    );
    expect(code.safeParse({ participant, programId: "program" }).success).toBe(
      false,
    );
  });

  it("keep the cross-field rules of the requests", () => {
    const create = consoleContracts["benefitRules.create"].request;
    const rule = {
      programId: "program",
      eventType: "purchase",
      beneficiaryRole: "referrer",
      purpose: "primary",
      name: "Rule",
      terms: {
        benefitKind: "cash",
        calculation: "fixed",
        fixedAmountMinor: "500",
        currency: "USD",
        currencyExponent: 2,
        changeNote: "Launch",
      },
    };
    expect(create.safeParse(rule).success).toBe(true);
    // Cash is for the referrer role only.
    expect(
      create.safeParse({ ...rule, beneficiaryRole: "referee" }).success,
    ).toBe(false);
    // A signup benefit is not a percentage of an amount.
    expect(
      create.safeParse({
        ...rule,
        eventType: "signup",
        terms: {
          benefitKind: "cash",
          calculation: "percentage",
          rateBps: 500,
          changeNote: "Rate",
        },
      }).success,
    ).toBe(false);

    const createProject = consoleContracts["project.create"].request;
    expect(
      createProject.safeParse({ name: " ", url: "https://acme.example" })
        .success,
    ).toBe(false);
    expect(
      createProject.safeParse({
        name: "ACME",
        url: "https://acme.example",
        logo: "https://acme.example/logo.svg",
      }).success,
    ).toBe(true);
    // The logo is a web address.
    expect(
      createProject.safeParse({
        name: "ACME",
        url: "https://acme.example",
        logo: "javascript:alert(1)",
      }).success,
    ).toBe(false);
    const update = consoleContracts["project.update"].request;
    // The service refuses an empty change.
    expect(update.safeParse({}).success).toBe(true);
    expect(update.safeParse({ brandColor: "teal" }).success).toBe(false);
    expect(
      update.safeParse({ logo: "http://acme.example/logo.svg" }).success,
    ).toBe(false);
    expect(update.safeParse({ logoDark: null, icon: null }).success).toBe(true);
    expect(update.safeParse({ name: "ACME" }).success).toBe(true);
    expect(update.safeParse({ url: "ftp://acme.example" }).success).toBe(false);
  });

  it("takes qualifying event types: at least one, each once, each a known format", () => {
    const qualifying =
      consoleContracts["project.updateQualifyingEventTypes"].request;
    for (const qualifyingEventTypes of [
      ["signup"],
      ["purchase", "custom_demo_booked"],
    ])
      expect(
        qualifying.safeParse({ qualifyingEventTypes }).success,
        qualifyingEventTypes.join(),
      ).toBe(true);
    for (const qualifyingEventTypes of [
      [],
      ["signup", "signup"],
      ["demo_booked"],
      ["custom_"],
    ])
      expect(
        qualifying.safeParse({ qualifyingEventTypes }).success,
        qualifyingEventTypes.join(),
      ).toBe(false);
  });

  it("takes the Project's app: all four fields, and a switch only with its store's identifier", () => {
    const mobileApp = consoleContracts["project.updateMobileApp"].request;
    const off = {
      playPackageName: null,
      appStoreId: null,
      androidRedirect: false,
      iosInterstitial: false,
    };
    for (const app of [
      off,
      {
        playPackageName: "com.acme.app",
        appStoreId: "123456789",
        androidRedirect: true,
        iosInterstitial: true,
      },
      { ...off, playPackageName: "com.acme.app" },
    ])
      expect(mobileApp.safeParse(app).success, JSON.stringify(app)).toBe(true);
    for (const app of [
      { ...off, androidRedirect: true },
      { ...off, iosInterstitial: true },
      { ...off, playPackageName: "acme" },
      { ...off, playPackageName: "com.1acme.app" },
      { ...off, appStoreId: "id123" },
      { playPackageName: null, appStoreId: null, androidRedirect: false },
      { ...off, extra: true },
    ])
      expect(mobileApp.safeParse(app).success, JSON.stringify(app)).toBe(false);
  });
});

describe("Console delivery settings contracts", () => {
  it("takes only the methods of each benefit kind", () => {
    const update = consoleContracts["deliverySettings.update"].request;
    expect(
      update.safeParse({
        programId: "prg_1",
        creditMethod: "operator",
        discountMethod: "manual",
        cashMethod: "manual",
        customMethod: "operator",
      }).success,
    ).toBe(true);
    for (const change of [
      { cashMethod: "operator" },
      { creditMethod: "unknown" },
      { unknownField: [] },
    ])
      expect(update.safeParse({ programId: "prg_1", ...change }).success).toBe(
        false,
      );
  });
});

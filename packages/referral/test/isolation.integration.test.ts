import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import {
  createTenantWorld,
  migratedDatabase,
  tableChecksums,
  tenantWorldStart,
  type TenantWorld,
} from "../../coredb/test/tenant-world.js";
import * as consoleModule from "../src/console.js";
import * as referral from "../src/index.js";
import {
  createBenefitRule,
  createReferralCode,
  createReferralCodeForParticipant,
  createReferralLink,
  createReferralLinkForCode,
  createTouch,
  endEnrollment,
  enrollParticipant,
  enrollParticipantById,
  identifyHandle,
  initializeWidget,
  intakeEvent,
  widgetReferrals,
  widgetRewards,
  intakePurchaseAdjustment,
  intakeSubscriptionFact,
  processAdjustmentBatch,
  processAttributionBatch,
  processRewardBatch,
  createCustomUnit,
  createCustomUnitInConsole,
  createWebhookEndpoint,
  fulfillReward,
  fulfillRewardInConsole,
  getPublicReward,
  listCustomUnits,
  listCustomUnitsInConsole,
  listPublicRewards,
  listWebhookEvents,
  listWebhookAttempts,
  listWebhookDeliveries,
  listWebhookEndpoints,
  listPublicWebhookEndpoints,
  subscribeWebhookEndpoint,
  unsubscribeWebhookEndpoint,
  removeCustomUnit,
  removeWebhookEndpoint,
  resendWebhookDelivery,
  revokeReward,
  revokeRewardInConsole,
  rotateProjectSecret,
  rotateWebhookSecret,
  sendWebhookTest,
  updateCustomUnit,
  updateCustomUnitInConsole,
  updateWebhookEndpoint,
  publishAttributionPolicy,
  publishRewardTerms,
  renameBenefitRule,
  submitPaidHistory,
  voidReward,
  voidReferral,
  getDeliverySettings,
  updateDeliverySettings,
  upsertParticipant,
  rekeyParticipant,
  duplicateProgram,
  type Principal,
  type ReferralError,
} from "../src/index.js";
import {
  refundInput,
  seedTenantFacts,
  type TenantProjectFacts,
} from "./tenant-facts.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let sql: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
let world: TenantWorld;
let ids: Record<"p1" | "p2" | "p3", Ids>;

beforeAll(async () => {
  cluster = await startPostgres();
  sql = await migratedDatabase(cluster, "isolation");
  db = drizzle(sql, { schema });
  world = await createTenantWorld(sql);
  ids = await seedTenantFacts(db, world);
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});

function outcome(operation: Effect.Effect<unknown, ReferralError, Database>) {
  return Effect.runPromise(
    operation.pipe(
      Effect.match({
        onFailure: (error) => ({ ok: false, code: error.code }),
        onSuccess: (value) => ({ ok: true, value }),
      }),
      Effect.provideService(Database, db),
    ),
  );
}
const principal = (
  workspace: "workspaceA" | "workspaceB",
  environment: "live" | "sandbox" = "live",
): Principal => ({
  workspaceId: world[workspace],
  kind: "api_key",
  id: `${workspace}-backend`,
  environment,
});

type Ids = TenantProjectFacts;
type Row = {
  name: string;
  run: (
    principal: Principal,
    input: unknown,
  ) => Effect.Effect<unknown, ReferralError, Database>;
  /** The caller-supplied ID that `input` takes from the other Project. */
  id?: string;
  /** Input scoped to `own`, with the `id` field from `other`. */
  input: (own: Ids, other: Ids) => unknown;
  /** Rejection for another Project's value; a handoff is proof, not a lookup key. */
  code?: ReferralError["code"];
  /** The exported operation that `run` wraps, when it takes more than a principal and input. */
  covers?: unknown;
};

const occurredAt = "2024-02-01T12:00:00.000Z";
/**
 * The world's participants, by the tenant's reference. A reference is not a
 * RefRef ID: each Project resolves it, or creates it, among its own
 * participants, so it has no foreign-ID case.
 */
const referee = (own: Ids) => ({
  kind: "individual" as const,
  externalId: own.refereeExternalId,
});
const referrer = (own: Ids) => ({
  kind: "individual" as const,
  externalId: own.referrerExternalId,
});
const terms = {
  benefitKind: "cash",
  calculation: "fixed",
  fixedAmountMinor: "100",
  currency: "USD",
  currencyExponent: 2,
  changeNote: "Isolation terms",
};
const paidHistory = (own: Ids) => ({
  projectId: own.projectId,
  sourceEvidenceId: "isolation-history",
  participant: referee(own),
  coverage: {
    from: tenantWorldStart.toISOString(),
    through: "2024-01-05T00:00:00.000Z",
    complete: true,
    purchaseKeys: [],
  },
  sourceSnapshot: { source: "isolation" },
});
const refund = (own: Ids) =>
  refundInput(own, {
    externalOperationId: "isolation-refund",
    externalResourceId: own.refundResourceId,
    occurredAt,
    reason: "Isolation refund",
  });

// An intake body names no source namespace, so an intake row
// has no foreign-ID case.
const rows: Row[] = [
  {
    name: "intakeEvent (signup)",
    run: intakeEvent,
    input: (own) => ({
      type: "signup",
      projectId: own.projectId,
      sourceEventId: "signup:isolation",
      participant: referee(own),
      occurredAt,
    }),
  },
  {
    name: "intakeEvent (purchase)",
    run: intakeEvent,
    input: (own) => ({
      type: "purchase",
      projectId: own.projectId,
      participant: referee(own),
      purchase: {
        resourceType: "invoice",
        externalResourceId: "isolation-invoice",
        paidAt: occurredAt,
        currency: "USD",
        currencyExponent: 2,
        paidAmountMinor: "1000",
        taxMinor: "0",
        commissionableAmountMinor: "1000",
      },
    }),
  },
  {
    name: "intakeSubscriptionFact",
    run: intakeSubscriptionFact,
    input: (own) => ({
      projectId: own.projectId,
      kind: "subscription.started",
      commencementPhase: "trial",
      externalSubscriptionId: "isolation-subscription",
      participant: referee(own),
      occurredAt,
    }),
  },
  {
    name: "identifyHandle",
    id: "handle",
    run: identifyHandle,
    input: (own, other) => ({
      projectId: own.projectId,
      handle: other.handleId,
      participant: referee(own),
    }),
  },
  {
    // A reference key is the tenant's value in its own Project.
    name: "identifyHandle (reference)",
    id: "handle",
    run: identifyHandle,
    input: (own, other) => ({
      projectId: own.projectId,
      handle: other.handleId,
      reference: { key: "isolation-reference" },
    }),
  },
  {
    name: "identifyHandle (resolve)",
    run: identifyHandle,
    input: (own) => ({
      projectId: own.projectId,
      reference: { key: "isolation-reference" },
      participant: referee(own),
    }),
  },
  {
    name: "submitPaidHistory",
    run: submitPaidHistory,
    input: paidHistory,
  },
  {
    name: "submitPaidHistory",
    id: "supersedesEvidenceId",
    run: submitPaidHistory,
    input: (own, other) => ({
      ...paidHistory(own),
      supersedesEvidenceId: other.paidHistoryEvidenceId,
    }),
  },
  {
    name: "enrollParticipant",
    id: "programId",
    run: enrollParticipant,
    input: (own, other) => ({
      projectId: own.projectId,
      participant: referrer(own),
      programId: other.programId,
    }),
  },
  {
    name: "enrollParticipantById",
    id: "participantId",
    run: enrollParticipantById,
    input: (own, other) => ({
      projectId: own.projectId,
      participantId: other.referrerParticipantId,
      programId: own.programId,
    }),
  },
  {
    name: "enrollParticipantById",
    id: "programId",
    run: enrollParticipantById,
    input: (own, other) => ({
      projectId: own.projectId,
      participantId: own.refereeParticipantId,
      programId: other.programId,
    }),
  },
  {
    name: "endEnrollment",
    id: "enrollmentId",
    run: endEnrollment,
    input: (own, other) => ({
      projectId: own.projectId,
      enrollmentId: other.enrollmentId,
    }),
  },
  {
    name: "createReferralCode",
    run: createReferralCode,
    input: (own) => ({
      projectId: own.projectId,
      participant: referrer(own),
      programId: own.programId,
    }),
  },
  {
    name: "createReferralCodeForParticipant",
    id: "participantId",
    run: createReferralCodeForParticipant,
    input: (own, other) => ({
      projectId: own.projectId,
      participantId: other.referrerParticipantId,
      programId: own.programId,
    }),
  },
  {
    name: "createReferralLink",
    run: createReferralLink,
    input: (own) => ({
      projectId: own.projectId,
      participant: referrer(own),
      programId: own.programId,
      slug: "isolation-link",
    }),
  },
  {
    name: "createReferralLinkForCode",
    id: "refCodeId",
    run: createReferralLinkForCode,
    input: (own, other) => ({
      projectId: own.projectId,
      refCodeId: other.refCodeId,
      slug: "isolation-link",
    }),
  },
  {
    // Init takes the Program of the Widget JWT by ID.
    name: "initializeWidget",
    id: "programId",
    run: initializeWidget,
    input: (own, other) => ({
      projectId: own.projectId,
      programId: other.programId,
      participant: referrer(own),
    }),
  },
  {
    // The Widget reads take a Program by ID.
    name: "widgetReferrals",
    id: "programId",
    run: widgetReferrals,
    input: (own, other) => ({
      projectId: own.projectId,
      programId: other.programId,
      participant: referrer(own),
    }),
  },
  {
    // The Widget reads take a Program by ID.
    name: "widgetRewards",
    id: "programId",
    run: widgetRewards,
    input: (own, other) => ({
      projectId: own.projectId,
      programId: other.programId,
      participant: referrer(own),
    }),
  },
  {
    name: "rotateProjectSecret",
    run: rotateProjectSecret,
    input: (own) => ({ projectId: own.projectId }),
  },
  {
    name: "publishAttributionPolicy",
    run: publishAttributionPolicy,
    input: (own) => ({
      projectId: own.projectId,
      changeNote: "Isolation policy",
    }),
  },
  {
    name: "createTouch",
    id: "refCode",
    run: createTouch,
    input: (own, other) => ({
      projectId: own.projectId,
      refCode: other.refCode,
    }),
  },
  {
    name: "processAttributionBatch",
    run: processAttributionBatch,
    input: (own) => ({ projectId: own.projectId }),
  },
  {
    name: "processRewardBatch",
    run: processRewardBatch,
    input: (own) => ({ projectId: own.projectId }),
  },
  {
    name: "createBenefitRule",
    id: "programId",
    run: createBenefitRule,
    input: (own, other) => ({
      projectId: own.projectId,
      programId: other.programId,
      eventType: "signup",
      beneficiaryRole: "referrer",
      // A bonus rule, so the own-Project run does not meet the primary slot.
      purpose: "bonus",
      name: "Isolation bonus",
      terms,
    }),
  },
  {
    name: "publishRewardTerms",
    id: "ruleId",
    run: publishRewardTerms,
    input: (own, other) => ({
      projectId: own.projectId,
      ruleId: other.signupRuleId,
      terms,
    }),
  },
  {
    name: "renameBenefitRule",
    id: "ruleId",
    run: renameBenefitRule,
    input: (own, other) => ({
      projectId: own.projectId,
      ruleId: other.signupRuleId,
      name: "Taken",
    }),
  },
  {
    name: "voidReward",
    id: "rewardId",
    run: voidReward,
    input: (own, other) => ({
      projectId: own.projectId,
      rewardId: other.earnedRewardId,
      operationKey: "isolation-void",
      reasonCode: "other",
      reason: "Isolation void",
    }),
  },
  {
    name: "voidReferral",
    id: "referralId",
    run: voidReferral,
    input: (own, other) => ({
      projectId: own.projectId,
      referralId: other.referralId,
      operationKey: "isolation-referral-void",
      reasonCode: "other",
      reason: "Isolation void",
    }),
  },
  {
    name: "intakePurchaseAdjustment",
    run: intakePurchaseAdjustment,
    input: refund,
  },
  {
    name: "intakePurchaseAdjustment",
    id: "reversesExternalOperationId",
    run: intakePurchaseAdjustment,
    input: (own, other) => ({
      ...refund(own),
      externalOperationId: "isolation-restoration",
      kind: "restoration",
      eligibleBaseDeltaMinor: "100",
      reversesExternalOperationId: other.refundOperationId,
    }),
  },
  {
    name: "processAdjustmentBatch",
    run: processAdjustmentBatch,
    input: (own) => ({ projectId: own.projectId }),
  },
  ...[
    ["fulfillReward", fulfillReward],
    ["revokeReward", revokeReward],
    ["fulfillRewardInConsole", fulfillRewardInConsole],
    ["revokeRewardInConsole", revokeRewardInConsole],
    ["getPublicReward", getPublicReward],
  ].map(([name, run]): Row => ({
    name: name as string,
    id: "rewardId",
    run: run as Row["run"],
    input: (own, other) => ({
      projectId: own.projectId,
      rewardId: other.earnedRewardId,
    }),
  })),
  ...[
    ["listPublicRewards", listPublicRewards],
    ["listWebhookEvents", listWebhookEvents],
    ["listPublicWebhookEndpoints", listPublicWebhookEndpoints],
    ["listCustomUnits", listCustomUnits],
    ["listCustomUnitsInConsole", listCustomUnitsInConsole],
    ["listWebhookEndpoints", listWebhookEndpoints],
    ["listWebhookDeliveries", listWebhookDeliveries],
  ].map(([name, run]): Row => ({
    name: name as string,
    run: run as Row["run"],
    input: (own) => ({ projectId: own.projectId }),
  })),
  ...[
    ["createCustomUnit", createCustomUnit],
    ["createCustomUnitInConsole", createCustomUnitInConsole],
  ].map(([name, run]): Row => ({
    name: name as string,
    run: run as Row["run"],
    input: (own) => ({
      projectId: own.projectId,
      key: "isolation_unit",
      name: "Isolation unit",
    }),
  })),
  ...[
    ["updateCustomUnit", updateCustomUnit],
    ["updateCustomUnitInConsole", updateCustomUnitInConsole],
  ].map(([name, run]): Row => ({
    name: name as string,
    run: run as Row["run"],
    input: (own) => ({
      projectId: own.projectId,
      key: own.customUnitKey,
      name: "Taken",
    }),
  })),
  {
    name: "removeCustomUnit",
    run: removeCustomUnit,
    input: (own) => ({ projectId: own.projectId, key: own.customUnitKey }),
  },
  {
    name: "subscribeWebhookEndpoint",
    run: (principal, input) =>
      subscribeWebhookEndpoint(principal, input, {
        allowPrivateTargets: false,
      }),
    covers: subscribeWebhookEndpoint,
    input: (own) => ({
      projectId: own.projectId,
      url: "https://isolation.example.com/automation",
    }),
  },
  {
    name: "createWebhookEndpoint",
    run: (principal, input) =>
      createWebhookEndpoint(principal, input, { allowPrivateTargets: false }),
    covers: createWebhookEndpoint,
    input: (own) => ({
      projectId: own.projectId,
      url: "https://isolation.example.com/hook",
    }),
  },
  ...[["rotateWebhookSecret", rotateWebhookSecret, {}]].map(
    ([name, run, change]): Row => ({
      name: name as string,
      id: "endpointId",
      run: run as Row["run"],
      input: (own, other) => ({
        projectId: own.projectId,
        endpointId: other.webhookEndpointId,
        ...(change as object),
      }),
    }),
  ),
  {
    name: "updateWebhookEndpoint",
    id: "endpointId",
    run: (principal, input) =>
      updateWebhookEndpoint(principal, input, { allowPrivateTargets: false }),
    covers: updateWebhookEndpoint,
    input: (own, other) => ({
      projectId: own.projectId,
      endpointId: other.webhookEndpointId,
      enabled: false,
    }),
  },
  {
    // A Project that is not the caller's is found before any request is sent.
    name: "sendWebhookTest",
    id: "endpointId",
    run: (principal, input) =>
      sendWebhookTest(principal, input, { allowPrivateTargets: false }),
    covers: sendWebhookTest,
    input: (own, other) => ({
      projectId: own.projectId,
      endpointId: other.webhookEndpointId,
      eventType: "reward.earned",
    }),
  },
  {
    // Another Project's delivery has no attempts here.
    name: "listWebhookAttempts",
    run: listWebhookAttempts,
    input: (own) => ({
      projectId: own.projectId,
      deliveryId: own.webhookDeliveryId,
    }),
  },
  {
    name: "resendWebhookDelivery",
    id: "deliveryId",
    run: resendWebhookDelivery,
    input: (own, other) => ({
      projectId: own.projectId,
      deliveryId: other.webhookDeliveryId,
    }),
  },
  {
    // The participant is named by the tenant's (kind, externalId) in the
    // route's Project, so only the Project can belong to another Workspace.
    name: "upsertParticipant",
    run: upsertParticipant,
    input: (own) => ({
      projectId: own.projectId,
      participant: { kind: "individual", externalId: "isolation-registered" },
      name: "Registered",
    }),
  },
  {
    // After upsertParticipant, whose own-Project run creates the participant.
    name: "rekeyParticipant",
    run: rekeyParticipant,
    input: (own) => ({
      projectId: own.projectId,
      participant: { kind: "individual", externalId: "isolation-registered" },
      newExternalId: "isolation-rekeyed",
    }),
  },
  ...[
    ["getDeliverySettings", getDeliverySettings, {}],
    // The default method, so later Rewards of P1 keep their routing.
    [
      "updateDeliverySettings",
      updateDeliverySettings,
      { creditMethod: "operator" },
    ],
  ].map(([name, run, change]): Row => ({
    name: name as string,
    id: "programId",
    run: run as Row["run"],
    input: (own, other) => ({
      projectId: own.projectId,
      programId: other.programId,
      ...(change as object),
    }),
  })),
  {
    name: "duplicateProgram",
    id: "programId",
    run: duplicateProgram,
    input: (own, other) => ({
      projectId: own.projectId,
      programId: other.programId,
    }),
  },
  {
    name: "unsubscribeWebhookEndpoint",
    id: "endpointId",
    run: unsubscribeWebhookEndpoint,
    input: (own, other) => ({
      projectId: own.projectId,
      endpointId: other.subscribedEndpointId,
    }),
  },
  {
    // Last: the own-Project run removes the endpoint and its deliveries.
    name: "removeWebhookEndpoint",
    id: "endpointId",
    run: removeWebhookEndpoint,
    input: (own, other) => ({
      projectId: own.projectId,
      endpointId: other.webhookEndpointId,
    }),
  },
];

const labelled = rows.map((row) => ({
  ...row,
  label: row.id ? `${row.name} (${row.id})` : row.name,
}));
// Workspace B's principal with Project P1; Workspace B's Project P3
// with P1 IDs; Workspace A's principal scoped to P1 with sibling P2 IDs; and
// Workspace A's Sandbox key with its Live Project P1.
const variants = [
  {
    variant: "another Workspace's Project",
    workspace: "workspaceB",
    own: "p1",
    other: "p1",
    foreignId: false,
  },
  {
    variant: "a Sandbox API key on a Live Project",
    workspace: "workspaceA",
    environment: "sandbox",
    own: "p1",
    other: "p1",
    foreignId: false,
  },
  {
    variant: "Workspace A ID in Workspace B's Project",
    workspace: "workspaceB",
    own: "p3",
    other: "p1",
    foreignId: true,
  },
  {
    variant: "sibling Project ID",
    workspace: "workspaceA",
    own: "p1",
    other: "p2",
    foreignId: true,
  },
] as const;
const cases = labelled.flatMap((row) =>
  variants
    .filter((variant) => !variant.foreignId || row.id)
    .map((variant) => ({
      ...variant,
      row,
      label: `${row.label}: ${variant.variant}`,
      code: variant.foreignId
        ? (row.code ?? "not_found")
        : "environment" in variant
          ? "environment_mismatch"
          : "not_found",
    })),
);

describe("Workspace and Project isolation of shared services", () => {
  it("covers every exported operation that takes caller-supplied IDs", () => {
    // captureHandle takes no principal: the handoff is its credential, and
    // the touch of the handoff names the Project (capture.integration.test.ts
    // refuses forged and foreign handoffs); principalRef only formats a
    // principal; rewardLedger builds a read query that its caller scopes to
    // the authenticated Project; createProject takes no ID and creates the
    // Project in the principal's Workspace (programs.integration.test.ts);
    // environmentMismatch only formats a message. The Console suite
    // (console.integration.test.ts) covers every function of console.ts. The
    // exported input contracts are Zod schemas, not functions.
    const excludedModules: unknown[] = [...Object.values(consoleModule)];
    const operations = Object.values(referral).filter(
      (value) =>
        typeof value === "function" &&
        !excludedModules.includes(value) &&
        value !== referral.ReferralError &&
        value !== referral.captureHandle &&
        value !== referral.principalRef &&
        value !== referral.environmentMismatch &&
        value !== referral.rewardLedger &&
        value !== referral.createProject &&
        // A worker pass over every Project's due deliveries; it takes the
        // database, not a principal (custom-rewards.integration.test.ts).
        value !== referral.processWebhookBatch &&
        // knownFailure maps an error and reads nothing; runTransaction runs
        // the work of its caller, which scopes it.
        value !== referral.knownFailure &&
        value !== referral.runTransaction &&
        // A read in its caller's transaction, in the Project of a verified
        // Widget JWT.
        value !== referral.participantByRef,
    );
    // The management suite covers the management boundary, including the
    // live membership checks. Keep this registry explicit so any further
    // exported operation still requires coverage.
    const management = [
      referral.createManagedProgram,
      referral.updateManagedProgram,
      // catalog.integration.test.ts covers the Projects of keys and the
      // roles of every catalog operation.
      referral.runCatalogOperation,
    ];
    expect(
      new Set([
        ...rows.map((row) => row.covers ?? row.run),
        ...management,
        // Cross-Project and cross-Workspace checks:
        // recorded-referrals.integration.test.ts.
        referral.recordReferral,
        // The Console link operations, and the page of an arrival, which
        // reads only the code's Project and Program: their cross-Project and
        // cross-Workspace checks are in links.integration.test.ts.
        referral.listLinks,
        referral.updateLink,
        referral.arrivalDestination,
        // A foreign Event: management.integration.test.ts.
        referral.diagnoseManagedEvent,
        // The Program lifecycle: cross-Project, cross-Workspace, and
        // role refusals in program-lifecycle.integration.test.ts. A row here
        // would end the shared Program of P1 for the rows after it.
        referral.getProgramReadiness,
        referral.publishProgram,
        referral.pauseProgram,
        referral.resumeProgram,
        referral.endProgram,
      ]),
    ).toEqual(new Set(operations));
  });

  it.each(cases)(
    "rejects $label and writes nothing",
    async ({ row, workspace, own, other, code, ...variant }) => {
      const before = await tableChecksums(sql);
      const environment =
        "environment" in variant ? variant.environment : "live";
      expect(
        await outcome(
          row.run(
            principal(workspace, environment),
            row.input(ids[own], ids[other]),
          ),
        ),
      ).toEqual({ ok: false, code });
      expect(await tableChecksums(sql)).toEqual(before);
    },
  );

  // Runs after the rejections because some inputs change Project P1. Success,
  // or a later domain refusal, shows that the IDs pass their own Project
  // lookup.
  it.each(labelled)(
    "finds the $label IDs inside their own Project",
    async (row) => {
      const result = await outcome(
        row.run(principal("workspaceA"), row.input(ids.p1, ids.p1)),
      );
      expect(result).not.toEqual({ ok: false, code: "not_found" });
      // A batch records a failed item and continues, so it does not fail.
      expect(result).not.toHaveProperty("value.failures.0");
    },
  );
});

describe("API key environments", () => {
  const signup = (projectId: string) => ({
    type: "signup",
    projectId,
    participant: { kind: "individual", externalId: "environment-signup" },
  });

  it("refuses a Live API key on a Sandbox Project and writes nothing", async () => {
    const before = await tableChecksums(sql);
    expect(
      await outcome(
        intakeEvent(
          principal("workspaceA", "live"),
          signup(world.p1.sandboxProjectId),
        ),
      ),
    ).toEqual({ ok: false, code: "environment_mismatch" });
    expect(await tableChecksums(sql)).toEqual(before);
  });

  it("refuses another Workspace's Sandbox as not found", async () => {
    expect(
      await outcome(
        intakeEvent(
          principal("workspaceB", "sandbox"),
          signup(world.p1.sandboxProjectId),
        ),
      ),
    ).toEqual({ ok: false, code: "not_found" });
  });

  it("accepts a key on a Project of its environment, and a Console user on both", async () => {
    const console: Principal = {
      workspaceId: world.workspaceA,
      kind: "user",
      id: "workspaceA-admin",
    };
    for (const [actor, projectId] of [
      [principal("workspaceA", "sandbox"), world.p1.sandboxProjectId],
      [principal("workspaceA", "live"), world.p2.projectId],
      [console, world.p2.sandboxProjectId],
    ] as const)
      expect(
        await outcome(intakeEvent(actor, signup(projectId))),
      ).toMatchObject({ ok: true });
  });
});

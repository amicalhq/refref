import { and, eq, isNull, lte, getTableColumns, type SQL } from "drizzle-orm";
import { PgDialect, type PgTable } from "drizzle-orm/pg-core";
import type { Effect } from "effect";
import { SignJWT } from "jose";
import { expect, vi } from "vitest";
import type {
  ParticipantRef,
  WidgetReferralsResponse,
  WidgetRewardsResponse,
} from "@refref/api-contracts/v1";
import { schema, type DBType } from "@refref/coredb";
import type { initializeWidget } from "@refref/referral";
import {
  apiKeyPresetPermissions,
  apiKeyStatements,
  defaultWidgetConfig,
} from "@refref/types";

const projects = [
  { id: "project-a", workspaceId: "workspace-a", environment: "live" },
  { id: "project-a2", workspaceId: "workspace-a", environment: "live" },
  {
    id: "project-a-sandbox",
    workspaceId: "workspace-a",
    environment: "sandbox",
  },
  { id: "project-b", workspaceId: "workspace-b", environment: "live" },
  {
    id: "project-b-sandbox",
    workspaceId: "workspace-b",
    environment: "sandbox",
  },
];
// Project A and Project B have a signing secret.
const secrets = [
  {
    projectId: "project-a",
    clientSecret: "secret-a",
    workspaceId: "workspace-a",
  },
  {
    projectId: "project-b",
    clientSecret: "secret-b",
    workspaceId: "workspace-b",
  },
];
const programs = projects.map((project) => ({
  id: project.id.replace("project", "program"),
  projectId: project.id,
  status: "active",
  config: { widgetConfig: { title: "Refer a friend" } },
}));

// Match equality predicates against fixtures, so missing ownership filters
// return foreign rows instead of being hidden by a canned database response.
function matches(table: PgTable, row: Record<string, unknown>, where: SQL) {
  const query = new PgDialect().sqlToQuery(where);
  const columns = getTableColumns(table);
  const predicates = [...query.sql.matchAll(/"[^"]+"\."([^"]+)" = \$(\d+)/g)];
  if (!predicates.length)
    throw new Error(`Unsupported predicate: ${query.sql}`);
  return predicates.every(([, column, parameter]) => {
    const property = Object.keys(columns).find(
      (key) => columns[key]?.name === column,
    );
    return (
      property !== undefined &&
      row[property] === query.params[Number(parameter) - 1]
    );
  });
}

const queryOps = { eq, and, isNull, lte };

function lookup(table: PgTable, rows: Record<string, unknown>[]) {
  return vi.fn(
    async (options: { where: (table: PgTable, ops: typeof queryOps) => SQL }) =>
      rows.find((row) => matches(table, row, options.where(table, queryOps))),
  );
}

/** The `requestId` of each error body: the Fastify request id. */
export const requestId = expect.stringMatching(/^rq_[a-z0-9]{16}$/) as unknown;

// All Programs, including Projects whose signing secret is missing.
const programSecrets = programs.map((program) => {
  const secret = secrets.find((row) => row.projectId === program.projectId);
  return {
    ...program,
    workspaceId: projects.find((row) => row.id === program.projectId)
      ?.workspaceId,
    clientSecret: null,
    ...secret,
  };
});

/**
 * The Widget JWT query of the secret, the Project, and the Workspace of a
 * Program: a `select` chain that joins the Project and its
 * secret and names `program.id`.
 */
function secretSelect() {
  let predicate: SQL | undefined;
  const query = {
    from: () => query,
    innerJoin: () => query,
    leftJoin: () => query,
    where: (where: SQL) => {
      predicate = where;
      return query;
    },
    limit: async () =>
      programSecrets
        .filter((row) => predicate && matches(schema.program, row, predicate))
        .map(({ clientSecret, projectId, workspaceId }) => ({
          clientSecret,
          projectId,
          workspaceId,
        })),
  };
  return query;
}

/**
 * A fake Database for an app built with `buildApp`. Workspace A owns
 * Projects A and A2, and Workspace B owns Project B; each Project has one
 * active Program. Program A has one purchase benefit rule. Writes resolve
 * without effect. The shared services that own participants, such as Widget
 * init, are mocks in the tests that call them.
 */
export function makeDb() {
  const db = {
    // The health check query, and the count of a request limit,
    // which is always the first request of its window.
    execute: vi.fn().mockResolvedValue([{ current: 1, ttl: 60_000 }]),
    query: {
      workspace: {
        findFirst: lookup(schema.workspace, [
          { id: "workspace-a", name: "A" },
          { id: "workspace-b", name: "B" },
        ]),
      },
      project: { findFirst: lookup(schema.project, projects) },
      program: { findFirst: lookup(schema.program, programs) },
      benefitRule: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "rule-a",
            eventType: "purchase",
            initialEffectiveAt: new Date(),
            beneficiaryRole: "referrer",
          },
        ]),
      },
    },
    select: vi.fn(secretSelect),
    insert: vi.fn().mockReturnThis(),
    values: vi.fn().mockReturnThis(),
    onConflictDoNothing: vi.fn().mockReturnThis(),
    onConflictDoUpdate: vi.fn().mockReturnThis(),
    returning: vi.fn().mockResolvedValue([{ id: "unused-write" }]),
    transaction: vi.fn(async (callback: (tx: DBType) => unknown) =>
      callback(db as unknown as DBType),
    ),
  };
  return db;
}

/** The participant that `widgetToken` names by default. */
export const widgetParticipant: ParticipantRef = {
  kind: "individual",
  externalId: "user-a",
};

/**
 * A Widget JWT of a Program for a participant, signed with Project A's
 * secret by default. The token names the Program, not its Project. `sub` is
 * the external ID of the participant and `participantKind` its kind. `scope`
 * is `widget:read` by default. `email` adds the contact email claim.
 */
export async function widgetToken(
  programId: string,
  {
    secret = "secret-a",
    participant = widgetParticipant,
    scope = "widget:read",
    email,
  }: {
    secret?: string;
    participant?: ParticipantRef;
    scope?: string;
    email?: string;
  } = {},
) {
  return new SignJWT({
    programId,
    scope,
    participantKind: participant.kind,
    email,
  })
    .setProtectedHeader({ alg: "HS256", typ: "refref-widget+jwt" })
    .setAudience("refref-widget")
    .setIssuedAt()
    .setSubject(participant.externalId)
    .setExpirationTime("5m")
    .sign(new TextEncoder().encode(secret));
}

type WidgetInit = Effect.Success<ReturnType<typeof initializeWidget>>;
/**
 * Results of the Widget init service: participant A enrolled in Program A
 * with code `abc1234` (and a landing page), and participant A not enrolled.
 */
export const widgetInit = {
  enrolled: {
    status: "enrolled",
    participantId: "participant-a",
    enrollmentId: "enrollment-a",
    programId: "program-a",
    refCode: { id: "code-a", code: "abc1234" },
    sharesLink: true,
    widgetConfig: { ...defaultWidgetConfig, title: "Refer a friend" },
    brand: {
      name: "Acme",
      logoUrl: "https://acme.example.test/logo.svg",
      logoDarkUrl: null,
      iconUrl: null,
      color: "#0e7490",
    },
    showBranding: true,
    offer: { referrer: [], referee: [] },
    latestRewardAt: null,
  },
  notEnrolled: {
    status: "not_enrolled",
    participantId: "participant-a",
    history: null,
  },
} satisfies Record<string, WidgetInit>;

/** The app settings of a capture in a Project with an app. */
export const captureApp = {
  playPackageName: "com.acme.app",
  appStoreId: "1234567890",
  androidRedirect: true,
  iosInterstitial: true,
  brand: widgetInit.enrolled.brand,
  showBranding: true,
};

/** Results of the Widget referral and Reward reads: one item of each. */
export const widgetActivity = {
  referrals: {
    items: [
      {
        id: "referral-a",
        date: "2026-01-02T00:00:00.000Z",
        label: "Maya R.",
        status: "rewarded",
        rewardCount: 1,
      },
    ],
    nextCursor: null,
  },
  rewards: {
    summary: {
      referralCount: 1,
      rewardCount: 1,
      earned: [
        { currency: "USD", currencyExponent: 2, netAmountMinor: "5000" },
      ],
      latestRewardAt: "2026-01-03T00:00:00.000Z",
    },
    items: [
      {
        id: "reward-a",
        date: "2026-01-03T00:00:00.000Z",
        role: "referrer",
        referralId: "referral-a",
        benefitKind: "cash",
        money: {
          amountMinor: "5000",
          netAmountMinor: "5000",
          currency: "USD",
          currencyExponent: 2,
        },
        discount: null,
        custom: null,
        status: "pending",
      },
    ],
    nextCursor: null,
  },
} satisfies {
  referrals: WidgetReferralsResponse;
  rewards: WidgetRewardsResponse;
};

/** The Better Auth `permissions` of a full-access key of every Project. */
export const fullAccessKeyPermissions = apiKeyStatements(
  apiKeyPresetPermissions.full_access,
);

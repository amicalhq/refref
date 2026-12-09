import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import {
  createTenantWorld,
  migratedDatabase,
  tableChecksums,
  tenantWorldStart,
  type ConsoleUser,
  type TenantWorld,
} from "../../coredb/test/tenant-world.js";
import * as consoleModule from "../src/console.js";
import {
  defaultProject,
  getEvent,
  getParticipant,
  getProject,
  getProjectSecrets,
  getProgram,
  getProgramSummary,
  getReferral,
  getReward,
  listBenefitRules,
  listEvents,
  listParticipants,
  listProjects,
  listPrograms,
  listPurchases,
  listPurchaseTotals,
  listReferrals,
  listReferrers,
  listRewardAdjustments,
  listRewardEvaluations,
  listRewardTerms,
  listRewards,
  workspaceProject,
  searchProject,
  updateProject,
  updateQualifyingEventTypes,
  updateProjectMobileApp,
} from "../src/console.js";
import { processRewardBatch } from "../src/earning.js";
import { intakeEvent } from "../src/events.js";
import { submitPaidHistory } from "../src/evidence.js";
import { createManagedProgram } from "../src/management.js";
import { processAttributionBatch } from "../src/processing.js";
import type { Principal, ReferralError } from "../src/service.js";
import {
  accepted,
  later,
  processed,
  seedTenantFacts,
  type TenantProjectFacts,
} from "./tenant-facts.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let sql: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
let world: TenantWorld;
let ids: Awaited<ReturnType<typeof seedTenantFacts>>;

/** The world's referee participant, as the tenant names it. */
const referee = (own: TenantProjectFacts) => ({
  kind: "individual" as const,
  externalId: own.refereeExternalId,
});
const backend = (workspaceId: string): Principal => ({
  workspaceId,
  kind: "api_key",
  id: "console-backend",
  environment: "live",
});

beforeAll(async () => {
  cluster = await startPostgres();
  sql = await migratedDatabase(cluster, "console");
  db = drizzle(sql, { schema });
  world = await createTenantWorld(sql);
  ids = await seedTenantFacts(db, world);
  // A paid Purchase in each Project that earns under the purchase rule. Paid
  // history that lists the Purchase replaces the world's history. The world's
  // earlier refund of the Purchase then makes a reward adjustment.
  for (const own of Object.values(ids)) {
    const principal = backend(own.workspaceId);
    const scope = {
      projectId: own.projectId,
    };
    await accepted(
      db,
      intakeEvent(principal, {
        type: "purchase",
        ...scope,
        participant: referee(own),
        purchase: {
          resourceType: "invoice",
          externalResourceId: own.refundResourceId,
          paidAt: "2024-01-03T18:00:00.000Z",
          currency: "USD",
          currencyExponent: 2,
          paidAmountMinor: "1000",
          taxMinor: "0",
          commissionableAmountMinor: "1000",
        },
      }),
    );
    await accepted(
      db,
      submitPaidHistory(principal, {
        ...scope,
        sourceEvidenceId: `${own.key}-console-history`,
        supersedesEvidenceId: own.paidHistoryEvidenceId,
        participant: referee(own),
        coverage: {
          from: tenantWorldStart.toISOString(),
          through: "2024-01-05T00:00:00.000Z",
          complete: true,
          purchaseKeys: [
            {
              resourceType: "invoice",
              externalResourceId: own.refundResourceId,
            },
          ],
        },
        sourceSnapshot: { source: "console" },
      }),
    );
    for (const batch of [processAttributionBatch, processRewardBatch])
      await processed(
        db,
        batch(principal, { projectId: own.projectId, now: later() }),
      );
  }
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});

function outcome(operation: Effect.Effect<unknown, ReferralError, Database>) {
  return Effect.runPromise(
    operation.pipe(
      Effect.match({
        onFailure: (error) => ({ ok: false as const, code: error.code }),
        onSuccess: (value) => ({ ok: true as const, value }),
      }),
      Effect.provideService(Database, db),
    ),
  );
}
/** The Console principal of a signed-in user. */
const user = (member: ConsoleUser): Principal => ({
  workspaceId: member.workspaceId,
  kind: "user",
  id: member.userId,
});

type Ids = TenantProjectFacts;
type Service = (
  principal: Principal,
  input: unknown,
) => Effect.Effect<unknown, ReferralError, Database>;
type Row = {
  name: string;
  run: Service;
  /** Input for the `own` Project, with the record ID field from `other`. */
  input: (own: Ids, other: Ids) => Record<string, unknown>;
  /**
   * The answer for a record ID of another Project. A read of one record
   * answers `not_found`; a list that the ID filters has no rows.
   */
  foreign?: "not_found" | { empty: unknown };
  /** The `projectId` of each record in the result. */
  projectIds: (result: unknown) => unknown[];
};

const record = (result: unknown) => [
  (result as { projectId: string }).projectId,
];
const records = (result: unknown) =>
  (result as { projectId: string }[]).map((row) => row.projectId);
/** The `projectId` of each record of a participant detail. */
const participantDetail = (result: unknown) => {
  const { participant, referredBy, ...lists } = result as Record<
    "participant" | "referredBy",
    { projectId: string } | null
  > &
    Record<
      "enrollments" | "refCodes" | "links" | "referrals" | "events",
      { projectId: string }[]
    >;
  return [participant, referredBy, ...Object.values(lists).flat()]
    .filter((row) => row !== null)
    .map((row) => row.projectId);
};
const scope = (own: Ids) => ({ projectId: own.projectId });
const page = (own: Ids) => ({ projectId: own.projectId, offset: 0 });

// The Console services, by the Console operation that each one serves.
const rows: Row[] = [
  {
    name: "project.get",
    run: getProject,
    input: scope,
    projectIds: (result) => [(result as { id: string }).id],
  },
  {
    name: "project.update",
    run: updateProject,
    // The name that the Project has, so that the other tests see no change.
    input: (own) => ({
      projectId: own.projectId,
      name: `Project ${own.key.toUpperCase()}`,
    }),
    projectIds: (result) => [(result as { id: string }).id],
  },
  {
    name: "project.updateQualifyingEventTypes",
    run: updateQualifyingEventTypes,
    // The default list, so that the other tests see no change.
    input: (own) => ({
      projectId: own.projectId,
      qualifyingEventTypes: ["signup", "purchase"],
    }),
    projectIds: (result) => [(result as { id: string }).id],
  },
  {
    name: "project.updateMobileApp",
    run: updateProjectMobileApp,
    // No app, so that the other tests see no change.
    input: (own) => ({
      projectId: own.projectId,
      playPackageName: null,
      appStoreId: null,
      androidRedirect: false,
      iosInterstitial: false,
    }),
    projectIds: (result) => [(result as { id: string }).id],
  },
  {
    name: "projectSecrets.get",
    run: getProjectSecrets,
    input: scope,
    // The secrets have no Project ID; a test below checks the client ID.
    projectIds: () => [],
  },
  {
    name: "program.getById",
    run: getProgram,
    input: (own, other) => ({ projectId: own.projectId, id: other.programId }),
    foreign: "not_found",
    projectIds: record,
  },
  {
    name: "program.getAll",
    run: listPrograms,
    input: scope,
    projectIds: records,
  },
  {
    name: "participants.getAll",
    run: listParticipants,
    input: page,
    projectIds: records,
  },
  {
    name: "participants.getById",
    run: getParticipant,
    input: (own, other) => ({
      projectId: own.projectId,
      id: other.referrerParticipantId,
    }),
    foreign: "not_found",
    projectIds: participantDetail,
  },
  // The referee detail has the referral that names it and its Events.
  {
    name: "participants.getById (referee)",
    run: getParticipant,
    input: (own, other) => ({
      projectId: own.projectId,
      id: other.refereeParticipantId,
    }),
    foreign: "not_found",
    projectIds: participantDetail,
  },
  {
    name: "referrers.getAll",
    run: listReferrers,
    input: page,
    projectIds: records,
  },
  {
    name: "referrals.getAll",
    run: listReferrals,
    input: page,
    projectIds: records,
  },
  {
    name: "referrals.getById",
    run: getReferral,
    input: (own, other) => ({ projectId: own.projectId, id: other.referralId }),
    foreign: "not_found",
    projectIds: record,
  },
  {
    name: "events.getAll",
    run: listEvents,
    input: page,
    projectIds: records,
  },
  {
    name: "events.getById",
    run: getEvent,
    input: (own, other) => ({
      projectId: own.projectId,
      id: other.signupEventId,
    }),
    foreign: "not_found",
    projectIds: record,
  },
  {
    name: "events.purchases",
    run: listPurchases,
    input: page,
    projectIds: records,
  },
  {
    name: "events.purchaseTotals",
    run: listPurchaseTotals,
    input: (own, other) => ({
      projectId: own.projectId,
      participantIds: [other.referrerParticipantId, other.refereeParticipantId],
    }),
    foreign: { empty: [] },
    // The totals have no Project ID; a test below checks them.
    projectIds: () => [],
  },
  {
    name: "rewards.getAll",
    run: listRewards,
    input: page,
    projectIds: records,
  },
  {
    name: "rewards.getById",
    run: getReward,
    input: (own, other) => ({
      projectId: own.projectId,
      id: other.earnedRewardId,
    }),
    foreign: "not_found",
    projectIds: record,
  },
  {
    name: "rewards.evaluations",
    run: listRewardEvaluations,
    input: page,
    projectIds: records,
  },
  {
    name: "rewards.adjustments",
    run: listRewardAdjustments,
    input: page,
    projectIds: records,
  },
  {
    name: "benefitRules.getByProgram",
    run: listBenefitRules,
    input: (own, other) => ({
      projectId: own.projectId,
      programId: other.programId,
    }),
    foreign: { empty: [] },
    projectIds: records,
  },
  {
    name: "benefitRules.terms",
    run: listRewardTerms,
    input: (own, other) => ({
      projectId: own.projectId,
      ruleId: other.signupRuleId,
    }),
    foreign: { empty: [] },
    projectIds: records,
  },
  {
    // World IDs and names contain the Project key, for example "p2-referrer".
    name: "search.global",
    run: searchProject,
    input: (own, other) => ({ projectId: own.projectId, query: other.key }),
    foreign: { empty: { participants: [], programs: [] } },
    // The matches have no Project ID; a test below checks their IDs.
    projectIds: () => [],
  },
  {
    name: "analytics.summary",
    run: getProgramSummary,
    input: (own, other) => ({
      projectId: own.projectId,
      programId: other.programId,
    }),
    foreign: "not_found",
    // A test below checks the counts.
    projectIds: () => [],
  },
];

// Workspace B's owner with Project P1 of Workspace A; Workspace A's
// Sandbox API key with its Live Project P1; and an unknown
// Project, which gets the same `not_found` as another Workspace's Project.
const projectRefusals = [
  {
    variant: "another Workspace's Project",
    principal: () => user(world.users.ownerB),
    input: (row: Row) => row.input(ids.p1, ids.p1),
    code: "not_found",
  },
  {
    variant: "a Sandbox API key on a Live Project",
    principal: (): Principal => ({
      workspaceId: world.workspaceA,
      kind: "api_key",
      id: "console-backend",
      environment: "sandbox",
    }),
    input: (row: Row) => row.input(ids.p1, ids.p1),
    code: "environment_mismatch",
  },
  {
    variant: "an unknown Project",
    principal: () => user(world.users.adminA),
    input: (row: Row) => ({
      ...row.input(ids.p1, ids.p1),
      projectId: "unknown-project",
    }),
    code: "not_found",
  },
] as const;
// Workspace B's owner in P3 with P1 IDs, and Workspace A's admin in P1
// with sibling P2 IDs.
const foreignIds = [
  {
    variant: "Workspace A ID in Workspace B's Project",
    user: "ownerB",
    own: "p3",
    other: "p1",
  },
  { variant: "sibling Project ID", user: "adminA", own: "p1", other: "p2" },
] as const;

describe("Workspace and Project isolation of Console services", () => {
  it("covers every Console service of console.ts", () => {
    // The Project lookups by Workspace have their own tests below.
    const services = Object.values(consoleModule).filter(
      (service) => service !== defaultProject && service !== workspaceProject,
    );
    expect(new Set([...rows.map((row) => row.run), listProjects])).toEqual(
      new Set(services),
    );
  });

  it.each(
    rows.flatMap((row) =>
      projectRefusals.map((refusal) => ({
        ...refusal,
        row,
        label: `${row.name}: ${refusal.variant}`,
      })),
    ),
  )(
    "refuses $label and writes nothing",
    async ({ row, principal, input, code }) => {
      const before = await tableChecksums(sql);
      expect(await outcome(row.run(principal(), input(row)))).toEqual({
        ok: false,
        code,
      });
      expect(await tableChecksums(sql)).toEqual(before);
    },
  );

  it.each(
    rows.flatMap(({ foreign, ...row }) =>
      foreign === undefined
        ? []
        : foreignIds.map((variant) => ({
            ...variant,
            row,
            foreign,
            label: `${row.name}: ${variant.variant}`,
          })),
    ),
  )(
    "answers $label as another Project's record and writes nothing",
    async ({ row, foreign, user: member, own, other }) => {
      const before = await tableChecksums(sql);
      const result = await outcome(
        row.run(user(world.users[member]), row.input(ids[own], ids[other])),
      );
      expect(result).toEqual(
        foreign === "not_found"
          ? { ok: false, code: "not_found" }
          : { ok: true, value: foreign.empty },
      );
      expect(await tableChecksums(sql)).toEqual(before);
    },
  );

  // Both Projects of Workspace A, each by its own ID, while sibling
  // records exist. A member reaches every Console service.
  it.each(
    rows.flatMap((row) => (["p1", "p2"] as const).map((key) => ({ row, key }))),
  )(
    "returns only Project $key records from $row.name",
    async ({ row, key }) => {
      const own = ids[key];
      const result = await accepted(
        db,
        row.run(user(world.users.memberA), row.input(own, own)),
      );
      expect(row.projectIds(result)).toEqual(
        row.projectIds(result).map(() => own.projectId),
      );
    },
  );

  it.each(["p1", "p2"] as const)(
    "has records in each Project %s list, so the scope checks above see rows",
    async (key) => {
      const own = ids[key];
      const principal = user(world.users.memberA);
      for (const row of rows.filter(
        (candidate) => candidate.projectIds === records,
      ))
        expect(
          await accepted(db, row.run(principal, row.input(own, own))),
          row.name,
        ).not.toHaveLength(0);
    },
  );
});

describe("Console Project services", () => {
  it("lists the principal's Live Projects with their Sandbox, in the default Project order", async () => {
    const projects = await accepted(
      db,
      listProjects(user(world.users.memberA), {}),
    );
    expect(projects.map((project) => project.id)).toEqual([
      ids.p1.projectId,
      ids.p2.projectId,
    ]);
    expect(projects).toEqual(
      [ids.p1, ids.p2].map(
        (p) =>
          expect.objectContaining({
            workspaceId: world.workspaceA,
            environment: "live",
            sandbox: { id: p.sandboxProjectId, slug: p.sandboxSlug },
          }) as unknown,
      ),
    );
    expect((await defaultProject(db, world.workspaceA))?.id).toBe(
      ids.p1.projectId,
    );
  });

  it("refuses an unknown Workspace, a blank principal, and any input", async () => {
    const principal = (workspaceId: string, id: string): Principal => ({
      workspaceId,
      kind: "user",
      id,
    });
    const member = world.users.memberA;
    for (const [actor, input] of [
      [principal("unknown-workspace", member.userId), {}],
      [principal(world.workspaceA, ""), {}],
      [
        principal(world.workspaceA, member.userId),
        { projectId: ids.p1.projectId },
      ],
    ] as const)
      expect(await outcome(listProjects(actor, input))).toMatchObject({
        ok: false,
      });
  });

  it("refuses an API key and a system principal, which do not reach both Projects of a pair", async () => {
    const key = (environment: "live" | "sandbox"): Principal => ({
      workspaceId: world.workspaceA,
      kind: "api_key",
      id: "console-backend",
      environment,
    });
    // Each principal with a Project that it reaches in other services.
    const cases: [Principal, string][] = [
      [key("live"), ids.p1.projectId],
      [key("sandbox"), ids.p1.sandboxProjectId],
      [
        { workspaceId: world.workspaceA, kind: "system", id: "worker" },
        ids.p1.projectId,
      ],
    ];
    const refused = { ok: false, code: "not_found" };
    for (const [principal, projectId] of cases) {
      expect(await outcome(listProjects(principal, {}))).toEqual(refused);
      expect(await outcome(getProject(principal, { projectId }))).toEqual(
        refused,
      );
    }
  });

  it("chooses the oldest Live Project of the Workspace, then the lowest ID", async () => {
    const workspaceId = "workspace-default";
    await db
      .insert(schema.workspace)
      .values({ id: workspaceId, name: "Default order" });
    expect(await defaultProject(db, workspaceId)).toBeUndefined();
    const createdAt = new Date("2024-02-01T00:00:00.000Z");
    const at = (days: number) =>
      new Date(createdAt.getTime() + days * 86_400_000);
    // Inserted out of order: a newer Project first, then two of the same age.
    // Each Sandbox is older than every Live Project, so it would come first.
    for (const [id, age] of [
      ["prj-default-c", 1],
      ["prj-default-b", 0],
      ["prj-default-a", 0],
    ] as const)
      await db.transaction(async (tx) => {
        const project = {
          workspaceId,
          name: id,
          url: "https://default.example.test",
        };
        await tx.insert(schema.project).values({
          ...project,
          id,
          slug: id,
          environment: "live",
          createdAt: at(age),
        });
        await tx.insert(schema.project).values({
          ...project,
          id: `${id}-sandbox`,
          slug: `${id}-sandbox`,
          environment: "sandbox",
          liveProjectId: id,
          createdAt: at(-1),
        });
      });
    expect(await defaultProject(db, workspaceId)).toMatchObject({
      id: "prj-default-a",
      environment: "live",
    });
    const principal: Principal = {
      workspaceId,
      kind: "user",
      id: "u",
    };
    expect(await accepted(db, listProjects(principal, {}))).toEqual(
      ["prj-default-a", "prj-default-b", "prj-default-c"].map(
        (id) =>
          expect.objectContaining({
            id,
            sandbox: { id: `${id}-sandbox`, slug: `${id}-sandbox` },
          }) as unknown,
      ),
    );
  });

  it("finds a Project by ID only in its own Workspace", async () => {
    for (const id of [
      ids.p1.projectId,
      ids.p1.sandboxProjectId,
      ids.p2.projectId,
    ])
      expect(await workspaceProject(db, world.workspaceA, id)).toMatchObject({
        id,
        workspaceId: world.workspaceA,
      });
    for (const segment of [
      ids.p3.projectId,
      ids.p3.sandboxProjectId,
      "unknown-project",
      // A Project slug names no Project in a Console URL.
      ids.p1.key,
    ])
      expect(
        await workspaceProject(db, world.workspaceA, segment),
      ).toBeUndefined();
  });

  it("reaches both Projects of a pair, each with the ID of the other", async () => {
    const principal = user(world.users.memberA);
    for (const p of [ids.p1, ids.p2]) {
      expect(
        await accepted(db, getProject(principal, { projectId: p.projectId })),
      ).toMatchObject({
        id: p.projectId,
        environment: "live",
        counterpartId: p.sandboxProjectId,
      });
      expect(
        await accepted(
          db,
          getProject(principal, { projectId: p.sandboxProjectId }),
        ),
      ).toMatchObject({
        id: p.sandboxProjectId,
        environment: "sandbox",
        liveProjectId: p.projectId,
        counterpartId: p.projectId,
      });
    }
  });

  it("returns the Project's own client credentials", async () => {
    for (const p of [ids.p1, ids.p2])
      expect(
        await accepted(
          db,
          getProjectSecrets(user(world.users.adminA), {
            projectId: p.projectId,
          }),
        ),
      ).toEqual({ clientId: p.clientId, clientSecret: p.clientSecret });
  });

  // `project.update` is open to every member of the Workspace.
  it("updates only the named Project, for a member too, and refuses an empty change", async () => {
    const principal = user(world.users.memberA);
    const before = await tableChecksums(sql);
    for (const input of [
      { projectId: ids.p2.projectId },
      { projectId: ids.p2.projectId, url: "ftp://example.test" },
      { projectId: ids.p2.projectId, name: "" },
      { projectId: ids.p2.projectId, slug: "chosen" },
    ])
      expect(await outcome(updateProject(principal, input))).toEqual({
        ok: false,
        code: "invalid",
      });
    expect(await tableChecksums(sql)).toEqual(before);
    const url = "https://renamed.example.test";
    expect(
      await accepted(
        db,
        updateProject(principal, { projectId: ids.p2.projectId, url }),
      ),
    ).toMatchObject({ id: ids.p2.projectId, name: "Project P2", url });
    const [sibling] = await db
      .select()
      .from(schema.project)
      .where(eq(schema.project.id, ids.p1.projectId));
    expect(sibling).toMatchObject({ url: "https://p1.example.test" });
  });

  it("renames both Projects of a pair together, and each keeps its own URL", async () => {
    const principal = user(world.users.adminA);
    const pair = [ids.p2.projectId, ids.p2.sandboxProjectId];
    const read = () =>
      db
        .select({
          id: schema.project.id,
          name: schema.project.name,
          url: schema.project.url,
        })
        .from(schema.project)
        .where(inArray(schema.project.id, pair));
    const urls = new Map((await read()).map((row) => [row.id, row.url]));
    for (const [projectId, name] of [
      [ids.p2.sandboxProjectId, "Renamed P2"],
      [ids.p2.projectId, "Project P2"],
    ] as const) {
      await accepted(db, updateProject(principal, { projectId, name }));
      expect(await read()).toEqual(
        expect.arrayContaining(
          pair.map((id) => ({ id, name, url: urls.get(id) })),
        ),
      );
    }
  });

  it("sets the brand of both Projects of a pair, and refuses a non-HTTPS image or a bad color", async () => {
    const principal = user(world.users.adminA);
    const pair = [ids.p2.projectId, ids.p2.sandboxProjectId];
    const read = () =>
      db
        .select({
          logo: schema.project.logo,
          logoDark: schema.project.logoDark,
          icon: schema.project.icon,
          brandColor: schema.project.brandColor,
        })
        .from(schema.project)
        .where(inArray(schema.project.id, pair));
    const brand = {
      logo: "https://p2.example.test/logo.svg",
      logoDark: "https://p2.example.test/logo-dark.svg",
      icon: "https://p2.example.test/icon.png",
      brandColor: "#0e7490",
    };
    await accepted(
      db,
      updateProject(principal, {
        projectId: ids.p2.sandboxProjectId,
        ...brand,
      }),
    );
    expect(await read()).toEqual([brand, brand]);
    for (const input of [
      { logo: "http://p2.example.test/logo.svg" },
      { brandColor: "teal" },
    ])
      expect(
        await outcome(
          updateProject(principal, { projectId: ids.p2.projectId, ...input }),
        ),
      ).toEqual({ ok: false, code: "invalid" });
    // Null removes an image or the color.
    await accepted(
      db,
      updateProject(principal, {
        projectId: ids.p2.projectId,
        logoDark: null,
        brandColor: null,
      }),
    );
    const cleared = { ...brand, logoDark: null, brandColor: null };
    expect(await read()).toEqual([cleared, cleared]);
  });

  it("sets the app of only the named Project, and refuses a switch without its store's identifier", async () => {
    const principal = user(world.users.adminA);
    const off = {
      playPackageName: null,
      appStoreId: null,
      androidRedirect: false,
      iosInterstitial: false,
    };
    const before = await tableChecksums(sql);
    for (const app of [
      { ...off, androidRedirect: true },
      { ...off, iosInterstitial: true },
      { ...off, playPackageName: "acme" },
      { ...off, appStoreId: "id123" },
    ])
      expect(
        await outcome(
          updateProjectMobileApp(principal, {
            projectId: ids.p2.projectId,
            ...app,
          }),
        ),
      ).toEqual({ ok: false, code: "invalid" });
    expect(await tableChecksums(sql)).toEqual(before);
    const app = {
      playPackageName: "com.acme.app",
      appStoreId: "123456789",
      androidRedirect: true,
      iosInterstitial: true,
    };
    expect(
      await accepted(
        db,
        updateProjectMobileApp(principal, {
          projectId: ids.p2.projectId,
          ...app,
        }),
      ),
    ).toMatchObject({ id: ids.p2.projectId, ...app });
    // The Sandbox and the other Projects keep no app.
    for (const projectId of [ids.p2.sandboxProjectId, ids.p1.projectId])
      expect(
        await accepted(db, getProject(principal, { projectId })),
      ).toMatchObject(off);
    // The database refuses a switch without its identifier, also outside
    // the service.
    await expect(
      sql`UPDATE project SET play_package_name = NULL WHERE id = ${ids.p2.projectId}`,
    ).rejects.toThrow(/project_android_redirect_check/);
    await accepted(
      db,
      updateProjectMobileApp(principal, {
        projectId: ids.p2.projectId,
        ...off,
      }),
    );
  });

  it("sets the qualifying event types of only the named Project", async () => {
    const principal = user(world.users.adminA);
    const before = await tableChecksums(sql);
    for (const qualifyingEventTypes of [
      [],
      ["signup", "signup"],
      ["demo_booked"],
    ])
      expect(
        await outcome(
          updateQualifyingEventTypes(principal, {
            projectId: ids.p2.projectId,
            qualifyingEventTypes,
          }),
        ),
      ).toEqual({ ok: false, code: "invalid" });
    expect(await tableChecksums(sql)).toEqual(before);
    const qualifyingEventTypes = ["purchase", "custom_demo_booked"];
    expect(
      await accepted(
        db,
        updateQualifyingEventTypes(principal, {
          projectId: ids.p2.projectId,
          qualifyingEventTypes,
        }),
      ),
    ).toMatchObject({ id: ids.p2.projectId, qualifyingEventTypes });
    expect(
      await accepted(
        db,
        getProject(principal, { projectId: ids.p2.projectId }),
      ),
    ).toMatchObject({ qualifyingEventTypes });
    // The Sandbox and the other Projects keep the default.
    for (const projectId of [ids.p2.sandboxProjectId, ids.p1.projectId])
      expect(
        await accepted(db, getProject(principal, { projectId })),
      ).toMatchObject({ qualifyingEventTypes: ["signup", "purchase"] });
    await accepted(
      db,
      updateQualifyingEventTypes(principal, {
        projectId: ids.p2.projectId,
        qualifyingEventTypes: ["signup", "purchase"],
      }),
    );
  });
});

describe("Console record services", () => {
  it("returns the referrer with its enrollment, code, link, and referral", async () => {
    const own = ids.p2;
    const detail = await accepted(
      db,
      getParticipant(user(world.users.memberA), {
        projectId: own.projectId,
        id: own.referrerParticipantId,
      }),
    );
    expect(detail).toMatchObject({
      participant: {
        id: own.referrerParticipantId,
        kind: "individual",
        externalId: own.referrerExternalId,
      },
      enrollments: [{ id: own.enrollmentId }],
      refCodes: [
        { id: own.refCodeId, code: own.refCode, programId: own.programId },
      ],
      links: [{ id: own.reflinkId, slug: own.slug }],
      referredBy: null,
      referrals: [
        {
          id: own.referralId,
          referrerParticipantId: own.referrerParticipantId,
          refereeParticipantId: own.refereeParticipantId,
        },
      ],
      // The referrer is the participant of no Event.
      events: [],
    });
  });

  it("returns the referee with the referral that names it and its Events", async () => {
    const own = ids.p2;
    const detail = await accepted(
      db,
      getParticipant(user(world.users.memberA), {
        projectId: own.projectId,
        id: own.refereeParticipantId,
      }),
    );
    // Its signup enrolled it, with its code.
    expect(detail).toMatchObject({
      participant: { id: own.refereeParticipantId },
      enrollments: [{ programId: own.programId, endsAt: null }],
      refCodes: [{ programId: own.programId }],
      links: [],
      referredBy: { id: own.referralId },
      referrals: [],
    });
    // The signup and the Purchase of the setup, newest first.
    expect(detail.events.map((event) => event.type)).toEqual([
      "purchase",
      "signup",
    ]);
    expect(detail.events[1]).toMatchObject({ id: own.signupEventId });
  });

  it("marks referrers and referees, and filters participants by kind", async () => {
    const principal = user(world.users.memberA);
    // Project P2: the tests below count the participants of P1.
    const own = ids.p2;
    const list = (input: object) =>
      accepted(
        db,
        listParticipants(principal, { projectId: own.projectId, ...input }),
      );
    const marks = (rows: Awaited<ReturnType<typeof list>>) =>
      rows.map(({ id, isReferrer, isReferee }) => ({
        id,
        isReferrer,
        isReferee,
      }));
    const expected = [
      {
        id: own.referrerParticipantId,
        isReferrer: true,
        isReferee: false,
      },
      // Its signup enrolled the referee.
      {
        id: own.refereeParticipantId,
        isReferrer: true,
        isReferee: true,
      },
    ];
    expect(marks(await list({}))).toEqual(expect.arrayContaining(expected));
    expect(await list({})).toHaveLength(2);
    expect(marks(await list({ kind: "individual" }))).toEqual(
      expect.arrayContaining(expected),
    );
    expect(await list({ kind: "group" })).toEqual([]);
    // A group participant of the Project, with no role.
    const [group] = await db
      .insert(schema.participant)
      .values({
        projectId: own.projectId,
        kind: "group",
        externalId: "listed-group",
        provenance: { principal: "system:seed", operation: "console-test" },
      })
      .returning();
    if (!group) throw new Error("Participant insert returned no row.");
    expect(marks(await list({ kind: "group" }))).toEqual([
      { id: group.id, isReferrer: false, isReferee: false },
    ]);
    expect(
      (await list({ kind: "individual" })).map((row) => row.id),
    ).not.toContain(group.id);
    expect(marks(await list({}))).toEqual(
      expect.arrayContaining([
        ...expected,
        { id: group.id, isReferrer: false, isReferee: false },
      ]),
    );
    expect(await list({})).toHaveLength(3);
    expect(
      await outcome(
        listParticipants(principal, {
          projectId: own.projectId,
          kind: "account",
        }),
      ),
    ).toEqual({ ok: false, code: "invalid" });
    // The Referrers page lists only the participants with an enrollment:
    // both, since the signup of the referee enrolled it.
    expect(
      (
        await accepted(
          db,
          listReferrers(principal, { projectId: own.projectId, offset: 0 }),
        )
      )
        .map((row) => row.id)
        .toSorted(),
    ).toEqual([own.referrerParticipantId, own.refereeParticipantId].toSorted());
  });

  it("finds the participant and Program matches of a query, and nothing for a blank query", async () => {
    const principal = user(world.users.memberA);
    const own = ids.p1;
    const search = (query: string) =>
      accepted(
        db,
        searchProject(principal, { projectId: own.projectId, query }),
      );
    const found = await search(own.key);
    expect(found.programs).toEqual([
      { id: own.programId, name: `Program ${own.key.toUpperCase()}` },
    ]);
    expect(found.participants).toEqual(
      expect.arrayContaining([
        {
          id: own.referrerParticipantId,
          kind: "individual",
          externalId: own.referrerExternalId,
          email: null,
          name: `Referrer ${own.key.toUpperCase()}`,
        },
        expect.objectContaining({ id: own.refereeParticipantId }) as unknown,
      ]),
    );
    expect(found.participants).toHaveLength(2);
    // The external ID alone finds its participant.
    expect(
      (await search(own.refereeExternalId)).participants.map((row) => row.id),
    ).toEqual([own.refereeParticipantId]);
    expect(await search(" ")).toEqual({ participants: [], programs: [] });
  });

  it("counts the Program's own records, not the Project's", async () => {
    const principal = user(world.users.adminA);
    const own = ids.p1;
    const summary = (programId: string) =>
      accepted(
        db,
        getProgramSummary(principal, { projectId: own.projectId, programId }),
      );
    // The signup Reward and the Purchase Reward. The signup of the referee
    // enrolled it too.
    expect(await summary(own.programId)).toEqual({
      enrollments: 2,
      referrals: 1,
      earnedRewards: 2,
      customTotals: [],
    });
    const created = await accepted(
      db,
      createManagedProgram(principal, {
        projectId: own.projectId,
        name: "Empty Program",
        landingPageUrl: "https://p1.example.test/empty",
      }),
    );
    expect(await summary(created.id)).toEqual({
      enrollments: 0,
      referrals: 0,
      earnedRewards: 0,
      customTotals: [],
    });
  });

  it("totals all purchases of each named participant and of its referees", async () => {
    const principal = user(world.users.memberA);
    const own = ids.p1;
    const usd = { currency: "USD", currencyExponent: 2, amountMinor: 1000n };
    expect(
      await accepted(
        db,
        listPurchaseTotals(principal, {
          projectId: own.projectId,
          participantIds: [
            own.referrerParticipantId,
            own.refereeParticipantId,
            own.referrerParticipantId,
            ids.p2.referrerParticipantId,
          ],
        }),
      ),
    ).toEqual([
      {
        participantId: own.referrerParticipantId,
        purchaseCount: 0,
        paid: [],
        referralCount: 1,
        paidReferralCount: 1,
        referredPurchaseCount: 1,
        referredPaid: [usd],
      },
      {
        participantId: own.refereeParticipantId,
        purchaseCount: 1,
        paid: [usd],
        referralCount: 0,
        paidReferralCount: 0,
        referredPurchaseCount: 0,
        referredPaid: [],
      },
    ]);
  });

  it("pages the lists by offset", async () => {
    const principal = user(world.users.memberA);
    const own = ids.p1;
    for (const list of [listReferrers, listParticipants])
      expect(
        await accepted(
          db,
          list(principal, { projectId: own.projectId, offset: 2 }),
        ),
      ).toEqual([]);
    // The fact lists page by 100.
    const factLists: Service[] = [
      listPurchases,
      listRewardEvaluations,
      listRewardAdjustments,
    ];
    for (const list of factLists) {
      const at = (offset: number): Promise<unknown> =>
        accepted(db, list(principal, { projectId: own.projectId, offset }));
      expect(await at(0)).not.toHaveLength(0);
      expect(await at(100)).toEqual([]);
    }
    for (const offset of [-1, 0.5, "0"])
      expect(
        await outcome(
          listParticipants(principal, { projectId: own.projectId, offset }),
        ),
      ).toEqual({ ok: false, code: "invalid" });
  });
});

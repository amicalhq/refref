import {
  createTenantWorld,
  migratedDatabase,
} from "../../coredb/test/tenant-world.js";
import { seedTenantFacts } from "./tenant-facts.js";
import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import {
  createManagedProgram,
  diagnoseManagedEvent,
  inspectManagedProgram,
  listManagedProjects,
  updateManagedProgram,
} from "../src/management.js";
import type { Principal, ReferralError } from "../src/service.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let db: DBType;
let sequence = 0;
beforeAll(async () => {
  cluster = await startPostgres();
  db = drizzle(await migratedDatabase(cluster, "management"), { schema });
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});
function run<A>(op: Effect.Effect<A, ReferralError, Database>) {
  return Effect.runPromise(op.pipe(Effect.provideService(Database, db)));
}
async function rejects<A>(
  op: Effect.Effect<A, ReferralError, Database>,
  code: ReferralError["code"],
) {
  expect(
    await Effect.runPromise(
      op.pipe(
        Effect.match({ onFailure: (e) => e.code, onSuccess: () => "success" }),
        Effect.provideService(Database, db),
      ),
    ),
  ).toBe(code);
}
async function fixture() {
  const n = ++sequence;
  const workspaceId = `management-workspace-${n}`;
  const projectId = `management-project-${n}`;
  const userId = `management-user-${n}`;
  await db
    .insert(schema.workspace)
    .values({ id: workspaceId, name: workspaceId, slug: workspaceId });
  await db.insert(schema.user).values({
    id: userId,
    name: "Admin",
    email: `${userId}@example.test`,
    emailVerified: true,
  });
  await db
    .insert(schema.workspaceMember)
    .values({ workspaceId, userId, role: "admin" });
  await db.transaction(async (tx) => {
    await tx.insert(schema.project).values({
      id: projectId,
      workspaceId,
      environment: "live",
      slug: projectId,
      name: projectId,
      url: "https://example.test",
    });
    await tx.insert(schema.project).values({
      id: `${projectId}-sandbox`,
      liveProjectId: projectId,
      workspaceId,
      environment: "sandbox",
      slug: `${projectId}-sandbox`,
      name: projectId,
      url: "https://example.test",
    });
  });
  const key: Principal = {
    kind: "api_key",
    environment: "live",
    id: `key-${n}`,
    workspaceId,
  };
  const admin: Principal = { kind: "user", id: userId, workspaceId };
  const landingPageUrl = "https://project.example/signup?campaign=spring#start";
  return { key, admin, projectId, landingPageUrl };
}

describe("management operations", () => {
  it("diagnoses real stored attribution and earnings without participant data, and rejects foreign Events", async () => {
    if (!cluster) throw new Error("Missing disposable cluster");
    const world = await createTenantWorld(cluster.connect("management"));
    const facts = await seedTenantFacts(db, world);
    const principal: Principal = {
      kind: "api_key",
      id: "diagnostic-key",
      environment: "live",
      workspaceId: world.workspaceA,
    };
    const result = await run(
      diagnoseManagedEvent(principal, {
        projectId: facts.p1.projectId,
        eventId: facts.p1.signupEventId,
      }),
    );
    expect(result.event.processingState).toBe("complete");
    expect(result.attribution).toHaveLength(1);
    // The decision names the touch of its referral and the touches it compared.
    expect(result.attribution[0]).toMatchObject({
      outcome: "attributed",
      reason: "latest_eligible_touch",
      method: "last_touch",
      referralId: facts.p1.referralId,
      touch: { kind: "click" },
      touchCounts: { candidate: 1, eligible: 1, selfExcluded: 0 },
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toMatch(
      /normalizedFacts|participantId|externalId|@example/,
    );
    for (const identity of [
      facts.p1.refereeParticipantId,
      facts.p1.refereeExternalId,
      facts.p1.referrerParticipantId,
    ])
      expect(serialized).not.toContain(identity);
    await rejects(
      diagnoseManagedEvent(principal, {
        projectId: facts.p1.projectId,
        eventId: facts.p2.signupEventId,
      }),
      "not_found",
    );
  });
  it("creates Programs with their rules concurrently in one Project", async () => {
    const f = await fixture();
    // Each create locks the Project for its rules; the Program insert must
    // not first hold the key-share lock of its foreign key, or two creates
    // wait on each other (deadlock).
    const created = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        run(
          createManagedProgram(f.admin, {
            projectId: f.projectId,
            name: `Concurrent ${index}`,
            landingPageUrl: f.landingPageUrl,
            rules: [
              {
                eventType: "signup",
                beneficiaryRole: "referrer",
                purpose: "primary",
                name: "Signup",
                terms: {
                  benefitKind: "credit",
                  calculation: "fixed",
                  fixedAmountMinor: "500",
                  currency: "USD",
                  currencyExponent: 2,
                  changeNote: "Initial terms",
                },
              },
            ],
          }),
        ),
      ),
    );
    expect(created).toHaveLength(8);
    expect(
      await db.$count(
        schema.benefitRule,
        eq(schema.benefitRule.projectId, f.projectId),
      ),
    ).toBe(8);
  });
  it("isolates Workspaces, Projects, and Programs", async () => {
    const a = await fixture();
    const b = await fixture();
    await rejects(
      createManagedProgram(b.key, {
        projectId: a.projectId,
        name: "Foreign",
        landingPageUrl: "https://example.test",
      }),
      "not_found",
    );
    await rejects(
      updateManagedProgram(b.key, {
        projectId: a.projectId,
        programId: "unknown",
        name: "Foreign",
      }),
      "not_found",
    );
    await db.transaction(async (tx) => {
      await tx.insert(schema.project).values({
        id: "second-project",
        workspaceId: a.key.workspaceId,
        environment: "live",
        slug: "second-project",
        name: "Second",
        url: "https://example.test",
      });
      await tx.insert(schema.project).values({
        id: "second-sandbox",
        liveProjectId: "second-project",
        workspaceId: a.key.workspaceId,
        environment: "sandbox",
        slug: "second-sandbox",
        name: "Second",
        url: "https://example.test",
      });
    });
    expect(
      (await run(listManagedProjects(a.key, {}))).projects.map((p) => p.id),
    ).toEqual([a.projectId, "second-project"].sort());
    await db.insert(schema.program).values({
      id: "second-program",
      projectId: "second-project",
      name: "Second",
      status: "active",
    });
    await rejects(
      inspectManagedProgram(a.key, {
        projectId: a.projectId,
        programId: "second-program",
      }),
      "not_found",
    );
  });
  it("restricts discovery, reads, and writes to the key environment", async () => {
    const f = await fixture();
    const sandboxId = `${f.projectId}-sandbox`;
    const sandboxKey: Principal = {
      kind: "api_key",
      id: "sandbox-key",
      workspaceId: f.key.workspaceId,
      environment: "sandbox",
    };
    expect(
      (await run(listManagedProjects(f.key, {}))).projects.map((p) => p.id),
    ).toEqual([f.projectId]);
    expect(
      (await run(listManagedProjects(sandboxKey, {}))).projects,
    ).toMatchObject([{ id: sandboxId, environment: "sandbox" }]);
    expect((await run(listManagedProjects(f.admin, {}))).projects).toHaveLength(
      2,
    );
    for (const [principal, wrongProject] of [
      [f.key, sandboxId],
      [sandboxKey, f.projectId],
    ] as const) {
      await rejects(
        inspectManagedProgram(principal, {
          projectId: wrongProject,
          programId: "unknown",
        }),
        "environment_mismatch",
      );
      await rejects(
        diagnoseManagedEvent(principal, {
          projectId: wrongProject,
          eventId: "unknown",
        }),
        "environment_mismatch",
      );
      await rejects(
        createManagedProgram(principal, {
          projectId: wrongProject,
          name: "Wrong environment",
          landingPageUrl: f.landingPageUrl,
        }),
        "environment_mismatch",
      );
    }
    await run(
      createManagedProgram(sandboxKey, {
        projectId: sandboxId,
        name: "Sandbox program",
        landingPageUrl: f.landingPageUrl,
      }),
    );
    const programs = (projectId: string) =>
      db.$count(schema.program, eq(schema.program.projectId, projectId));
    expect(await programs(sandboxId)).toBe(1);
    expect(await programs(f.projectId)).toBe(0);
    const foreign = await fixture();
    await rejects(
      inspectManagedProgram(sandboxKey, {
        projectId: foreign.projectId,
        programId: "unknown",
      }),
      "not_found",
    );
  });
});

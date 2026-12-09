import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import { migratedDatabase } from "../../coredb/test/tenant-world.js";
import { catalogOperations, runCatalogOperation } from "../src/catalog.js";
import { inspectManagedProgram } from "../src/management.js";
import type { Principal, ReferralError } from "../src/service.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let db: DBType;
let sequence = 0;
beforeAll(async () => {
  cluster = await startPostgres();
  db = drizzle(await migratedDatabase(cluster, "catalog"), { schema });
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});

const deps = { webhookTransport: { allowPrivateTargets: false } };
function operationNamed(name: string) {
  const found = catalogOperations.find((operation) => operation.name === name);
  if (!found) throw new Error(`No catalog operation ${name}`);
  return found;
}
function call(name: string, principal: Principal, input: unknown) {
  return runCatalogOperation(operationNamed(name), principal, input, deps);
}
function run<A>(op: Effect.Effect<A, ReferralError, Database>) {
  return Effect.runPromise(op.pipe(Effect.provideService(Database, db)));
}
async function outcome<A>(op: Effect.Effect<A, ReferralError, Database>) {
  return Effect.runPromise(
    op.pipe(
      Effect.match({
        onFailure: (error) => error.code,
        onSuccess: () => "success" as const,
      }),
      Effect.provideService(Database, db),
    ),
  );
}

/** A Workspace with two Live Projects, an admin, and a member. */
async function fixture() {
  const n = ++sequence;
  const workspaceId = `catalog-workspace-${n}`;
  const projectA = `catalog-project-a-${n}`;
  const projectB = `catalog-project-b-${n}`;
  const adminId = `catalog-admin-${n}`;
  const memberId = `catalog-member-${n}`;
  await db
    .insert(schema.workspace)
    .values({ id: workspaceId, name: workspaceId, slug: workspaceId });
  for (const [id, role] of [
    [adminId, "admin"],
    [memberId, "member"],
  ] as const) {
    await db.insert(schema.user).values({
      id,
      name: role,
      email: `${id}@example.test`,
      emailVerified: true,
    });
    await db
      .insert(schema.workspaceMember)
      .values({ workspaceId, userId: id, role });
  }
  for (const id of [projectA, projectB])
    await db.transaction(async (tx) => {
      await tx.insert(schema.project).values({
        id,
        workspaceId,
        environment: "live",
        slug: id,
        name: id,
        url: "https://example.test",
      });
      await tx.insert(schema.project).values({
        id: `${id}-sandbox`,
        liveProjectId: id,
        workspaceId,
        environment: "sandbox",
        slug: `${id}-sandbox`,
        name: id,
        url: "https://example.test",
      });
    });
  const user = (id: string): Principal => ({ kind: "user", id, workspaceId });
  return {
    workspaceId,
    projectA,
    projectB,
    key: (projectIds?: string[]): Principal => ({
      kind: "api_key",
      id: `key-${n}`,
      environment: "live",
      workspaceId,
      ...(projectIds && { projectIds }),
    }),
    admin: user(adminId),
    member: user(memberId),
  };
}

const program = (projectId: string) => ({
  projectId,
  name: "Referral program",
  landingPageUrl: "https://example.test/signup",
});
const rule = {
  eventType: "signup",
  beneficiaryRole: "referrer",
  purpose: "primary",
  name: "Signup reward",
  terms: {
    benefitKind: "cash",
    calculation: "fixed",
    fixedAmountMinor: "2000",
    currency: "USD",
    currencyExponent: 2,
    changeNote: "Initial terms",
  },
};

describe("catalog operations", () => {
  it("limits keys to their Projects", async () => {
    const f = await fixture();
    await run(call("createProgram", f.key(), program(f.projectA)));
    for (const principal of [f.key([f.projectB])]) {
      expect(
        await outcome(
          call("listPrograms", principal, { projectId: f.projectA }),
        ),
      ).toBe("not_found");
      expect(
        await outcome(
          call("listParticipants", principal, { projectId: f.projectA }),
        ),
      ).toBe("not_found");
      expect(
        await outcome(
          call("listPrograms", principal, { projectId: f.projectB }),
        ),
      ).toBe("success");
    }
    // A `/v1` query string sends the limit as text.
    const listed = await run(
      call("listProjects", f.key([f.projectB]), { limit: "5" }),
    );
    expect(listed).toMatchObject({ projects: [{ id: f.projectB }] });
    // Another Workspace's Project is not found too.
    const other = await fixture();
    expect(
      await outcome(
        call("listPrograms", other.key(), { projectId: f.projectA }),
      ),
    ).toBe("not_found");
  });

  it("checks the live role of a user", async () => {
    const f = await fixture();
    expect(
      await outcome(call("listPrograms", f.member, { projectId: f.projectA })),
    ).toBe("success");
    const write = {
      projectId: f.projectA,
      qualifyingEventTypes: ["signup"],
    };
    expect(
      await outcome(call("setQualifyingEventTypes", f.member, write)),
    ).toBe("not_found");
    expect(await outcome(call("setQualifyingEventTypes", f.admin, write))).toBe(
      "success",
    );
    // A removed member loses reads at the next call.
    await db
      .delete(schema.workspaceMember)
      .where(eq(schema.workspaceMember.userId, f.member.id));
    expect(
      await outcome(call("listPrograms", f.member, { projectId: f.projectA })),
    ).toBe("not_found");
  });

  it("creates a whole Program in one call and patches only the given settings", async () => {
    const f = await fixture();
    const created = await run(
      call("createProgram", f.key(), {
        ...program(f.projectA),
        enrollAtSignup: true,
        widgetConfig: { title: "Invite friends" },
        rules: [rule],
      }),
    );
    const { id, rules } = created as { id: string; rules: unknown[] };
    expect(rules).toHaveLength(1);
    await run(
      call("updateProgram", f.key(), {
        projectId: f.projectA,
        programId: id,
        config: { widgetConfig: { title: "Refer and earn" } },
      }),
    );
    const state = await run(
      inspectManagedProgram(f.key(), { projectId: f.projectA, programId: id }),
    );
    expect(state.program.config).toMatchObject({
      enrollAtSignup: true,
      brandConfig: {},
      widgetConfig: { title: "Refer and earn" },
    });
    expect(state.rules).toHaveLength(1);
    // An invalid rule refuses the whole creation.
    expect(
      await outcome(
        call("createProgram", f.key(), {
          ...program(f.projectA),
          rules: [{ ...rule, beneficiaryRole: "subject" }],
        }),
      ),
    ).toBe("invalid");
    expect(
      await outcome(
        call("createProgram", f.key(), {
          ...program(f.projectA),
          rules: [rule, { ...rule, name: "Second" }],
        }),
      ),
    ).toBe("invalid");
  });
});

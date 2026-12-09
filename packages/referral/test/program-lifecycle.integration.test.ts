import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import { migratedDatabase } from "../../coredb/test/tenant-world.js";
import { updateDeliverySettings } from "../src/delivery-settings.js";
import {
  createManagedProgram,
  updateManagedProgram,
} from "../src/management.js";
import {
  endProgram,
  getProgramReadiness,
  pauseProgram,
  publishProgram,
  resumeProgram,
} from "../src/program-lifecycle.js";
import { enrollParticipant } from "../src/programs.js";
import type { Principal, ReferralError } from "../src/service.js";
import { createBenefitRule, publishRewardTerms } from "../src/terms.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let db: DBType;
let sequence = 0;
beforeAll(async () => {
  cluster = await startPostgres();
  db = drizzle(await migratedDatabase(cluster, "program_lifecycle"), {
    schema,
  });
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});

function run<A>(op: Effect.Effect<A, ReferralError, Database>) {
  return Effect.runPromise(
    op.pipe(
      Effect.match({
        onFailure: (error) => ({ ok: false as const, error }),
        onSuccess: (value) => ({ ok: true as const, value }),
      }),
      Effect.provideService(Database, db),
    ),
  );
}
async function accepted<A>(op: Effect.Effect<A, ReferralError, Database>) {
  const result = await run(op);
  if (!result.ok) throw result.error;
  return result.value;
}
async function refused<A>(op: Effect.Effect<A, ReferralError, Database>) {
  const result = await run(op);
  if (result.ok) throw new Error("The operation was accepted.");
  return result.error;
}

/** A Workspace with an admin, a member, and two Projects. */
async function fixture() {
  const n = ++sequence;
  const workspaceId = `lifecycle-workspace-${n}`;
  await db
    .insert(schema.workspace)
    .values({ id: workspaceId, name: workspaceId, slug: workspaceId });
  const users = {} as Record<"admin" | "member", Principal>;
  for (const role of ["admin", "member"] as const) {
    const userId = `lifecycle-${role}-${n}`;
    await db.insert(schema.user).values({
      id: userId,
      name: role,
      email: `${userId}@example.test`,
      emailVerified: true,
    });
    await db
      .insert(schema.workspaceMember)
      .values({ workspaceId, userId, role });
    users[role] = { kind: "user", id: userId, workspaceId };
  }
  const projects: string[] = [];
  for (const suffix of ["a", "b"]) {
    const projectId = `lifecycle-project-${n}-${suffix}`;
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
    projects.push(projectId);
  }
  const [projectId = "", otherProjectId = ""] = projects;
  return { workspaceId, ...users, projectId, otherProjectId };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

const creditTerms = {
  benefitKind: "credit",
  calculation: "fixed",
  fixedAmountMinor: "1000",
  currency: "USD",
  currencyExponent: 2,
  changeNote: "Initial terms",
};

async function draft(f: Fixture) {
  return accepted(
    createManagedProgram(f.admin, {
      projectId: f.projectId,
      name: "referral program",
      kind: "referral",
      landingPageUrl: "https://example.test/join",
    }),
  );
}
const rule = (
  f: Fixture,
  programId: string,
  beneficiaryRole: "referrer" | "referee",
) =>
  createBenefitRule(f.admin, {
    projectId: f.projectId,
    programId,
    eventType: "signup",
    beneficiaryRole,
    purpose: "primary",
    name: `${beneficiaryRole} reward`,
    terms: creditTerms,
  });
const scope = (f: Fixture, programId: string) => ({
  projectId: f.projectId,
  programId,
});
const readiness = (f: Fixture, programId: string) =>
  accepted(getProgramReadiness(f.member, scope(f, programId)));

describe("Program lifecycle", () => {
  it("creates a draft that goes live only when ready, then pauses, resumes, and ends for good", async () => {
    const f = await fixture();
    const program = await draft(f);
    expect(program).toMatchObject({
      status: "draft",
      startDate: null,
      endDate: null,
    });
    expect(await readiness(f, program.id)).toMatchObject({
      status: "draft",
      ready: false,
      problems: [{ code: "no_enabled_rule" }],
    });
    const notReady = await refused(
      publishProgram(f.admin, scope(f, program.id)),
    );
    expect(notReady).toMatchObject({
      code: "conflict",
      details: [{ path: "no_enabled_rule" }],
    });
    // A referee reward alone gives referrers nothing to share.
    await accepted(rule(f, program.id, "referee"));
    expect(await readiness(f, program.id)).toMatchObject({
      ready: false,
      problems: [{ code: "no_referrer_rule" }],
    });
    await accepted(rule(f, program.id, "referrer"));
    expect(await readiness(f, program.id)).toMatchObject({
      ready: true,
      problems: [],
    });

    const live = await accepted(publishProgram(f.admin, scope(f, program.id)));
    expect(live.status).toBe("active");
    expect(live.startDate).toBeInstanceOf(Date);
    expect(
      await refused(publishProgram(f.admin, scope(f, program.id))),
    ).toMatchObject({ code: "conflict" });
    expect(
      await refused(resumeProgram(f.admin, scope(f, program.id))),
    ).toMatchObject({ code: "conflict" });

    const paused = await accepted(pauseProgram(f.admin, scope(f, program.id)));
    expect(paused).toMatchObject({
      status: "paused",
      startDate: live.startDate,
    });
    const resumed = await accepted(
      resumeProgram(f.admin, scope(f, program.id)),
    );
    expect(resumed).toMatchObject({ status: "active", endDate: null });

    const ended = await accepted(endProgram(f.admin, scope(f, program.id)));
    expect(ended.status).toBe("ended");
    expect(ended.endDate).toBeInstanceOf(Date);
    // Ended is final and read-only.
    for (const action of [
      publishProgram,
      pauseProgram,
      resumeProgram,
      endProgram,
    ])
      expect(
        await refused(action(f.admin, scope(f, program.id))),
      ).toMatchObject({ code: "conflict" });
    expect(
      await refused(
        updateManagedProgram(f.admin, {
          ...scope(f, program.id),
          name: "Renamed",
        }),
      ),
    ).toMatchObject({ code: "conflict" });
    expect(await refused(rule(f, program.id, "referrer"))).toMatchObject({
      code: "conflict",
    });
    expect(
      await refused(
        updateDeliverySettings(f.admin, {
          ...scope(f, program.id),
          cashMethod: "manual",
        }),
      ),
    ).toMatchObject({ code: "conflict" });
    const [ruleRow] = await db
      .select({ id: schema.benefitRule.id })
      .from(schema.benefitRule)
      .where(eq(schema.benefitRule.programId, program.id));
    expect(
      await refused(
        publishRewardTerms(f.admin, {
          projectId: f.projectId,
          ruleId: ruleRow?.id ?? "",
          terms: creditTerms,
        }),
      ),
    ).toMatchObject({ code: "conflict" });
  });

  it("can end a paused Program", async () => {
    const f = await fixture();
    const program = await draft(f);
    await accepted(rule(f, program.id, "referrer"));
    await accepted(publishProgram(f.admin, scope(f, program.id)));
    await accepted(pauseProgram(f.admin, scope(f, program.id)));
    expect(
      await accepted(endProgram(f.admin, scope(f, program.id))),
    ).toMatchObject({ status: "ended" });
  });

  it("takes new enrollments only while the Program is live", async () => {
    const f = await fixture();
    const program = await draft(f);
    await accepted(rule(f, program.id, "referrer"));
    const enroll = (externalId: string) =>
      enrollParticipant(f.admin, {
        projectId: f.projectId,
        programId: program.id,
        participant: { kind: "individual", externalId },
      });
    expect(await refused(enroll("early"))).toMatchObject({
      code: "conflict",
    });
    await accepted(publishProgram(f.admin, scope(f, program.id)));
    const enrolled = await accepted(enroll("customer"));
    await accepted(pauseProgram(f.admin, scope(f, program.id)));
    expect(await refused(enroll("late"))).toMatchObject({ code: "conflict" });
    // A retry of an open enrollment returns it.
    expect(await accepted(enroll("customer"))).toEqual(enrolled);
  });

  it("refuses a member, and another Project or Workspace", async () => {
    const f = await fixture();
    const g = await fixture();
    const program = await draft(f);
    await accepted(rule(f, program.id, "referrer"));
    for (const principal of [f.member, g.admin])
      expect(
        await refused(publishProgram(principal, scope(f, program.id))),
      ).toMatchObject({ code: "not_found" });
    // The Program of one Project, named with a sibling Project.
    expect(
      await refused(
        publishProgram(f.admin, {
          projectId: f.otherProjectId,
          programId: program.id,
        }),
      ),
    ).toMatchObject({ code: "not_found" });
    expect(
      await refused(getProgramReadiness(g.admin, scope(f, program.id))),
    ).toMatchObject({ code: "not_found" });
    const [row] = await db
      .select({ status: schema.program.status })
      .from(schema.program)
      .where(eq(schema.program.id, program.id));
    expect(row?.status).toBe("draft");
  });
});

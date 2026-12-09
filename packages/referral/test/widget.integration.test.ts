import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { defaultWidgetConfig } from "@refref/types";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import {
  createLoyaltyProgram,
  createWorkspaceProject,
  migratedDatabase,
  tableChecksums,
} from "../../coredb/test/tenant-world.js";
import {
  createReferralCode,
  endEnrollment,
  enrollParticipant,
} from "../src/programs.js";
import type { Principal, ReferralError } from "../src/service.js";
import { initializeWidget } from "../src/widget.js";
import { noUnwrittenColumns, unwrittenColumns } from "./helpers.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let sql: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
let sequence = 0;

beforeAll(async () => {
  cluster = await startPostgres();
  sql = await migratedDatabase(cluster, "widget");
  db = drizzle(sql, { schema });
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});

function run<A>(operation: Effect.Effect<A, ReferralError, Database>) {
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
async function accepted<A>(
  operation: Effect.Effect<A, ReferralError, Database>,
) {
  const result = await run(operation);
  if (!result.ok) throw new Error(`Rejected with ${result.code}`);
  return result.value;
}
async function fixture() {
  const key = `widget-${++sequence}`;
  const { workspaceId, projectId, programId } = await createWorkspaceProject(
    sql,
    key,
  );
  // The principal that the Widget init route builds from a valid Widget JWT.
  const widget: Principal = { workspaceId, kind: "system", id: "widget" };
  const admin: Principal = { workspaceId, kind: "user", id: `admin-${key}` };
  const participant = { kind: "individual" as const, externalId: "user-42" };
  return { key, widget, admin, projectId, programId, participant };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
/** Init as the route calls it: the token names the Program. */
const init = (f: Fixture, input: object = {}) =>
  initializeWidget(f.widget, {
    projectId: f.projectId,
    programId: f.programId,
    participant: f.participant,
    ...input,
  });
const participants = (projectId: string) =>
  db
    .select()
    .from(schema.participant)
    .where(eq(schema.participant.projectId, projectId));
const enrollments = (projectId: string) =>
  db
    .select()
    .from(schema.programEnrollment)
    .where(eq(schema.programEnrollment.projectId, projectId));
const programStatus = (programId: string, status: "active" | "paused") =>
  db
    .update(schema.program)
    .set({ status })
    .where(eq(schema.program.id, programId));

describe("Widget init", () => {
  it("creates the participant, its enrollment, and its code once, from concurrent inits", async () => {
    const f = await fixture();
    const results = await Promise.all(
      [init(f), init(f), init(f)].map(accepted),
    );
    const rows = await participants(f.projectId);
    expect(rows).toEqual([
      expect.objectContaining({
        kind: "individual",
        externalId: "user-42",
        email: null,
        provenance: {
          principal: "system:widget",
          operation: "initializeWidget",
        },
      }),
    ]);
    expect(await unwrittenColumns(db, f.projectId)).toEqual([
      noUnwrittenColumns,
    ]);
    const [enrolled, codes] = await Promise.all([
      enrollments(f.projectId),
      db
        .select()
        .from(schema.referralCode)
        .where(eq(schema.referralCode.projectId, f.projectId)),
    ]);
    expect(enrolled).toEqual([
      expect.objectContaining({
        participantId: rows[0]?.id,
        programId: f.programId,
        endsAt: null,
      }),
    ]);
    expect(codes).toEqual([
      expect.objectContaining({
        participantId: rows[0]?.id,
        programId: f.programId,
      }),
    ]);
    for (const result of results)
      expect(result).toMatchObject({
        status: "enrolled",
        participantId: rows[0]?.id,
        enrollmentId: enrolled[0]?.id,
        refCode: { id: codes[0]?.id, code: codes[0]?.code },
      });
    // The same external ID with another kind is another participant.
    const group = await accepted(
      init(f, { participant: { kind: "group", externalId: "user-42" } }),
    );
    expect(group.participantId).not.toBe(rows[0]?.id);
  });

  it("writes the participant, its enrollment and code, and its event, and no fact", async () => {
    const f = await fixture();
    const before = await tableChecksums(sql);
    await accepted(init(f));
    const after = await tableChecksums(sql);
    const changed = Object.keys(after).filter(
      (table) => after[table] !== before[table],
    );
    // participant.created is the only webhook event.
    expect(changed.toSorted()).toEqual([
      "participant",
      "program_enrollment",
      "referral_code",
      "webhook_event",
    ]);
  });

  it("enrolls a participant once: an ended enrollment stays ended", async () => {
    const f = await fixture();
    const first = await accepted(init(f));
    if (first.status !== "enrolled") throw new Error("Not enrolled");
    const [project] = await db
      .select({ name: schema.project.name })
      .from(schema.project)
      .where(eq(schema.project.id, f.projectId));
    expect(first).toEqual({
      status: "enrolled",
      participantId: first.participantId,
      enrollmentId: first.enrollmentId,
      programId: f.programId,
      refCode: {
        id: expect.any(String) as unknown,
        code: expect.any(String) as unknown,
      },
      sharesLink: true,
      widgetConfig: defaultWidgetConfig,
      brand: {
        name: project?.name,
        logoUrl: null,
        logoDarkUrl: null,
        iconUrl: null,
        color: null,
      },
      showBranding: true,
      // A Program without rules offers nothing yet; no Reward yet.
      offer: { referrer: [], referee: [] },
      latestRewardAt: null,
    });
    // The backend's enrollment and code calls give the same records.
    expect(
      await accepted(
        enrollParticipant(f.admin, {
          projectId: f.projectId,
          participant: f.participant,
          programId: f.programId,
        }),
      ),
    ).toMatchObject({ enrollmentId: first.enrollmentId });
    expect(
      await accepted(
        createReferralCode(f.admin, {
          programId: f.programId,
          projectId: f.projectId,
          participant: f.participant,
        }),
      ),
    ).toMatchObject({ refCodeId: first.refCode?.id });
    expect(await accepted(init(f, { programId: f.programId }))).toEqual(first);
    // An unknown Program is not found.
    expect(await run(init(f, { programId: `${f.programId}-other` }))).toEqual({
      ok: false,
      code: "not_found",
    });
    await accepted(
      endEnrollment(f.admin, {
        projectId: f.projectId,
        enrollmentId: first.enrollmentId,
      }),
    );
    // Its Rewards tab stays: the history of the ended enrollment. A later
    // init does not enroll the participant again.
    expect(await accepted(init(f))).toMatchObject({
      status: "not_enrolled",
      participantId: first.participantId,
      history: { programId: f.programId, latestRewardAt: null },
    });
    expect(await enrollments(f.projectId)).toHaveLength(1);
  });

  it("gives an enrollment of the backend its code", async () => {
    const f = await fixture();
    const enrollment = await accepted(
      enrollParticipant(f.admin, {
        projectId: f.projectId,
        participant: f.participant,
        programId: f.programId,
      }),
    );
    const [code] = await db
      .select()
      .from(schema.referralCode)
      .where(eq(schema.referralCode.participantId, enrollment.participantId));
    expect(code).toMatchObject({ programId: f.programId });
    expect(await accepted(init(f))).toMatchObject({
      status: "enrolled",
      enrollmentId: enrollment.enrollmentId,
      refCode: { id: code?.id, code: code?.code },
    });
  });

  it("enrolls only in the active Program of the token", async () => {
    const f = await fixture();
    const second = `${f.programId}-second`;
    await db.insert(schema.program).values({
      id: second,
      projectId: f.projectId,
      name: "Second",
      status: "active",
    });
    expect(await accepted(init(f))).toMatchObject({
      status: "enrolled",
      programId: f.programId,
    });
    // The tenant replaces the Program: the open enrollment in the inactive
    // one keeps its Rewards tab, and a token of the new one enrolls the
    // participant there.
    await programStatus(f.programId, "paused");
    expect(await accepted(init(f))).toMatchObject({
      status: "not_enrolled",
      history: { programId: f.programId },
    });
    expect(await accepted(init(f, { programId: second }))).toMatchObject({
      status: "enrolled",
      programId: second,
    });
    // An inactive Program enrolls no one.
    const other = { ...f, participant: { ...f.participant, externalId: "b" } };
    expect(await accepted(init(other))).toMatchObject({
      status: "not_enrolled",
      history: null,
    });
    expect(
      (await enrollments(f.projectId)).map((row) => row.programId).toSorted(),
    ).toEqual([f.programId, second].toSorted());
  });

  it("sets the contact email from the token, and keeps it without the claim", async () => {
    const f = await fixture();
    const email = async () => (await participants(f.projectId))[0]?.email;
    await accepted(init(f, { email: "ana@example.test" }));
    expect(await email()).toBe("ana@example.test");
    await accepted(init(f));
    expect(await email()).toBe("ana@example.test");
    await accepted(init(f, { email: "ana@new.example.test" }));
    expect(await email()).toBe("ana@new.example.test");
    expect(await run(init(f, { email: "not-an-email" }))).toEqual({
      ok: false,
      code: "invalid",
    });
  });

  it("refuses a loyalty Program, and writes nothing", async () => {
    const f = await fixture();
    const { participantId } = await accepted(init(f));
    const loyalty = await createLoyaltyProgram(db, f.projectId, [
      participantId,
    ]);
    const before = await tableChecksums(sql);
    for (const participant of [
      f.participant,
      { kind: "individual", externalId: "new-user" },
    ])
      expect(await run(init(f, { programId: loyalty, participant }))).toEqual({
        ok: false,
        code: "invalid",
      });
    expect(await tableChecksums(sql)).toEqual(before);
  });

  it("shares the code, not a link, for a Program without a landing page", async () => {
    const f = await fixture();
    await accepted(
      enrollParticipant(f.admin, {
        projectId: f.projectId,
        participant: f.participant,
        programId: f.programId,
      }),
    );
    const [program] = await db
      .select()
      .from(schema.program)
      .where(eq(schema.program.id, f.programId));
    const config = program?.config;
    if (!config?.brandConfig) throw new Error("The fixture has no brand");
    await db
      .update(schema.program)
      .set({
        config: {
          ...config,
          brandConfig: {},
        },
      })
      .where(eq(schema.program.id, f.programId));
    expect(await accepted(init(f))).toMatchObject({
      status: "enrolled",
      sharesLink: false,
    });
  });

  it("is not enrolled in an inactive Program", async () => {
    const f = await fixture();
    await accepted(
      enrollParticipant(f.admin, {
        projectId: f.projectId,
        participant: f.participant,
        programId: f.programId,
      }),
    );
    await programStatus(f.programId, "paused");
    expect(await accepted(init(f))).toMatchObject({ status: "not_enrolled" });
  });

  it("refuses another Workspace's Project, a RefRef ID, and an invalid kind, and writes nothing", async () => {
    const f = await fixture();
    const other = await fixture();
    const before = await tableChecksums(sql);
    expect(await run(init({ ...f, widget: other.widget }))).toEqual({
      ok: false,
      code: "not_found",
    });
    for (const input of [
      { participantId: "participant-id" },
      { participant: { kind: "account", externalId: "user-42" } },
      { participant: { kind: "individual", externalId: " " } },
    ])
      expect(await run(init(f, input))).toEqual({ ok: false, code: "invalid" });
    expect(await tableChecksums(sql)).toEqual(before);
  });

  it("shows the code of the token's Program when the participant is in several referral Programs", async () => {
    const f = await fixture();
    const second = `${f.programId}-second`;
    await db.insert(schema.program).values({
      id: second,
      projectId: f.projectId,
      name: "Second",
      status: "active",
    });
    const codes = [];
    for (const programId of [f.programId, second]) {
      await accepted(
        enrollParticipant(f.admin, {
          projectId: f.projectId,
          participant: f.participant,
          programId,
        }),
      );
      codes.push(
        await accepted(
          createReferralCode(f.admin, {
            projectId: f.projectId,
            participant: f.participant,
            programId,
          }),
        ),
      );
    }
    for (const [index, programId] of [f.programId, second].entries())
      expect(await accepted(init(f, { programId }))).toMatchObject({
        status: "enrolled",
        programId,
        refCode: { id: codes[index]?.refCodeId, code: codes[index]?.code },
      });
  });

  it("shows the badge unless the Program turned it off", async () => {
    const f = await fixture();
    await accepted(
      enrollParticipant(f.admin, {
        projectId: f.projectId,
        participant: f.participant,
        programId: f.programId,
      }),
    );
    const showBadge = (value: boolean) =>
      db
        .update(schema.program)
        .set({
          config: {
            schemaVersion: 1,
            widgetConfig: { ...defaultWidgetConfig, showBadge: value },
          },
        })
        .where(eq(schema.program.id, f.programId));
    const branding = async () => {
      const result = await accepted(init(f));
      return result.status === "enrolled" ? result.showBranding : undefined;
    };
    await showBadge(false);
    expect(await branding()).toBe(false);
    await showBadge(true);
    expect(await branding()).toBe(true);
  });

  it("sends the Project's brand with the config", async () => {
    const f = await fixture();
    await accepted(
      enrollParticipant(f.admin, {
        projectId: f.projectId,
        participant: f.participant,
        programId: f.programId,
      }),
    );
    await db
      .update(schema.project)
      .set({
        logo: "https://acme.example.test/logo.svg",
        brandColor: "#0e7490",
      })
      .where(eq(schema.project.id, f.projectId));
    expect(await accepted(init(f))).toMatchObject({
      status: "enrolled",
      brand: {
        logoUrl: "https://acme.example.test/logo.svg",
        logoDarkUrl: null,
        iconUrl: null,
        color: "#0e7490",
      },
    });
  });
});

import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { sql as drizzleSql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import {
  createLoyaltyProgram,
  createWorkspaceProject,
  migratedDatabase,
} from "../../coredb/test/tenant-world.js";
import {
  createProject,
  createReferralCode,
  createReferralCodeForParticipant,
  createReferralLink,
  createReferralLinkForCode,
  endEnrollment,
  enrollParticipant,
  newRefCode,
  participantRefCode,
  publishAttributionPolicy,
  rotateProjectSecret,
} from "../src/programs.js";
import { signHandoff, verifyHandoff } from "../src/tokens.js";
import {
  principalRef,
  type Principal,
  type ReferralError,
} from "../src/service.js";
import { noUnwrittenColumns, unwrittenColumns } from "./helpers.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let sql: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
let sequence = 0;

beforeAll(async () => {
  cluster = await startPostgres();
  sql = await migratedDatabase(cluster, "programs");
  db = drizzle(sql, { schema });
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});

function run<A>(operation: Effect.Effect<A, ReferralError, Database>) {
  return Effect.runPromise(
    operation.pipe(
      Effect.match({
        onFailure: (error) => ({ ok: false as const, error }),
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
  if (!result.ok) throw result.error;
  return result.value;
}
async function fixture() {
  const key = `programs-${++sequence}`;
  const { workspaceId, projectId, sandboxProjectId, programId } =
    await createWorkspaceProject(sql, key);
  const secondProgramId = `${key}-second-program`;
  const principal: Principal = {
    workspaceId,
    kind: "user",
    id: `admin-${key}`,
  };
  await sql`INSERT INTO program (id, project_id, name, status) VALUES
    (${secondProgramId}, ${projectId}, 'Second', 'active')`;
  return {
    principal,
    projectId,
    sandboxProjectId,
    programId,
    secondProgramId,
    // The first enrollment creates this participant.
    participant: { kind: "individual" as const, externalId: `${key}-user` },
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const participants = (projectId: string) =>
  sql<
    { id: string; kind: string; external_id: string; provenance: unknown }[]
  >`SELECT id, kind, external_id, provenance FROM participant WHERE project_id = ${projectId} ORDER BY id`;
const enroll = (f: Fixture, programId = f.programId) =>
  enrollParticipant(f.principal, {
    projectId: f.projectId,
    participant: f.participant,
    programId,
  });

describe("enrollment administration", () => {
  it("creates the named participant once, with the provenance of the enrollment", async () => {
    const f = await fixture();
    const enrollment = await accepted(enroll(f));
    const created = await participants(f.projectId);
    expect(created).toEqual([
      {
        id: enrollment.participantId,
        kind: "individual",
        external_id: f.participant.externalId,
        provenance: {
          principal: principalRef(f.principal),
          operation: "enrollParticipant",
        },
      },
    ]);
    // A retry, the code, and the link resolve the same participant.
    expect(await accepted(enroll(f))).toEqual(enrollment);
    const code = await accepted(
      createReferralCode(f.principal, {
        programId: f.programId,
        projectId: f.projectId,
        participant: f.participant,
      }),
    );
    expect(code.participantId).toBe(enrollment.participantId);
    expect(
      await accepted(
        createReferralLink(f.principal, {
          programId: f.programId,
          projectId: f.projectId,
          participant: f.participant,
          slug: "first-link",
        }),
      ),
    ).toMatchObject({ refCodeId: code.refCodeId });
    expect(await participants(f.projectId)).toEqual(created);
    expect(await unwrittenColumns(db, f.projectId)).toEqual([
      noUnwrittenColumns,
    ]);
  });

  it("names a participant by kind and external ID inside its own Project", async () => {
    const f = await fixture();
    const other = await fixture();
    const individual = await accepted(enroll(f));
    // The same external ID with another kind is another participant.
    const group = await accepted(
      enrollParticipant(f.principal, {
        projectId: f.projectId,
        participant: { kind: "group", externalId: f.participant.externalId },
        programId: f.programId,
      }),
    );
    expect(group.participantId).not.toBe(individual.participantId);
    // Another Project's participant with the same reference is not reached.
    const foreign = await accepted(
      enrollParticipant(other.principal, {
        projectId: other.projectId,
        participant: f.participant,
        programId: other.programId,
      }),
    );
    expect(foreign.participantId).not.toBe(individual.participantId);
    expect(await participants(f.projectId)).toHaveLength(2);
    expect(await participants(other.projectId)).toHaveLength(1);
  });

  it("creates nothing when the enrollment fails", async () => {
    const f = await fixture();
    const other = await fixture();
    expect(
      await run(
        enrollParticipant(f.principal, {
          projectId: f.projectId,
          participant: f.participant,
          programId: other.programId,
        }),
      ),
    ).toMatchObject({ ok: false, error: { code: "not_found" } });
    // A participant without a code gets no link.
    expect(
      await run(
        createReferralLink(f.principal, {
          programId: f.programId,
          projectId: f.projectId,
          participant: f.participant,
          slug: "no-code",
        }),
      ),
    ).toMatchObject({
      ok: false,
      error: { code: "not_found", message: "Referral code not found." },
    });
    expect(await participants(f.projectId)).toEqual([]);
  });

  it("serializes concurrent enrollments of a new participant, retries each, and retains ended history", async () => {
    const f = await fixture();
    const results = await Promise.all(
      [f.programId, f.secondProgramId].map((programId) =>
        accepted(enroll(f, programId)),
      ),
    );
    // Both Programs enroll the one participant.
    expect(await participants(f.projectId)).toHaveLength(1);
    expect(new Set(results.map((r) => r.participantId)).size).toBe(1);
    for (const result of results)
      expect(await accepted(enroll(f, result.programId))).toEqual(result);
    const [first] = results;
    if (!first) throw new Error("No enrollment");
    const request = {
      projectId: f.projectId,
      enrollmentId: first.enrollmentId,
    };
    const ended = await accepted(endEnrollment(f.principal, request));
    expect(Date.parse(ended.endsAt!)).toBeGreaterThan(
      Date.parse(ended.startsAt),
    );
    expect(await accepted(endEnrollment(f.principal, request))).toEqual(ended);
    const next = await accepted(enroll(f, first.programId));
    expect(Date.parse(next.startsAt)).toBeGreaterThanOrEqual(
      Date.parse(ended.endsAt!),
    );
    expect(next.enrollmentId).not.toBe(ended.enrollmentId);
    expect(
      await sql`SELECT id FROM program_enrollment WHERE project_id = ${f.projectId}`,
    ).toHaveLength(3);
  });

  it("holds open enrollments in several Programs at once", async () => {
    const f = await fixture();
    const loyalty = await createLoyaltyProgram(db, f.projectId, []);
    const referral = await accepted(enroll(f));
    const second = await accepted(enroll(f, f.secondProgramId));
    const points = await accepted(enroll(f, loyalty));
    const all = [referral, second, points];
    expect(new Set(all.map((e) => e.participantId)).size).toBe(1);
    expect(new Set(all.map((e) => e.enrollmentId)).size).toBe(3);
    // A retry in each Program returns its open enrollment.
    expect(await accepted(enroll(f))).toEqual(referral);
    expect(await accepted(enroll(f, f.secondProgramId))).toEqual(second);
    expect(await accepted(enroll(f, loyalty))).toEqual(points);
    // Each referral Program has its own code.
    const codes = await Promise.all(
      [f.programId, f.secondProgramId].map((programId) =>
        accepted(
          createReferralCode(f.principal, {
            projectId: f.projectId,
            participant: f.participant,
            programId,
          }),
        ),
      ),
    );
    expect(codes.map((c) => c.programId)).toEqual([
      f.programId,
      f.secondProgramId,
    ]);
    expect(codes[0]?.code).not.toBe(codes[1]?.code);
    // A loyalty Program issues no code.
    expect(
      await run(
        createReferralCode(f.principal, {
          projectId: f.projectId,
          participant: f.participant,
          programId: loyalty,
        }),
      ),
    ).toMatchObject({ ok: false, error: { code: "invalid" } });
    expect(
      (
        await sql<
          { program_id: string }[]
        >`SELECT program_id FROM program_enrollment WHERE project_id = ${f.projectId} AND ends_at IS NULL`
      )
        .map((row) => row.program_id)
        .sort(),
    ).toEqual([f.programId, f.secondProgramId, loyalty].sort());
  });

  it("rejects caller timestamps, a participant ID, and cross-Project records", async () => {
    const f = await fixture();
    const other = await fixture();
    const body = {
      projectId: f.projectId,
      participant: f.participant,
      programId: f.programId,
    };
    const { participantId } = await accepted(enroll(f));
    for (const override of [
      { startsAt: "2020-01-01T00:00:00Z" },
      { participantId },
      { participant: { ...f.participant, kind: "account" } },
    ])
      expect(
        await run(enrollParticipant(f.principal, { ...body, ...override })),
      ).toMatchObject({ ok: false, error: { code: "invalid" } });
    expect(await run(enrollParticipant(other.principal, body))).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    // The Console code and link operations take RefRef IDs of the Project.
    const code = await accepted(
      createReferralCodeForParticipant(f.principal, {
        programId: f.programId,
        projectId: f.projectId,
        participantId,
      }),
    );
    expect(
      await run(
        createReferralCodeForParticipant(other.principal, {
          programId: f.programId,
          projectId: other.projectId,
          participantId,
        }),
      ),
    ).toMatchObject({
      ok: false,
      error: { code: "not_found", message: "Participant not found." },
    });
    expect(
      await run(
        createReferralLinkForCode(other.principal, {
          projectId: other.projectId,
          refCodeId: code.refCodeId,
          slug: "foreign",
        }),
      ),
    ).toMatchObject({ ok: false, error: { code: "not_found" } });
  });

  it.each([
    { enrolled: false, label: "without an enrollment" },
    { enrolled: true, label: "with an open enrollment" },
  ])("returns one code for concurrent calls $label", async ({ enrolled }) => {
    const f = await fixture();
    if (enrolled) await accepted(enroll(f));
    const request = {
      projectId: f.projectId,
      participant: f.participant,
      programId: f.programId,
    };
    const codes = await Promise.all([
      accepted(createReferralCode(f.principal, request)),
      accepted(createReferralCode(f.principal, request)),
    ]);
    expect(codes[1]).toEqual(codes[0]);
    expect(codes[0].code).toMatch(/^[a-z0-9]{10}$/);
    const [participant] = await participants(f.projectId);
    expect(codes[0]).toMatchObject({ participantId: participant?.id });
    // The first call that names the participant creates it.
    expect(participant?.provenance).toEqual({
      principal: principalRef(f.principal),
      operation: enrolled ? "enrollParticipant" : "createReferralCode",
    });
    expect(await unwrittenColumns(db, f.projectId)).toEqual([
      noUnwrittenColumns,
    ]);
    expect(
      await accepted(
        createReferralCodeForParticipant(f.principal, {
          programId: f.programId,
          projectId: f.projectId,
          participantId: codes[0].participantId,
        }),
      ),
    ).toEqual(codes[0]);
    expect(
      await sql`SELECT id FROM referral_code WHERE project_id = ${f.projectId}`,
    ).toHaveLength(1);
  });

  it("enrolls a group participant and gives it a code", async () => {
    const f = await fixture();
    const participant = { kind: "group" as const, externalId: "org-42" };
    const enrollment = await accepted(
      enrollParticipant(f.principal, {
        projectId: f.projectId,
        participant,
        programId: f.programId,
      }),
    );
    expect(
      await accepted(
        createReferralCode(f.principal, {
          programId: f.programId,
          projectId: f.projectId,
          participant,
        }),
      ),
    ).toMatchObject({ participantId: enrollment.participantId });
    expect(await participants(f.projectId)).toMatchObject([
      { kind: "group", external_id: "org-42" },
    ]);
  });

  it("keeps the code and its links after the enrollment ends", async () => {
    const f = await fixture();
    const enrollment = await accepted(enroll(f));
    const codeRequest = {
      projectId: f.projectId,
      participant: f.participant,
      programId: f.programId,
    };
    const code = await accepted(createReferralCode(f.principal, codeRequest));
    const linkBody = {
      projectId: f.projectId,
      participant: f.participant,
      programId: f.programId,
      slug: "sample-code",
    };
    const link = await accepted(createReferralLink(f.principal, linkBody));
    expect(link).toMatchObject({ refCodeId: code.refCodeId });
    expect(await accepted(createReferralLink(f.principal, linkBody))).toEqual(
      link,
    );
    // The Console link operation names the code.
    const consoleLink = {
      projectId: f.projectId,
      refCodeId: code.refCodeId,
      slug: "sample-code",
    };
    expect(
      await accepted(createReferralLinkForCode(f.principal, consoleLink)),
    ).toEqual({ ...link, destinationUrl: null });
    // A slug of another code is a conflict.
    const otherParticipant = {
      kind: "individual" as const,
      externalId: `${f.participant.externalId}-other`,
    };
    await accepted(
      createReferralCode(f.principal, {
        programId: f.programId,
        projectId: f.projectId,
        participant: otherParticipant,
      }),
    );
    expect(
      await run(
        createReferralLink(f.principal, {
          ...linkBody,
          participant: otherParticipant,
        }),
      ),
    ).toMatchObject({ ok: false, error: { code: "conflict" } });
    const request = {
      projectId: f.projectId,
      enrollmentId: enrollment.enrollmentId,
    };
    expect(
      await run(
        endEnrollment(f.principal, {
          ...request,
          endsAt: "2020-01-01T00:00:00Z",
        }),
      ),
    ).toMatchObject({ ok: false, error: { code: "invalid" } });
    await accepted(endEnrollment(f.principal, request));
    expect(
      await accepted(createReferralCode(f.principal, codeRequest)),
    ).toEqual(code);
    expect(
      await accepted(
        createReferralLink(f.principal, { ...linkBody, slug: "ended" }),
      ),
    ).toMatchObject({ refCodeId: code.refCodeId, slug: "ended" });
    expect(
      await accepted(
        createReferralLinkForCode(f.principal, {
          ...consoleLink,
          slug: "ended-console",
        }),
      ),
    ).toMatchObject({ refCodeId: code.refCodeId, slug: "ended-console" });
  });
});

describe("referral code issue", () => {
  /** A code generator that returns `codes` in order and counts its calls. */
  const scripted = (...codes: string[]) => {
    const generate = () => {
      generate.calls++;
      const code = codes[Math.min(generate.calls, codes.length) - 1];
      if (code === undefined) throw new Error("No scripted code.");
      return code;
    };
    generate.calls = 0;
    return generate;
  };
  /** A code holder and a second participant of the Program without a code. */
  async function holderAndOther() {
    const f = await fixture();
    const held = await accepted(
      createReferralCode(f.principal, {
        projectId: f.projectId,
        participant: f.participant,
        programId: f.programId,
      }),
    );
    const other = await accepted(
      enrollParticipant(f.principal, {
        projectId: f.projectId,
        participant: {
          kind: "individual",
          externalId: `${f.participant.externalId}-other`,
        },
        programId: f.secondProgramId,
      }),
    );
    return { f, held, otherId: other.participantId };
  }
  const codesOf = (participantId: string, programId: string) =>
    sql<{ code: string }[]>`SELECT code FROM referral_code
      WHERE participant_id = ${participantId} AND program_id = ${programId}`;

  it("draws 10 lowercase letters and digits", () => {
    const codes = new Set(Array.from({ length: 1000 }, newRefCode));
    expect(codes.size).toBe(1000);
    for (const code of codes) expect(code).toMatch(/^[a-z0-9]{10}$/);
  });

  it("draws again when the code is taken in another Project", async () => {
    const { held } = await holderAndOther();
    const g = await fixture();
    const fresh = newRefCode();
    const generate = scripted(held.code, fresh);
    const participant = await accepted(
      enrollParticipant(g.principal, {
        projectId: g.projectId,
        participant: g.participant,
        programId: g.secondProgramId,
      }),
    );
    const code = await db.transaction((tx) =>
      participantRefCode(
        tx,
        g.projectId,
        participant.participantId,
        g.programId,
        generate,
      ),
    );
    expect(code.code).toBe(fresh);
    expect(generate.calls).toBe(2);
  });

  it("draws again when the code is taken, and keeps the transaction usable", async () => {
    const { f, held, otherId } = await holderAndOther();
    const fresh = newRefCode();
    const generate = scripted(held.code, held.code, fresh);
    const code = await db.transaction(async (tx) => {
      const issued = await participantRefCode(
        tx,
        f.projectId,
        otherId,
        f.programId,
        generate,
      );
      // A later statement of the same transaction still runs.
      await tx.execute(drizzleSql`SELECT 1`);
      return issued;
    });
    expect(code).toMatchObject({
      code: fresh,
      participantId: otherId,
      programId: f.programId,
    });
    expect(generate.calls).toBe(3);
    expect(await codesOf(otherId, f.programId)).toEqual([{ code: fresh }]);
    expect(await codesOf(held.participantId, f.programId)).toEqual([
      { code: held.code },
    ]);
  });

  it("fails after five taken codes and writes nothing", async () => {
    const { f, held, otherId } = await holderAndOther();
    const generate = scripted(held.code);
    await expect(
      db.transaction((tx) =>
        participantRefCode(tx, f.projectId, otherId, f.programId, generate),
      ),
    ).rejects.toThrow("No free referral code after 5 attempts.");
    expect(generate.calls).toBe(5);
    expect(await codesOf(otherId, f.programId)).toEqual([]);
  });

  it("returns the existing code without drawing", async () => {
    const { f, held } = await holderAndOther();
    const generate = scripted(newRefCode());
    const code = await db.transaction((tx) =>
      participantRefCode(
        tx,
        f.projectId,
        held.participantId,
        f.programId,
        generate,
      ),
    );
    expect(code).toEqual(held);
    expect(generate.calls).toBe(0);
  });

  it("fails at once on a conflict other than the code", async () => {
    const { f, otherId } = await holderAndOther();
    const generate = scripted(newRefCode(), newRefCode());
    // A writer without the Program lock inserts the participant's code and
    // holds its transaction open, so the issue reads no code and its insert
    // waits on referral_code_participant_program_unique.
    let commit!: () => void;
    const committed = new Promise<void>((resolve) => (commit = resolve));
    let insertedRow!: () => void;
    const inserted = new Promise<void>((resolve) => (insertedRow = resolve));
    const racer = db.transaction(async (tx) => {
      await tx.insert(schema.referralCode).values({
        projectId: f.projectId,
        participantId: otherId,
        programId: f.programId,
        code: newRefCode(),
      });
      insertedRow();
      await committed;
    });
    await inserted;
    const issue = db.transaction((tx) =>
      participantRefCode(tx, f.projectId, otherId, f.programId, generate),
    );
    const outcome = issue.then(
      () => "issued",
      () => "failed",
    );
    while (
      (
        await sql<{ waiting: number }[]>`SELECT count(*)::int AS waiting
          FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`
      )[0]?.waiting === 0
    );
    commit();
    await racer;
    // Only a code conflict draws again; this one fails on the first draw.
    expect(await outcome).toBe("failed");
    expect(generate.calls).toBe(1);
  });
});

describe("attribution policy publication", () => {
  it("publishes fixed launch values under sequential versions with authenticated authors", async () => {
    const f = await fixture();
    const first = await accepted(
      publishAttributionPolicy(f.principal, {
        projectId: f.projectId,
        changeNote: "Initial policy",
      }),
    );
    expect(first).toMatchObject({
      version: 1,
      windowDays: 90,
      refereeMustBeNew: false,
      selectionMode: "last_touch",
      preservationMode: "preserve_recorded_lead",
    });
    expect(first.effectiveAt).toBe(first.publishedAt);
    const future = new Date(Date.now() + 60_000).toISOString();
    const second = await accepted(
      publishAttributionPolicy(f.principal, {
        projectId: f.projectId,
        effectiveAt: future,
        changeNote: "Scheduled publication",
        refereeMustBeNew: true,
      }),
    );
    expect(second.version).toBe(2);
    expect(second.refereeMustBeNew).toBe(true);
    expect(second.effectiveAt).toBe(future);
    const rows =
      await sql`SELECT author FROM attribution_policy_version WHERE project_id = ${f.projectId}`;
    expect(rows).toEqual([
      { author: principalRef(f.principal) },
      { author: principalRef(f.principal) },
    ]);
    for (const override of [
      { effectiveAt: "2020-01-01T00:00:00Z" },
      { author: "forged" },
      { windowDays: 30 },
      { changeNote: " " },
    ]) {
      expect(
        await run(
          publishAttributionPolicy(f.principal, {
            projectId: f.projectId,
            changeNote: "Invalid",
            ...override,
          }),
        ),
      ).toMatchObject({ ok: false, error: { code: "invalid" } });
    }
  });

  it("serializes concurrent scheduled versions and rejects a duplicate effective time", async () => {
    const f = await fixture();
    const effectiveAt = new Date(Date.now() + 120_000).toISOString();
    const results = await Promise.all(
      [1, 2].map((number) =>
        run(
          publishAttributionPolicy(f.principal, {
            projectId: f.projectId,
            effectiveAt,
            changeNote: `Version ${number}`,
          }),
        ),
      ),
    );
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toMatchObject([
      { error: { code: "conflict" } },
    ]);
    const later = new Date(Date.now() + 240_000).toISOString();
    expect(
      await accepted(
        publishAttributionPolicy(f.principal, {
          projectId: f.projectId,
          effectiveAt: later,
          changeNote: "Next version",
        }),
      ),
    ).toMatchObject({ version: 2 });
  });
});

describe("Project setup", () => {
  const input = { name: "New Project", url: "https://new.example.test" };
  const onboarded = { ...input, logo: "https://new.example.test/logo.svg" };
  // Project, secret, and policy rows in one Workspace.
  const setupRows = (workspaceId: string) =>
    sql`SELECT p.id FROM project p WHERE p.workspace_id = ${workspaceId}
      UNION ALL SELECT s.id FROM project_secret s JOIN project p ON p.id = s.project_id WHERE p.workspace_id = ${workspaceId}
      UNION ALL SELECT v.id FROM attribution_policy_version v JOIN project p ON p.id = v.project_id WHERE p.workspace_id = ${workspaceId}`;

  it("creates the Live Project and its Sandbox, each with a slug, a secret, and policy version 1, in the principal's Workspace", async () => {
    const f = await fixture();
    const created = await accepted(createProject(f.principal, input));
    const { sandbox } = created;
    expect(created).toMatchObject({
      ...input,
      workspaceId: f.principal.workspaceId,
      environment: "live",
      liveProjectId: null,
    });
    expect(sandbox).toMatchObject({
      ...input,
      workspaceId: f.principal.workspaceId,
      environment: "sandbox",
      liveProjectId: created.id,
    });
    for (const project of [created, sandbox]) {
      expect(project.slug).toMatch(/^[a-z0-9]{7}$/);
      expect(
        await sql`SELECT client_id, client_secret FROM project_secret WHERE project_id = ${project.id}`,
      ).toEqual([
        { client_id: project.clientId, client_secret: project.clientSecret },
      ]);
      expect(
        await sql`SELECT version, window_days, selection_mode, preservation_mode, author, change_note,
          effective_at = published_at AS effective_at_publication
          FROM attribution_policy_version WHERE project_id = ${project.id}`,
      ).toEqual([
        {
          version: 1,
          window_days: 90,
          selection_mode: "last_touch",
          preservation_mode: "preserve_recorded_lead",
          author: principalRef(f.principal),
          change_note: "Initial 90-day last eligible touch policy",
          effective_at_publication: true,
        },
      ]);
    }
    expect(sandbox.slug).not.toBe(created.slug);
    expect(sandbox.clientId).not.toBe(created.clientId);
    expect(sandbox.clientSecret).not.toBe(created.clientSecret);
    // Later publications continue the same version sequence.
    expect(
      await accepted(
        publishAttributionPolicy(f.principal, {
          projectId: created.id,
          effectiveAt: new Date(Date.now() + 60_000).toISOString(),
          changeNote: "Second policy",
        }),
      ),
    ).toMatchObject({ version: 2 });
  });

  it("keeps the logo on both Projects", async () => {
    const f = await fixture();
    const created = await accepted(createProject(f.principal, onboarded));
    expect(created).toMatchObject({
      ...onboarded,
      environment: "live",
      sandbox: {
        ...input,
        logo: onboarded.logo,
        environment: "sandbox",
      },
    });
  });

  it("creates a Project without a website, on both environments", async () => {
    const { url: _url, ...withoutUrl } = input;
    const created = await accepted(
      createProject((await fixture()).principal, withoutUrl),
    );
    expect(created.url).toBeNull();
    expect(created.sandbox.url).toBeNull();
    const nullUrl = await accepted(
      createProject((await fixture()).principal, { ...input, url: null }),
    );
    expect(nullUrl.url).toBeNull();
  });

  it("refuses an unsafe logo and raw stored fields, and writes nothing", async () => {
    const f = await fixture();
    const before = await setupRows(f.principal.workspaceId);
    for (const override of [
      { logo: "javascript:alert(1)" },
      { brandColor: "teal" },
      { slug: "chosen-slug" },
      { clientSecret: "chosen-secret" },
    ])
      expect(
        await run(createProject(f.principal, { ...onboarded, ...override })),
      ).toMatchObject({ ok: false, error: { code: "invalid" } });
    expect(await setupRows(f.principal.workspaceId)).toEqual(before);
  });

  it("names a Workspace after its first Project while it keeps its sign-up name", async () => {
    const key = `programs-${++sequence}`;
    const userId = `user-${key}`;
    await sql`INSERT INTO "user" (id, name, email, email_verified)
      VALUES (${userId}, 'Robin', ${`${key}@example.test`}, true)`;
    const workspace = async (id: string, name: string) => {
      await sql`INSERT INTO workspace (id, name, slug) VALUES (${id}, ${name}, ${id})`;
      return { workspaceId: id, kind: "user", id: userId } as const;
    };
    const nameOf = async (id: string) =>
      (
        await sql<
          { name: string }[]
        >`SELECT name FROM workspace WHERE id = ${id}`
      )[0]?.name;

    const personal = await workspace(`${key}-personal`, "Robin's Workspace");
    await accepted(createProject(personal, { ...input, name: "Lumora" }));
    expect(await nameOf(personal.workspaceId)).toBe("Lumora's Workspace");
    // The second Project keeps the name.
    await accepted(createProject(personal, { ...input, name: "Other" }));
    expect(await nameOf(personal.workspaceId)).toBe("Lumora's Workspace");

    // A Workspace that a member named keeps its name.
    const named = await workspace(`${key}-named`, "Acme Inc");
    await accepted(createProject(named, { ...input, name: "Lumora" }));
    expect(await nameOf(named.workspaceId)).toBe("Acme Inc");
  });

  it("refuses a caller-set Workspace or slug, an unknown Workspace, and a blank principal, and writes nothing", async () => {
    const f = await fixture();
    const before = await setupRows(f.principal.workspaceId);
    // The fixture Project, its Sandbox, and the Project's secret.
    expect(before).toEqual([
      { id: f.projectId },
      { id: f.sandboxProjectId },
      { id: expect.any(String) as unknown },
    ]);
    const missing = {
      ...f.principal,
      workspaceId: "program-workspace-missing",
    };
    const blank: Principal = { ...f.principal, kind: "user", id: "" };
    for (const [create, body] of [
      [createProject, input],
      [createProject, onboarded],
    ] as const) {
      for (const override of [
        { workspaceId: "program-workspace-other" },
        { slug: "chosen" },
        { url: "ftp://new.example.test" },
        { name: "" },
      ])
        expect(
          await run(create(f.principal, { ...body, ...override })),
        ).toMatchObject({ ok: false, error: { code: "invalid" } });
      for (const principal of [missing, blank])
        expect(await run(create(principal, body))).toMatchObject({
          ok: false,
          error: { code: "not_found" },
        });
    }
    expect(await setupRows(f.principal.workspaceId)).toEqual(before);
  });

  it("rolls back the Project pair and its secrets when the first policy fails", async () => {
    const f = await fixture();
    const before = await setupRows(f.principal.workspaceId);
    // The fixture Project, its Sandbox, and the Project's secret.
    expect(before).toEqual([
      { id: f.projectId },
      { id: f.sandboxProjectId },
      { id: expect.any(String) as unknown },
    ]);
    // A principal ID with a space fails the policy author CHECK after both
    // inserts.
    const spaced: Principal = { ...f.principal, kind: "user", id: "admin x" };
    expect(await run(createProject(spaced, input))).toMatchObject({
      ok: false,
      error: { code: "invalid" },
    });
    expect(await setupRows(f.principal.workspaceId)).toEqual(before);
  });
});

describe("Project client secret rotation", () => {
  const secretRows = (projectId: string) =>
    sql`SELECT client_id, client_secret FROM project_secret WHERE project_id = ${projectId}`;
  const verifies = (projectId: string, token: string) =>
    db.transaction((tx) => verifyHandoff(tx, projectId, token));

  it("replaces the secret of the named Project only, and the old secret stops verifying at once", async () => {
    const f = await fixture();
    const created = await accepted(
      createProject(f.principal, { name: "Rotated", url: null }),
    );
    const sandboxBefore = await secretRows(created.sandbox.id);
    const touch = {
      id: "rotation-touch",
      projectId: created.id,
      occurredAt: new Date(),
    };
    const oldHandoff = await signHandoff(created.clientSecret, touch);
    await expect(verifies(created.id, oldHandoff)).resolves.toMatchObject({
      sub: touch.id,
    });

    const rotated = await accepted(
      rotateProjectSecret(f.principal, { projectId: created.id }),
    );
    expect(rotated.clientId).toBe(created.clientId);
    expect(rotated.clientSecret).toMatch(/^[0-9a-f]{64}$/);
    expect(rotated.clientSecret).not.toBe(created.clientSecret);
    expect(await secretRows(created.id)).toEqual([
      { client_id: created.clientId, client_secret: rotated.clientSecret },
    ]);
    expect(await secretRows(created.sandbox.id)).toEqual(sandboxBefore);

    await expect(verifies(created.id, oldHandoff)).rejects.toMatchObject({
      code: "invalid",
    });
    await expect(
      verifies(created.id, await signHandoff(rotated.clientSecret, touch)),
    ).resolves.toMatchObject({ sub: touch.id });
  });

  it("refuses an unknown Project and another Workspace's Project", async () => {
    const own = await fixture();
    const other = await fixture();
    for (const projectId of ["unknown-project", other.projectId])
      expect(
        await run(rotateProjectSecret(own.principal, { projectId })),
      ).toMatchObject({ ok: false, error: { code: "not_found" } });
  });
});

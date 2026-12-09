import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  eventProcessingReasons,
  purchaseAdjustmentProcessingReasons,
  subscriptionFactProcessingReasons,
} from "@refref/types";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "./disposable-postgres";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
// Who created a participant row, as a PrincipalRef.
const provenance = JSON.stringify({
  principal: "api_key:service-account",
  operation: "test",
});
let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;

function startedCluster() {
  if (!cluster) throw new Error("PostgreSQL test cluster did not start.");
  return cluster;
}
let sql: postgres.Sql;

beforeAll(async () => {
  cluster = await startPostgres();
  // Applies the tracked chain itself instead of cloning the template.
  await cluster.createDatabase("schema");
  sql = cluster.connect("schema");
  await migrate(drizzle(sql), { migrationsFolder });
}, 60_000);

afterAll(async () => {
  await cluster?.close();
}, 15_000);

// ON DELETE RESTRICT reports restrict_violation (23001) from PostgreSQL 18,
// and foreign_key_violation (23503) before it.
const restrictViolation = expect.stringMatching(/^23(001|503)$/) as unknown;

let sequence = 0;
async function workspace() {
  const id = `workspace-${++sequence}`;
  await sql`INSERT INTO workspace (id, name) VALUES (${id}, ${id})`;
  return id;
}

function liveProject(
  client: postgres.Sql | postgres.TransactionSql,
  id: string,
  workspaceId: string,
  slug = id,
) {
  return client`INSERT INTO project (id, workspace_id, environment, name, slug, url)
    VALUES (${id}, ${workspaceId}, 'live', ${id}, ${slug}, 'https://example.test')`;
}

function sandboxProject(
  client: postgres.Sql | postgres.TransactionSql,
  id: string,
  workspaceId: string,
  liveProjectId: string | null,
) {
  return client`INSERT INTO project (id, workspace_id, environment, live_project_id, name, slug, url)
    VALUES (${id}, ${workspaceId}, 'sandbox', ${liveProjectId}, ${id}, ${id}, 'https://example.test')`;
}

/** A Live Project with its Sandbox; returns the Live Project. */
async function project(workspaceId?: string, slug?: string) {
  const owner = workspaceId ?? (await workspace());
  const id = `project-${++sequence}`;
  await sql.begin(async (tx) => {
    await liveProject(tx, id, owner, slug);
    await sandboxProject(tx, `sandbox-${++sequence}`, owner, id);
  });
  return id;
}

async function sandboxOf(liveProjectId: string) {
  const [row] = await sql<{ id: string }[]>`
    SELECT id FROM project WHERE live_project_id = ${liveProjectId}`;
  if (!row) throw new Error("The Live Project has no Sandbox.");
  return row.id;
}

type ParticipantColumns = {
  kind?: string;
  externalId?: string;
};

/**
 * Inserts a participant: by default an individual whose external ID is its
 * own ID.
 */
async function participant(
  projectId: string,
  columns: ParticipantColumns = {},
  client: postgres.Sql | postgres.TransactionSql = sql,
) {
  const id = `participant-${++sequence}`;
  const { kind = "individual", externalId = id } = columns;
  // A text parameter: a client that drizzle did not wrap JSON-encodes a
  // jsonb parameter again.
  await client`INSERT INTO participant (id, project_id, kind, external_id, provenance)
    VALUES (${id}, ${projectId}, ${kind}, ${externalId}, ${provenance}::text::jsonb)`;
  return id;
}

async function program(projectId: string, kind = "referral") {
  const id = `program-${++sequence}`;
  await sql`INSERT INTO program (id, project_id, kind, name, status)
    VALUES (${id}, ${projectId}, ${kind}, 'Program', 'active')`;
  return id;
}

function enrollment(
  projectId: string,
  participantId: string,
  programId: string,
  start: string,
  end: string | null,
  client: postgres.Sql | postgres.TransactionSql = sql,
) {
  return client`INSERT INTO program_enrollment (id, project_id, participant_id, program_id, starts_at, ends_at)
    VALUES (${`enrollment-${++sequence}`}, ${projectId}, ${participantId}, ${programId}, ${start}, ${end})`;
}

describe("tracked migrations", () => {
  it("applies the complete chain to an empty PostgreSQL database", async () => {
    const tables = (
      await sql<{ tablename: string }[]>`
        SELECT tablename FROM pg_tables WHERE schemaname = 'public'`
    ).map((row) => row.tablename);
    expect(tables).toEqual(
      expect.arrayContaining([
        "participant",
        "referral",
        "program_enrollment",
        "source_namespace",
      ]),
    );
    const journal = JSON.parse(
      await readFile(join(migrationsFolder, "meta/_journal.json"), "utf8"),
    ) as { entries: unknown[] };
    const [count] =
      await sql`SELECT count(*)::int AS total FROM drizzle.__drizzle_migrations`;
    expect(count?.total).toBe(journal.entries.length);
    await migrate(drizzle(sql), { migrationsFolder });
    const [again] =
      await sql`SELECT count(*)::int AS total FROM drizzle.__drizzle_migrations`;
    expect(again?.total).toBe(count?.total);
  });
});

describe("Project boundary", () => {
  it("freezes a Project's Workspace and slug but not its name", async () => {
    const id = await project();
    const other = await workspace();
    await expect(
      sql`UPDATE project SET workspace_id = ${other} WHERE id = ${id}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`UPDATE project SET slug = 'renamed' WHERE id = ${id}`,
    ).rejects.toMatchObject({ code: "23514" });
    await sql`UPDATE project SET name = 'Renamed' WHERE id = ${id}`;
  });

  it("requires a Workspace and a slug", async () => {
    const workspaceId = await workspace();
    // Each insert omits one required column; PostgreSQL reports the first
    // missing column in table order.
    await expect(
      sql`INSERT INTO project (id, environment, name, slug, url)
        VALUES (${`project-${++sequence}`}, 'live', 'Project', ${`slug-${sequence}`}, 'https://example.test')`,
    ).rejects.toMatchObject({ code: "23502", column_name: "workspace_id" });
    await expect(
      sql`INSERT INTO project (id, workspace_id, environment, name, url)
        VALUES (${`project-${++sequence}`}, ${workspaceId}, 'live', 'Project', 'https://example.test')`,
    ).rejects.toMatchObject({ code: "23502", column_name: "slug" });
    const [invitationProject] = await sql`
      SELECT count(*)::int AS total FROM information_schema.columns
      WHERE table_name = 'invitation' AND column_name = 'project_id'`;
    expect(invitationProject?.total).toBe(0);
  });

  it("accepts only a routable slug of 1 to 128 characters", async () => {
    const workspaceId = await workspace();
    for (const slug of ["a", "a-1-b", "a".repeat(128)])
      await project(workspaceId, slug);
    for (const slug of ["A", "a/b", "-a", "a".repeat(129)])
      await expect(project(workspaceId, slug)).rejects.toMatchObject({
        code: "23514",
        constraint_name: "project_slug_check",
      });
  });

  it("accepts only an HTTP(S) URL with a host", async () => {
    const id = await project();
    for (const url of ["http://localhost:3000", "https://example.test/a?b#c"])
      await sql`UPDATE project SET url = ${url} WHERE id = ${id}`;
    for (const url of ["", "example.test", "ftp://example.test", "https://"])
      await expect(
        sql`UPDATE project SET url = ${url} WHERE id = ${id}`,
      ).rejects.toMatchObject({
        code: "23514",
        constraint_name: "project_url_check",
      });
    // A product without a website has no URL; its Programs share codes.
    await sql`UPDATE project SET url = NULL WHERE id = ${id}`;
  });

  it("fixes a Project's environment and Live Project link", async () => {
    const workspaceId = await workspace();
    const live = await project(workspaceId);
    const sandbox = await sandboxOf(live);
    const other = await project(workspaceId);
    await expect(
      sql`UPDATE project SET environment = 'sandbox', live_project_id = ${other} WHERE id = ${live}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`UPDATE project SET environment = 'live', live_project_id = NULL WHERE id = ${sandbox}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`UPDATE project SET live_project_id = ${other} WHERE id = ${sandbox}`,
    ).rejects.toMatchObject({ code: "23514" });
    await sql`UPDATE project SET name = 'Renamed Sandbox' WHERE id = ${sandbox}`;
  });

  it("requires a Live Project link on a Sandbox only", async () => {
    const workspaceId = await workspace();
    await expect(
      sandboxProject(sql, `sandbox-${++sequence}`, workspaceId, null),
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "project_live_project_check",
    });
    const live = await project(workspaceId);
    await expect(
      sql`INSERT INTO project (id, workspace_id, environment, live_project_id, name, slug, url)
        VALUES (${`project-${++sequence}`}, ${workspaceId}, 'live', ${live}, 'Project', ${`slug-${sequence}`}, 'https://example.test')`,
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "project_live_project_check",
    });
  });

  it("links a Sandbox to one Live Project of the same Workspace", async () => {
    const workspaceId = await workspace();
    const live = await project(workspaceId);
    await expect(
      sandboxProject(sql, `sandbox-${++sequence}`, workspaceId, live),
    ).rejects.toMatchObject({
      code: "23505",
      constraint_name: "project_live_project_id_unique",
    });
    // A Live Project of another Workspace that has no Sandbox yet.
    const otherWorkspace = await workspace();
    await expect(
      sql.begin(async (tx) => {
        const foreign = `project-${++sequence}`;
        await liveProject(tx, foreign, otherWorkspace);
        await sandboxProject(tx, `sandbox-${++sequence}`, workspaceId, foreign);
      }),
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "project_live_project_fk",
    });
    await expect(
      sandboxProject(
        sql,
        `sandbox-${++sequence}`,
        workspaceId,
        await sandboxOf(live),
      ),
    ).rejects.toMatchObject({ code: "23514" });
    // A Sandbox cannot link to itself, although its own row satisfies the key.
    const self = `sandbox-${++sequence}`;
    await expect(
      sandboxProject(sql, self, workspaceId, self),
    ).rejects.toMatchObject({
      code: "23514",
    });
  });

  it("commits a Live Project only with its Sandbox", async () => {
    const workspaceId = await workspace();
    await expect(
      sql.begin((tx) => liveProject(tx, `project-${++sequence}`, workspaceId)),
    ).rejects.toMatchObject({ code: "23514" });
    const live = await project(workspaceId);
    const sandbox = await sandboxOf(live);
    await expect(
      sql`DELETE FROM project WHERE id = ${sandbox}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`DELETE FROM project WHERE id = ${live}`,
    ).rejects.toMatchObject({ code: restrictViolation });
    await sql.begin(async (tx) => {
      await tx`DELETE FROM project WHERE id = ${sandbox}`;
      await tx`DELETE FROM project WHERE id = ${live}`;
    });
    const [left] = await sql`
      SELECT count(*)::int AS total FROM project WHERE id IN (${live}, ${sandbox})`;
    expect(left?.total).toBe(0);
  });

  it("gives each API key a Sandbox or Live environment", async () => {
    const workspaceId = await workspace();
    const key = (configId: string | null) =>
      sql`INSERT INTO apikey (id, key, reference_id, config_id)
        VALUES (${`key-${++sequence}`}, ${`hash-${sequence}`}, ${workspaceId}, ${configId})`;
    await key("live");
    await key("sandbox");
    await expect(key("default")).rejects.toMatchObject({
      code: "23514",
      constraint_name: "apikey_config_id_check",
    });
    await expect(key(null)).rejects.toMatchObject({
      code: "23502",
      column_name: "config_id",
    });
  });

  it("names at least one qualifying event type, each in the event type format", async () => {
    const id = await project();
    const [row] = await sql<{ types: string[] }[]>`
      SELECT qualifying_event_types AS types FROM project WHERE id = ${id}`;
    expect(row?.types).toEqual(["signup", "purchase"]);
    const set = (types: string) =>
      sql`UPDATE project SET qualifying_event_types = ${types}::text::text[] WHERE id = ${id}`;
    for (const types of [
      "{}",
      "{signup,NULL}",
      "{Signup}",
      '{""}',
      '{"custom_trial,purchase"}',
    ])
      await expect(set(types)).rejects.toMatchObject({
        code: "23514",
        constraint_name: "project_qualifying_event_types_check",
      });
    await set("{custom_trial_started,purchase}");
  });

  it("restricts deleting a Workspace that has a Project", async () => {
    const workspaceId = await workspace();
    await project(workspaceId);
    await expect(
      sql`DELETE FROM workspace WHERE id = ${workspaceId}`,
    ).rejects.toMatchObject({ code: restrictViolation });
  });

  it("allows one membership row per Workspace and user", async () => {
    const workspaceId = await workspace();
    const userId = `console-${++sequence}`;
    await sql`INSERT INTO "user" (id, name, email, email_verified)
      VALUES (${userId}, 'Console User', ${`${userId}@example.test`}, true)`;
    const member = (id: string) =>
      sql`INSERT INTO workspace_member (id, workspace_id, user_id, role)
        VALUES (${id}, ${workspaceId}, ${userId}, 'member')`;
    await member(`${userId}-member`);
    await expect(member(`${userId}-again`)).rejects.toMatchObject({
      code: "23505",
    });
  });
});

describe("participant keys", () => {
  it("rejects simultaneous duplicate participant keys", async () => {
    const id = await project();
    const otherConnection = startedCluster().connect("schema");
    const outcomes = await Promise.allSettled([
      participant(id, { externalId: "same-external-id" }),
      participant(id, { externalId: "same-external-id" }, otherConnection),
    ]);
    expect(
      outcomes.filter((outcome) => outcome.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      outcomes.find((outcome) => outcome.status === "rejected"),
    ).toMatchObject({
      reason: { code: "23505", constraint_name: "participant_external_unique" },
    });
    const [count] =
      await sql`SELECT count(*)::int AS total FROM participant WHERE project_id = ${id}`;
    expect(count?.total).toBe(1);
  });

  it("scopes a case-sensitive external ID to its Project and kind", async () => {
    const first = await project();
    const second = await project();
    // A Sandbox is its own Project, so it can hold the same key.
    const sandbox = await sandboxOf(first);
    // User 42 and organization 42 of the tenant are two participants.
    for (const [projectId, kind, key] of [
      [first, "individual", "42"],
      [first, "group", "42"],
      [first, "individual", "User"],
      [first, "individual", "user"],
      [second, "individual", "42"],
      [sandbox, "individual", "42"],
    ] as const)
      await participant(projectId, { kind, externalId: key });
    for (const [kind, key] of [
      ["individual", "42"],
      ["group", "42"],
      ["individual", "User"],
    ] as const)
      await expect(
        participant(first, { kind, externalId: key }),
      ).rejects.toMatchObject({
        code: "23505",
        constraint_name: "participant_external_unique",
      });
  });

  it("requires an external ID", async () => {
    const id = await project();
    await expect(
      sql`INSERT INTO participant (id, project_id, kind, provenance)
        VALUES (${`participant-${++sequence}`}, ${id}, 'individual', ${provenance}::text::jsonb)`,
    ).rejects.toMatchObject({ code: "23502", column_name: "external_id" });
  });

  // The participant service writes the typed provenance; the database only
  // requires one.
  it("requires a provenance", async () => {
    const id = await project();
    const insert = (value: string | null) =>
      sql`INSERT INTO participant (id, project_id, kind, external_id, provenance)
        VALUES (${`participant-${++sequence}`}, ${id}, 'individual', ${`external-${sequence}`}, ${value}::jsonb)`;
    await expect(insert(null)).rejects.toMatchObject({
      code: "23502",
      column_name: "provenance",
    });
    await insert(
      JSON.stringify({ principal: "system:widget", operation: "widget.init" }),
    );
  });
});

describe("participant guard", () => {
  it("freezes the kind, the Project, and the ID", async () => {
    const id = await project();
    const otherProject = await project();
    const party = await participant(id);
    for (const change of [
      () => sql`UPDATE participant SET kind = 'group' WHERE id = ${party}`,
      () =>
        sql`UPDATE participant SET project_id = ${otherProject} WHERE id = ${party}`,
      () =>
        sql`UPDATE participant SET id = 'renamed-participant' WHERE id = ${party}`,
    ])
      await expect(change()).rejects.toMatchObject({ code: "23514" });
  });

  it("freezes the external ID without a rekey", async () => {
    const id = await project();
    const party = await participant(id, { kind: "group", externalId: "first" });
    const set = (value: string) =>
      sql`UPDATE participant SET external_id = ${value} WHERE id = ${party}`;
    await set("first");
    await expect(set("second")).rejects.toMatchObject({ code: "23514" });
    const [row] =
      await sql`SELECT external_id FROM participant WHERE id = ${party}`;
    expect(row).toEqual({ external_id: "first" });
  });

  it("allows edits of the name and the email", async () => {
    const id = await project();
    const party = await participant(id);
    await sql`UPDATE participant SET name = 'Renamed', email = 'shared@example.test' WHERE id = ${party}`;
    await sql`UPDATE participant SET name = NULL, email = NULL WHERE id = ${party}`;
  });
});

describe("participant rekey", () => {
  const rekey = (
    projectId: string,
    participantId: string,
    previous: string,
    next: string,
    kind = "individual",
    client: postgres.Sql | postgres.TransactionSql = sql,
  ) =>
    client`INSERT INTO participant_rekey (id,project_id,participant_id,kind,previous_external_id,new_external_id,principal)
      VALUES (${`rekey-${++sequence}`},${projectId},${participantId},${kind},${previous},${next},'api_key:backend')`;
  const rename = (
    participantId: string,
    externalId: string,
    client: postgres.Sql | postgres.TransactionSql = sql,
  ) =>
    client`UPDATE participant SET external_id = ${externalId} WHERE id = ${participantId}`;
  const retired = {
    code: "23505",
    constraint_name: "participant_rekey_previous_unique",
  };

  it("changes an external ID only with its rekey and retires the previous ID", async () => {
    const id = await project();
    const party = await participant(id, { externalId: "user-1" });
    await expect(rename(party, "user-2")).rejects.toMatchObject({
      code: "23514",
    });
    await rekey(id, party, "user-1", "user-2");
    await expect(rename(party, "user-3")).rejects.toMatchObject({
      code: "23514",
    });
    await rename(party, "user-2");
    // The retired ID never names another participant of its Project and kind.
    await expect(
      participant(id, { externalId: "user-1" }),
    ).rejects.toMatchObject(retired);
    await participant(id, { kind: "group", externalId: "user-1" });
    await participant(await project(), { externalId: "user-1" });
    // A rekey goes to an ID that no participant holds or retired.
    await expect(rekey(id, party, "user-2", "user-1")).rejects.toMatchObject(
      retired,
    );
    await participant(id, { externalId: "user-4" });
    await expect(rekey(id, party, "user-2", "user-4")).rejects.toMatchObject(
      retired,
    );
    // It starts from the current ID and keeps the kind.
    await expect(rekey(id, party, "user-1", "user-5")).rejects.toMatchObject({
      code: "23514",
    });
    await expect(
      rekey(id, party, "user-2", "user-5", "group"),
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "participant_rekey_participant_fk",
    });
    await rekey(id, party, "user-2", "user-5");
    await rename(party, "user-5");
    for (const change of [
      sql`UPDATE participant_rekey SET new_external_id = 'user-6' WHERE participant_id = ${party}`,
      sql`DELETE FROM participant_rekey WHERE participant_id = ${party}`,
    ])
      await expect(change).rejects.toMatchObject({ code: "23514" });
  });

  it("refuses a retired ID to a participant insert that waits for the rekey", async () => {
    const id = await project();
    const party = await participant(id, { externalId: "race-1" });
    const otherConnection = startedCluster().connect("schema");
    let outcome: Promise<unknown> | undefined;
    await sql.begin(async (tx) => {
      await rekey(id, party, "race-1", "race-2", "individual", tx);
      await rename(party, "race-2", tx);
      outcome = participant(id, { externalId: "race-1" }, otherConnection).then(
        () => undefined,
        (error: unknown) => error,
      );
      await lockWaiter();
    });
    expect(await outcome).toMatchObject(retired);
  });
});

describe("source constraints", () => {
  it("uniquely identifies source accounts per Project and provider", async () => {
    const first = await project();
    const second = await project();
    // A Sandbox is its own Project, so it can register the same account.
    const sandbox = await sandboxOf(first);
    for (const [projectId, provider, account] of [
      [first, "api", "acct"],
      [sandbox, "api", "acct"],
      [second, "api", "acct"],
      [first, "other", "acct"],
      [first, "api", "Acct"],
    ]) {
      await sql`INSERT INTO source_namespace (id, project_id, provider, account_key)
        VALUES (${`namespace-${++sequence}`}, ${projectId!}, ${provider!}, ${account!})`;
    }
    await expect(sql`INSERT INTO source_namespace (id, project_id, provider, account_key)
      VALUES ('duplicate-source', ${first}, 'api', 'acct')`).rejects.toMatchObject(
      { code: "23505" },
    );
    // A namespace has its Project's environment.
    const [environment] = await sql`
      SELECT count(*)::int AS total FROM information_schema.columns
      WHERE table_name = 'source_namespace' AND column_name = 'environment'`;
    expect(environment?.total).toBe(0);
  });

  it("keeps a source namespace identity stable", async () => {
    const id = await project();
    const namespaceId = `namespace-${++sequence}`;
    await sql`INSERT INTO source_namespace (id, project_id, provider, account_key)
      VALUES (${namespaceId}, ${id}, 'api', 'account')`;
    for (const column of ["provider", "account_key"]) {
      await expect(
        sql`UPDATE source_namespace SET ${sql(column)} = 'live' WHERE id = ${namespaceId}`,
      ).rejects.toMatchObject({ code: "23514" });
    }
  });

  it("restricts deletion of referenced participants and enrollment history", async () => {
    const id = await project();
    const party = await participant(id);
    const enrolledProgram = await program(id);
    await enrollment(id, party, enrolledProgram, "2026-01-01", "2026-02-01");
    await expect(
      sql`DELETE FROM participant WHERE id = ${party}`,
    ).rejects.toMatchObject({ code: restrictViolation });
    await expect(
      sql`DELETE FROM program WHERE id = ${enrolledProgram}`,
    ).rejects.toMatchObject({ code: restrictViolation });
    await expect(
      sql`DELETE FROM project WHERE id = ${id}`,
    ).rejects.toMatchObject({ code: restrictViolation });
  });
});

describe("Program enrollment intervals", () => {
  it("requires same-Project participants and Programs", async () => {
    const first = await project();
    const second = await project();
    const party = await participant(first);
    const ownProgram = await program(first);
    const foreignProgram = await program(second);
    await expect(
      enrollment(first, party, foreignProgram, "2026-01-01", null),
    ).rejects.toMatchObject({ code: "23503" });
    await expect(
      enrollment(second, party, foreignProgram, "2026-01-01", null),
    ).rejects.toMatchObject({ code: "23503" });
    await enrollment(first, party, ownProgram, "2026-01-01", null);
  });

  it("allows adjacent half-open intervals and prohibits overlap within one Program", async () => {
    const id = await project();
    const party = await participant(id);
    const first = await program(id);
    const second = await program(id);
    const loyalty = await program(id, "loyalty");
    await enrollment(id, party, first, "2026-01-01", "2026-02-01");
    await enrollment(id, party, first, "2026-02-01", "2026-03-01");
    await expect(
      enrollment(id, party, first, "2026-01-15", "2026-02-15"),
    ).rejects.toMatchObject({ code: "23P01" });
    // Enrollments in different Programs may overlap.
    await enrollment(id, party, second, "2026-01-15", "2026-02-15");
    await enrollment(id, party, loyalty, "2026-01-15", null);
    await enrollment(id, party, first, "2026-03-01", null);
    // Open enrollments in several referral Programs.
    await enrollment(id, party, second, "2026-03-01", null);
    // One open enrollment for each participant and Program.
    await expect(
      enrollment(id, party, first, "2026-04-01", null),
    ).rejects.toMatchObject({
      code: expect.stringMatching(/^(23505|23P01)$/) as unknown,
    });
    await expect(
      enrollment(id, party, first, "2026-04-01", "2026-05-01"),
    ).rejects.toMatchObject({ code: "23P01" });
  });

  it("rejects empty and reversed intervals", async () => {
    const id = await project();
    const party = await participant(id);
    const ownProgram = await program(id);
    await expect(
      enrollment(id, party, ownProgram, "2026-02-01", "2026-02-01"),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      enrollment(id, party, ownProgram, "2026-02-01", "2026-01-01"),
    ).rejects.toMatchObject({
      code: expect.stringMatching(/^(23514|22000)$/) as unknown,
    });
  });

  it("preserves enrollment identity, start time, and a closed end time", async () => {
    const id = await project();
    const party = await participant(id);
    const first = await program(id);
    const second = await program(id);
    await enrollment(id, party, first, "2026-01-01", null);
    await expect(
      sql`UPDATE program_enrollment SET starts_at = '2026-01-02' WHERE participant_id = ${party}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`UPDATE program_enrollment SET program_id = ${second} WHERE participant_id = ${party}`,
    ).rejects.toMatchObject({ code: "23514" });
    await sql`UPDATE program_enrollment SET ends_at = '2026-02-01' WHERE participant_id = ${party}`;
    await expect(
      sql`UPDATE program_enrollment SET ends_at = NULL WHERE participant_id = ${party}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`UPDATE program_enrollment SET ends_at = '2026-02-02' WHERE participant_id = ${party}`,
    ).rejects.toMatchObject({ code: "23514" });
    await enrollment(id, party, second, "2026-02-01", null);
  });

  it("permits only one simultaneous overlapping insert to commit", async () => {
    const id = await project();
    const party = await participant(id);
    const first = await program(id);
    const otherConnection = startedCluster().connect("schema");
    let entered = 0;
    const bothTransactions = Promise.withResolvers<void>();
    const insert = (
      client: postgres.Sql,
      programId: string,
      start: string,
      end: string,
    ) =>
      client.begin(async (transaction) => {
        if (++entered === 2) bothTransactions.resolve();
        await bothTransactions.promise;
        await enrollment(id, party, programId, start, end, transaction);
      });
    const outcomes = await Promise.allSettled([
      insert(sql, first, "2026-01-01", "2026-03-01"),
      insert(otherConnection, first, "2026-02-01", "2026-04-01"),
    ]);
    expect(
      outcomes.filter((outcome) => outcome.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      outcomes.find((outcome) => outcome.status === "rejected"),
    ).toMatchObject({
      // Simultaneous GiST checks can abort one transaction as a deadlock
      // instead of an exclusion violation. Either must leave exactly one row.
      reason: { code: expect.stringMatching(/^(23P01|40P01)$/) as unknown },
    });
    const [count] =
      await sql`SELECT count(*)::int AS total FROM program_enrollment WHERE participant_id = ${party}`;
    expect(count?.total).toBe(1);
  });
});

async function attributionFixture() {
  const projectId = await project();
  const referrerId = await participant(projectId);
  const programId = await program(projectId);
  const key = (name: string) => `${projectId}-${name}`;
  // The participant of the Events, and the referee of the reward fixture.
  const refereeId = await participant(projectId, { kind: "group" });
  const namespaceId = key("namespace");
  const enrollmentId = key("enrollment");
  const policyId = key("policy");
  const handleId = key("handle");
  const touchId = key("touch");
  await sql`INSERT INTO source_namespace (id,project_id,provider,account_key) VALUES (${namespaceId},${projectId},'test','test')`;
  await sql`INSERT INTO program_enrollment (id,project_id,participant_id,program_id,starts_at) VALUES (${enrollmentId},${projectId},${referrerId},${programId},'2026-01-01')`;
  await sql`INSERT INTO attribution_policy_version (id,project_id,version,published_at,effective_at,author,change_note) VALUES (${policyId},${projectId},1,'2026-01-01','2026-01-01','user:admin','Initial policy')`;
  await sql`INSERT INTO referral_code (id,project_id,code,participant_id,program_id) VALUES (${key("code")},${projectId},${key("public-code")},${referrerId},${programId})`;
  // A click on the referee's browser handle.
  await sql`INSERT INTO handle (id,project_id,kind) VALUES (${handleId},${projectId},'browser')`;
  await sql`INSERT INTO touch (id,project_id,kind,ref_code_id,enrollment_id,participant_id,program_id,source_key,handoff_digest,handle_id,attached_at,occurred_at)
    VALUES (${touchId},${projectId},'click',${key("code")},${enrollmentId},${referrerId},${programId},'touch','digest',${handleId},'2026-01-02','2026-01-02')`;
  // The referee's signup, and a later Event of the referee.
  for (const [name, type] of [
    ["event", "signup"],
    ["later-event", "purchase"],
  ] as const) {
    await sql`INSERT INTO event (id,project_id,participant_id,type,source_namespace_id,source_event_id,occurred_at,normalized_facts,facts_hash,processing_reason,qualifying) VALUES (${key(name)},${projectId},${refereeId},${type},${namespaceId},${name},'2026-01-03','{}','hash','awaiting_attribution',false)`;
  }
  return {
    projectId,
    referrerId,
    programId,
    key,
    refereeId,
    namespaceId,
    enrollmentId,
    policyId,
    handleId,
    touchId,
  };
}

describe("participant-owned referral codes", () => {
  it("allows one code for each participant and referral Program, of either kind", async () => {
    const f = await attributionFixture();
    await expect(
      sql`INSERT INTO referral_code (id,project_id,code,participant_id,program_id) VALUES (${f.key("second-code")},${f.projectId},${f.key("second-public-code")},${f.referrerId},${f.programId})`,
    ).rejects.toMatchObject({
      code: "23505",
      constraint_name: "referral_code_participant_program_unique",
    });
    // Another referral Program gets its own code.
    const otherProgram = await program(f.projectId);
    await sql`INSERT INTO referral_code (id,project_id,code,participant_id,program_id) VALUES (${f.key("second-code")},${f.projectId},${f.key("second-public-code")},${f.referrerId},${otherProgram})`;
    const group = await participant(f.projectId, { kind: "group" });
    await sql`INSERT INTO referral_code (id,project_id,code,participant_id,program_id) VALUES (${f.key("other-code")},${f.projectId},${f.key("other-public-code")},${group},${f.programId})`;
    // A loyalty Program issues no code: the pinned kind must be referral.
    const loyalty = await program(f.projectId, "loyalty");
    await expect(
      sql`INSERT INTO referral_code (id,project_id,code,participant_id,program_id) VALUES (${f.key("loyalty-code")},${f.projectId},${f.key("loyalty-public-code")},${group},${loyalty})`,
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "referral_code_program_fk",
    });
    await expect(
      sql`INSERT INTO referral_code (id,project_id,code,participant_id,program_id,program_kind) VALUES (${f.key("loyalty-code")},${f.projectId},${f.key("loyalty-public-code")},${group},${loyalty},'loyalty')`,
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "referral_code_program_kind_check",
    });
  });

  it("rejects a touch whose code owner or Program disagrees with its code or enrollment", async () => {
    const f = await attributionFixture();
    const otherReferrer = await participant(f.projectId);
    const otherProgram = await program(f.projectId);
    const otherEnrollment = f.key("other-enrollment");
    await sql`INSERT INTO program_enrollment (id,project_id,participant_id,program_id,starts_at) VALUES (${otherEnrollment},${f.projectId},${otherReferrer},${otherProgram},'2026-01-01')`;
    const touch = (
      name: string,
      enrollmentId: string,
      participantId: string,
      programId: string,
    ) =>
      sql`INSERT INTO touch (id,project_id,kind,ref_code_id,enrollment_id,participant_id,program_id,source_key,handoff_digest,occurred_at)
        VALUES (${f.key(name)},${f.projectId},'click',${f.key("code")},${enrollmentId},${participantId},${programId},${name},${name},'2026-01-02')`;
    // The code belongs to another participant than the enrollment.
    await expect(
      touch("foreign-code", otherEnrollment, otherReferrer, otherProgram),
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "touch_ref_code_fk",
    });
    // The Program is not the code's Program.
    const ownEnrollment = f.key("own-other-enrollment");
    await sql`INSERT INTO program_enrollment (id,project_id,participant_id,program_id,starts_at) VALUES (${ownEnrollment},${f.projectId},${f.referrerId},${otherProgram},'2026-01-01')`;
    await expect(
      touch("foreign-code-program", ownEnrollment, f.referrerId, otherProgram),
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "touch_ref_code_program_fk",
    });
    // The Program is the code's, but not the enrollment's Program.
    const otherCode = f.key("other-program-code");
    await sql`INSERT INTO referral_code (id,project_id,code,participant_id,program_id) VALUES (${otherCode},${f.projectId},${f.key("other-program-public-code")},${f.referrerId},${otherProgram})`;
    await expect(
      sql`INSERT INTO touch (id,project_id,kind,ref_code_id,enrollment_id,participant_id,program_id,source_key,handoff_digest,occurred_at)
        VALUES (${f.key("foreign-program")},${f.projectId},'click',${otherCode},${f.enrollmentId},${f.referrerId},${otherProgram},'foreign-program','foreign-program','2026-01-02')`,
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "touch_enrollment_fk",
    });
    await touch("matching", f.enrollmentId, f.referrerId, f.programId);
  });
});

describe("handles, touches, and identifications", () => {
  type TouchColumns = {
    kind: string;
    source?: string;
    handleId?: string;
    attachedAt?: string;
    eventId?: string;
    principal?: string;
  };
  /** A touch of the fixture code with exactly the given per-kind columns. */
  const touch = (f: AttributionFixture, columns: TouchColumns) =>
    sql`INSERT INTO touch (id,project_id,kind,ref_code_id,enrollment_id,participant_id,program_id,source_key,handoff_digest,handle_id,attached_at,event_id,principal,occurred_at)
      VALUES (${f.key(`touch-${++sequence}`)},${f.projectId},${columns.kind},${f.key("code")},${f.enrollmentId},${f.referrerId},${f.programId},${columns.source ?? null},${columns.source ?? null},${columns.handleId ?? null},${columns.attachedAt ?? null},${columns.eventId ?? null},${columns.principal ?? null},'2026-01-02')`;
  const handle = (id: string, projectId: string, replaces: string | null) =>
    sql`INSERT INTO handle (id,project_id,kind,replaces_handle_id) VALUES (${id},${projectId},'browser',${replaces})`;
  const identify = (
    f: AttributionFixture,
    handleId: string,
    target: { participantId?: string; referenceId?: string },
    identifiedAt = "2026-01-03",
    client: postgres.Sql | postgres.TransactionSql = sql,
  ) =>
    client`INSERT INTO identification (id,project_id,handle_id,participant_id,reference_id,identified_at,principal)
      VALUES (${f.key(`identification-${++sequence}`)},${f.projectId},${handleId},${target.participantId ?? null},${target.referenceId ?? null},${identifiedAt},'api_key:backend')`;

  it("sets exactly the columns of each touch kind", async () => {
    const f = await attributionFixture();
    const source = () => `source-${++sequence}`;
    const attached = { handleId: f.handleId, attachedAt: "2026-01-02" };
    await touch(f, { kind: "click", source: source() });
    await touch(f, { kind: "click", source: source(), ...attached });
    await touch(f, { kind: "code", eventId: f.key("event") });
    await touch(f, { kind: "recorded", principal: "user:support" });
    for (const columns of [
      { kind: "click" },
      { kind: "click", source: source(), handleId: f.handleId },
      { kind: "click", source: source(), attachedAt: "2026-01-02" },
      { kind: "click", source: source(), eventId: f.key("event") },
      { kind: "code" },
      { kind: "code", eventId: f.key("later-event"), source: source() },
      { kind: "code", eventId: f.key("later-event"), ...attached },
      { kind: "recorded" },
      { kind: "recorded", principal: "user:support", eventId: f.key("event") },
      { kind: "unknown", principal: "user:support" },
    ])
      await expect(touch(f, columns)).rejects.toMatchObject({
        code: "23514",
        constraint_name: "touch_kind_check",
      });
    await expect(
      touch(f, { kind: "recorded", principal: "robot:x" }),
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "touch_principal_check",
    });
  });

  it("refuses a second code touch for one Event", async () => {
    const f = await attributionFixture();
    const otherReferrer = await participant(f.projectId);
    const otherEnrollment = f.key("other-enrollment");
    const otherCode = f.key("other-code");
    await sql`INSERT INTO program_enrollment (id,project_id,participant_id,program_id,starts_at) VALUES (${otherEnrollment},${f.projectId},${otherReferrer},${f.programId},'2026-01-01')`;
    await sql`INSERT INTO referral_code (id,project_id,code,participant_id,program_id) VALUES (${otherCode},${f.projectId},${f.key("other-public-code")},${otherReferrer},${f.programId})`;
    const codeTouch = (refCodeId: string, owner: string, enrollment: string) =>
      sql`INSERT INTO touch (id,project_id,kind,ref_code_id,enrollment_id,participant_id,program_id,event_id,occurred_at)
        VALUES (${f.key(`touch-${++sequence}`)},${f.projectId},'code',${refCodeId},${enrollment},${owner},${f.programId},${f.key("event")},'2026-01-02')`;
    await codeTouch(f.key("code"), f.referrerId, f.enrollmentId);
    // An Event carries at most one referral code (refCode): the same code or
    // another one.
    for (const [refCodeId, owner, enrollment] of [
      [f.key("code"), f.referrerId, f.enrollmentId],
      [otherCode, otherReferrer, otherEnrollment],
    ] as const)
      await expect(
        codeTouch(refCodeId, owner, enrollment),
      ).rejects.toMatchObject({
        code: "23505",
        constraint_name: "touch_ref_code_event_unique",
      });
    // Another Event carries its own code.
    await touch(f, { kind: "code", eventId: f.key("later-event") });
  });

  it("attaches a click to one open handle once and keeps every touch", async () => {
    const f = await attributionFixture();
    const open = f.key("open-handle");
    await handle(open, f.projectId, null);
    const loose = await click(f);
    const attach = (id: string, handleId: string | null) =>
      sql`UPDATE touch SET handle_id = ${handleId}, attached_at = ${handleId === null ? null : "2026-01-02"} WHERE id = ${id}`;
    await attach(loose, open);
    for (const change of [
      () => attach(loose, f.handleId),
      () => attach(loose, null),
      () =>
        sql`UPDATE touch SET occurred_at = '2026-02-01' WHERE id = ${f.touchId}`,
      () => sql`DELETE FROM touch WHERE id = ${f.touchId}`,
    ])
      await expect(change()).rejects.toMatchObject({ code: "23514" });
    // The identification closes the handle: no click joins it after that.
    await identify(f, open, { participantId: f.refereeId });
    const late = await click(f);
    const closed = {
      code: "23514",
      message: expect.stringContaining("identified handle") as unknown,
    };
    await expect(attach(late, open)).rejects.toMatchObject(closed);
    await expect(
      touch(f, {
        kind: "click",
        source: `late-${++sequence}`,
        handleId: open,
        attachedAt: "2026-01-02",
      }),
    ).rejects.toMatchObject(closed);
    await expect(
      sql`UPDATE attribution_policy_version SET change_note = 'rewrite' WHERE id = ${f.policyId}`,
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("serializes an attach and an identification of one handle on the handle row", async () => {
    const f = await attributionFixture();
    const otherConnection = startedCluster().connect("schema");
    const attach = (
      client: postgres.Sql | postgres.TransactionSql,
      touchId: string,
      handleId: string,
    ) =>
      client`UPDATE touch SET handle_id = ${handleId}, attached_at = '2026-01-02' WHERE id = ${touchId}`;
    // An attach that waits for an identification sees it and is refused.
    const closing = f.key("closing-handle");
    await handle(closing, f.projectId, null);
    const late = await click(f);
    let refused: Promise<unknown> | undefined;
    await sql.begin(async (tx) => {
      await identify(f, closing, { participantId: f.refereeId }, undefined, tx);
      refused = attach(otherConnection, late, closing).then(
        () => undefined,
        (error: unknown) => error,
      );
      await lockWaiter();
    });
    expect(await refused).toMatchObject({
      code: "23514",
      message: expect.stringContaining("identified handle") as unknown,
    });
    // An identification waits for an attach in progress, which commits first.
    const open = f.key("attaching-handle");
    await handle(open, f.projectId, null);
    const early = await click(f);
    let identified: Promise<unknown> | undefined;
    await sql.begin(async (tx) => {
      await attach(tx, early, open);
      // A postgres.js query runs when it is awaited or chained.
      identified = identify(
        f,
        open,
        { participantId: f.refereeId },
        undefined,
        otherConnection,
      ).then(() => undefined);
      await lockWaiter();
    });
    await identified;
    const [row] = await sql<{ handleId: string }[]>`
      SELECT handle_id AS "handleId" FROM touch WHERE id = ${early}`;
    expect(row?.handleId).toBe(open);
  });

  it("links a new handle to the closed handle that it replaces, and keeps each handle", async () => {
    const f = await attributionFixture();
    await handle(f.key("next-handle"), f.projectId, f.handleId);
    await expect(
      handle(f.key("self-handle"), f.projectId, f.key("self-handle")),
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "handle_replaces_check",
    });
    await expect(
      handle(f.key("foreign-handle"), await project(), f.handleId),
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "handle_replaces_fk",
    });
    for (const change of [
      sql`UPDATE handle SET kind = 'changed' WHERE id = ${f.handleId}`,
      sql`DELETE FROM handle WHERE id = ${f.key("next-handle")}`,
    ])
      await expect(change).rejects.toMatchObject({ code: "23514" });
  });

  it("identifies a handle once, to a participant or a reference, no later than its receipt", async () => {
    const f = await attributionFixture();
    const referenceId = f.key("reference");
    await sql`INSERT INTO reference (id,project_id,key,expires_at) VALUES (${referenceId},${f.projectId},'magic-link-digest',now() + interval '1 day')`;
    for (const target of [{ participantId: f.refereeId, referenceId }, {}])
      await expect(identify(f, f.handleId, target)).rejects.toMatchObject({
        code: "23514",
        constraint_name: "identification_target_check",
      });
    await expect(
      identify(f, f.handleId, { participantId: f.refereeId }, "2999-01-01"),
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "identification_time_check",
    });
    const stranger = await participant(await project());
    await expect(
      identify(f, f.handleId, { participantId: stranger }),
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "identification_participant_fk",
    });
    await identify(f, f.handleId, { participantId: f.refereeId });
    await expect(
      identify(f, f.handleId, { participantId: f.referrerId }),
    ).rejects.toMatchObject({
      code: "23505",
      constraint_name: "identification_handle_unique",
    });
    // A flow that starts before the account exists identifies to its reference.
    const other = f.key("other-handle");
    await handle(other, f.projectId, null);
    await identify(f, other, { referenceId });
    for (const change of [
      sql`UPDATE identification SET identified_at = '2026-01-01' WHERE handle_id = ${f.handleId}`,
      sql`DELETE FROM identification WHERE handle_id = ${other}`,
    ])
      await expect(change).rejects.toMatchObject({ code: "23514" });
  });

  it("resolves a reference once, before it expires, and never uses its key again", async () => {
    const f = await attributionFixture();
    const reference = (
      id: string,
      key: string,
      expiresAt = "2999-01-01",
      projectId = f.projectId,
    ) =>
      sql`INSERT INTO reference (id,project_id,key,created_at,expires_at) VALUES (${id},${projectId},${key},'2026-01-01',${expiresAt})`;
    const live = f.key("live-reference");
    await reference(live, "digest-1");
    await expect(
      reference(f.key("same-key"), "digest-1"),
    ).rejects.toMatchObject({
      code: "23505",
      constraint_name: "reference_key_unique",
    });
    await reference(
      f.key("other-project"),
      "digest-1",
      undefined,
      await project(),
    );
    for (const [key, expiresAt, constraint] of [
      [" ", "2999-01-01", "reference_key_check"],
      ["x".repeat(513), "2999-01-01", "reference_key_check"],
      ["digest-2", "2026-01-01", "reference_expiry_check"],
    ] as const)
      await expect(
        reference(f.key(`bad-reference-${++sequence}`), key, expiresAt),
      ).rejects.toMatchObject({ code: "23514", constraint_name: constraint });
    const resolve = (
      id: string,
      participantId: string | null,
      resolvedAt: string | null,
    ) =>
      sql`UPDATE reference SET participant_id = ${participantId}, resolved_at = ${resolvedAt} WHERE id = ${id}`;
    await expect(resolve(live, f.refereeId, null)).rejects.toMatchObject({
      code: "23514",
      constraint_name: "reference_resolution_check",
    });
    const expired = f.key("expired-reference");
    await reference(expired, "digest-3", "2026-01-02");
    for (const change of [
      () => resolve(expired, f.refereeId, "2026-01-03"),
      () => sql`UPDATE reference SET key = 'digest-4' WHERE id = ${expired}`,
    ])
      await expect(change()).rejects.toMatchObject({ code: "23514" });
    await resolve(live, f.refereeId, "2026-01-03");
    for (const change of [
      () => resolve(live, f.referrerId, "2026-01-04"),
      () => sql`DELETE FROM reference WHERE id = ${live}`,
    ])
      await expect(change()).rejects.toMatchObject({ code: "23514" });
  });

  it("keeps one signup for each participant", async () => {
    const f = await attributionFixture();
    const event = (name: string, participantId: string, type: string) =>
      sql`INSERT INTO event (id,project_id,participant_id,type,source_namespace_id,source_event_id,occurred_at,normalized_facts,facts_hash,processing_reason,qualifying)
        VALUES (${f.key(name)},${f.projectId},${participantId},${type},${f.namespaceId},${name},'2026-01-04','{}','hash','awaiting_attribution',false)`;
    await expect(
      event("second-signup", f.refereeId, "signup"),
    ).rejects.toMatchObject({
      code: "23505",
      constraint_name: "event_signup_unique",
    });
    await event("second-purchase", f.refereeId, "purchase");
    await event("referrer-signup", f.referrerId, "signup");
  });

  it("keeps the arrival qualification of an accepted fact", async () => {
    const f = await attributionFixture();
    await expect(
      sql`UPDATE event SET qualifying = NOT qualifying WHERE id = ${f.key("event")}`,
    ).rejects.toMatchObject({ code: "23514" });
  });
});

describe("finalized decision guards", () => {
  it("fills Acquisition only with its own Event result and prevents replacement", async () => {
    const f = await attributionFixture();
    for (const name of ["event", "later-event"]) {
      await sql`INSERT INTO conversion_attribution (id,project_id,event_id,participant_id,outcome,policy_version_id,method,reason,inputs) VALUES (${f.key(`attribution-${name}`)},${f.projectId},${f.key(name)},${f.refereeId},'unattributed',${f.policyId},'direct','empty','{}')`;
    }
    await sql`INSERT INTO acquisition (id,project_id,participant_id,event_id) VALUES (${f.key("acquisition")},${f.projectId},${f.refereeId},${f.key("event")})`;
    await expect(
      sql`UPDATE acquisition SET conversion_attribution_id = ${f.key("attribution-later-event")} WHERE id = ${f.key("acquisition")}`,
    ).rejects.toMatchObject({ code: "23503" });
    await sql`UPDATE acquisition SET conversion_attribution_id = ${f.key("attribution-event")} WHERE id = ${f.key("acquisition")}`;
    await expect(
      sql`UPDATE acquisition SET conversion_attribution_id = NULL WHERE id = ${f.key("acquisition")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`UPDATE acquisition SET event_id = ${f.key("later-event")} WHERE id = ${f.key("acquisition")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`UPDATE conversion_attribution SET reason = 'rewrite' WHERE id = ${f.key("attribution-event")}`,
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("requires a canonical commencement and freezes finalized Subscription origin", async () => {
    const f = await attributionFixture();
    const subscriptionId = f.key("subscription");
    await sql`INSERT INTO subscription (id,project_id,source_namespace_id,participant_id,external_subscription_id) VALUES (${subscriptionId},${f.projectId},${f.namespaceId},${f.refereeId},'external-sub')`;
    for (const kind of ["subscription.started", "subscription.paused"]) {
      await sql`INSERT INTO subscription_fact (id,project_id,participant_id,subscription_id,source_namespace_id,source_fact_id,kind,commencement_phase,occurred_at,normalized_facts,facts_hash,processing_reason,qualifying)
        VALUES (${f.key(kind)},${f.projectId},${f.refereeId},${subscriptionId},${f.namespaceId},${kind},${kind},${kind === "subscription.started" ? "trial" : null},'2026-01-03','{}','hash','awaiting_attribution',false)`;
    }
    await expect(
      sql`UPDATE subscription SET origin_state = 'unattributed',start_fact_id = ${f.key("subscription.paused")},commenced_at = '2026-01-03',origin_policy_version_id = ${f.policyId},origin_reason = 'empty',origin_inputs = '{}' WHERE id = ${subscriptionId}`,
    ).rejects.toMatchObject({ code: "23503" });
    await sql`UPDATE subscription SET origin_state = 'unattributed',start_fact_id = ${f.key("subscription.started")},commenced_at = '2026-01-03',origin_policy_version_id = ${f.policyId},origin_reason = 'empty',origin_inputs = '{}' WHERE id = ${subscriptionId}`;
    await expect(
      sql`UPDATE subscription SET origin_reason = 'rewrite' WHERE id = ${subscriptionId}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`DELETE FROM subscription WHERE id = ${subscriptionId}`,
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("permits a missing policy version only for an unattributed decision or origin", async () => {
    // The referral binds at 2026-01-03; a fact before the first policy has no
    // policy version.
    const f = await rewardFixture();
    await expect(
      sql`INSERT INTO conversion_attribution (id,project_id,event_id,participant_id,outcome,referral_id,program_id,referrer_participant_id,enrollment_id,method,reason,inputs)
        VALUES (${f.key("attributed-no-policy")},${f.projectId},${f.key("later-event")},${f.refereeId},'attributed',${f.key("referral")},${f.programId},${f.referrerId},${f.enrollmentId},'preserved_referral','recorded_lead_preserved','{}')`,
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "conversion_attribution_policy_check",
    });
    await sql`INSERT INTO conversion_attribution (id,project_id,event_id,participant_id,outcome,method,reason,inputs)
      VALUES (${f.key("unattributed-no-policy")},${f.projectId},${f.key("later-event")},${f.refereeId},'unattributed','policy_lookup','predates_attribution_policy','{}')`;

    const subscriptionId = f.key("subscription");
    await sql`INSERT INTO subscription (id,project_id,source_namespace_id,participant_id,external_subscription_id) VALUES (${subscriptionId},${f.projectId},${f.namespaceId},${f.refereeId},'external-sub')`;
    await sql`INSERT INTO subscription_fact (id,project_id,participant_id,subscription_id,source_namespace_id,source_fact_id,kind,commencement_phase,occurred_at,normalized_facts,facts_hash,processing_reason,qualifying)
      VALUES (${f.key("start")},${f.projectId},${f.refereeId},${subscriptionId},${f.namespaceId},'start','subscription.started','active','2026-01-03','{}','hash','awaiting_attribution',false)`;
    const origin = (
      state: "attributed" | "unattributed",
      referralId: string | null,
    ) =>
      sql`UPDATE subscription SET origin_state = ${state},start_fact_id = ${f.key("start")},commenced_at = '2026-01-03',origin_referral_id = ${referralId},origin_reason = 'test',origin_inputs = '{}' WHERE id = ${subscriptionId}`;
    await expect(origin("attributed", f.key("referral"))).rejects.toMatchObject(
      {
        code: "23514",
        constraint_name: "subscription_origin_check",
      },
    );
    await origin("unattributed", null);
  });
});

type AttributionFixture = Awaited<ReturnType<typeof attributionFixture>>;

/** A purchase Event of the participant, which can bind a Referral. */
async function bindingEvent(
  f: AttributionFixture,
  name: string,
  participantId: string,
) {
  await sql`INSERT INTO event (id,project_id,participant_id,type,source_namespace_id,source_event_id,occurred_at,normalized_facts,facts_hash,processing_reason,qualifying)
    VALUES (${f.key(name)},${f.projectId},${participantId},'purchase',${f.namespaceId},${name},'2026-01-03','{}','hash','awaiting_attribution',false)`;
}

/** A new click of the fixture code, on no handle. A touch makes one Referral. */
async function click(f: AttributionFixture) {
  const id = f.key(`click-${++sequence}`);
  await sql`INSERT INTO touch (id,project_id,kind,ref_code_id,enrollment_id,participant_id,program_id,source_key,handoff_digest,occurred_at)
    VALUES (${id},${f.projectId},'click',${f.key("code")},${f.enrollmentId},${f.referrerId},${f.programId},${id},${id},'2026-01-02')`;
  return id;
}

/** A Referral of a new click, bound by the Event of bindingEvent with the same name. */
async function bindReferral(
  f: AttributionFixture,
  name: string,
  referrerId: string,
  refereeId: string,
) {
  const touchId = await click(f);
  return sql`INSERT INTO referral (id,project_id,referee_participant_id,referrer_participant_id,enrollment_id,program_id,touch_id,touch_kind,binding_event_id,binding_occurred_at,policy_version_id)
    VALUES (${f.key(`${name}-referral-${++sequence}`)},${f.projectId},${refereeId},${referrerId},${f.enrollmentId},${f.programId},${touchId},'click',${f.key(name)},'2026-01-03',${f.policyId})`;
}

/** A Subscription of the participant with one fact of `kind`. */
async function subscriptionWithFact(
  f: AttributionFixture,
  name: string,
  participantId: string,
  kind = "subscription.started",
) {
  const subscriptionId = f.key(`${name}-subscription`);
  await sql`INSERT INTO subscription (id,project_id,source_namespace_id,participant_id,external_subscription_id) VALUES (${subscriptionId},${f.projectId},${f.namespaceId},${participantId},${name})`;
  await sql`INSERT INTO subscription_fact (id,project_id,participant_id,subscription_id,source_namespace_id,source_fact_id,kind,commencement_phase,occurred_at,normalized_facts,facts_hash,processing_reason,qualifying)
    VALUES (${f.key(name)},${f.projectId},${participantId},${subscriptionId},${f.namespaceId},${name},${kind},${kind === "subscription.started" ? "trial" : null},'2026-01-03','{}','hash','awaiting_attribution',false)`;
  return subscriptionId;
}

/**
 * A Referral of the referee from a new click, bound by the Event `event`,
 * the Subscription fact `fact`, both, or neither.
 */
async function bindTarget(
  f: AttributionFixture,
  refereeId: string,
  target: { event?: string; fact?: string },
) {
  const touchId = await click(f);
  return sql<
    { id: string }[]
  >`INSERT INTO referral (id,project_id,referee_participant_id,referrer_participant_id,enrollment_id,program_id,touch_id,touch_kind,binding_event_id,binding_subscription_fact_id,binding_occurred_at,policy_version_id)
    VALUES (${f.key(`target-referral-${++sequence}`)},${f.projectId},${refereeId},${f.referrerId},${f.enrollmentId},${f.programId},${touchId},'click',${target.event ?? null},${target.fact ?? null},'2026-01-03',${f.policyId})
    RETURNING id`;
}

/** Runs `work` in a transaction that always rolls back. */
async function rolledBack(
  work: (tx: postgres.TransactionSql) => Promise<void>,
) {
  const rollback = new Error("roll back");
  await expect(
    sql.begin(async (tx) => {
      await work(tx);
      throw rollback;
    }),
  ).rejects.toBe(rollback);
}

/** Waits until a session of the test cluster waits for a lock. */
async function lockWaiter() {
  for (let attempt = 0; attempt < 250; attempt += 1) {
    const [row] = await sql<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_locks WHERE NOT granted`;
    if (row && row.waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("No session waits for a lock.");
}

describe("referral", () => {
  it("rejects a Referral whose referrer is its referee", async () => {
    const f = await attributionFixture();
    // The code owner's own Event selects its own touch.
    await bindingEvent(f, "self", f.referrerId);
    await expect(
      bindReferral(f, "self", f.referrerId, f.referrerId),
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "referral_parties_check",
    });
  });

  it("keeps one Referral for each referee and allows many for each referrer", async () => {
    const f = await rewardFixture();
    await bindingEvent(f, "second-lead", f.refereeId);
    await expect(
      bindReferral(f, "second-lead", f.referrerId, f.refereeId),
    ).rejects.toMatchObject({
      code: "23505",
      constraint_name: "referral_referee_unique",
    });
    for (const kind of ["individual", "group"]) {
      const referee = await participant(f.projectId, { kind });
      await bindingEvent(f, `lead-${referee}`, referee);
      await bindReferral(f, `lead-${referee}`, f.referrerId, referee);
    }
    const [count] = await sql`SELECT count(*)::int AS total FROM referral
      WHERE project_id = ${f.projectId} AND referrer_participant_id = ${f.referrerId}`;
    expect(count?.total).toBe(3);
  });

  it("requires the enrollee as the referrer and the participant of the binding Event as the referee", async () => {
    const f = await attributionFixture();
    const stranger = await participant(f.projectId);
    await bindingEvent(f, "lead", f.refereeId);
    await expect(
      bindReferral(f, "lead", stranger, f.refereeId),
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "referral_enrollment_fk",
    });
    await expect(
      bindReferral(f, "lead", f.referrerId, stranger),
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "referral_event_fk",
    });
    await bindReferral(f, "lead", f.referrerId, f.refereeId);
  });

  it("binds a Referral to one target: a signup Event or a Subscription commencement of the referee", async () => {
    const f = await attributionFixture();
    const stranger = await participant(f.projectId, { kind: "group" });
    await subscriptionWithFact(f, "start", f.refereeId);
    // The referee must be the participant of the binding Subscription fact.
    await expect(
      bindTarget(f, stranger, { fact: f.key("start") }),
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "referral_fact_fk",
    });
    for (const target of [{}, { event: f.key("event"), fact: f.key("start") }])
      await expect(bindTarget(f, f.refereeId, target)).rejects.toMatchObject({
        code: "23514",
        constraint_name: "referral_binding_check",
      });
    // Only a commencement binds a Referral.
    const other = await participant(f.projectId, { kind: "group" });
    await subscriptionWithFact(f, "paused", other, "subscription.paused");
    await expect(
      bindTarget(f, other, { fact: f.key("paused") }),
    ).rejects.toMatchObject({
      code: "23514",
      message: expect.stringContaining(
        "requires Subscription commencement",
      ) as unknown,
    });
    await bindTarget(f, f.refereeId, { fact: f.key("start") });
  });

  it("gives a Subscription origin only the Referral of its own participant", async () => {
    const f = await attributionFixture();
    const other = await participant(f.projectId, { kind: "group" });
    await subscriptionWithFact(f, "start", f.refereeId);
    const [referral] = await bindTarget(f, f.refereeId, {
      fact: f.key("start"),
    });
    const subscriptionId = await subscriptionWithFact(f, "other-start", other);
    const origin = (tx: postgres.Sql | postgres.TransactionSql) =>
      tx`UPDATE subscription SET origin_state = 'attributed',start_fact_id = ${f.key("other-start")},commenced_at = '2026-01-03',origin_referral_id = ${referral?.id ?? null},origin_policy_version_id = ${f.policyId},origin_reason = 'test',origin_inputs = '{}' WHERE id = ${subscriptionId}`;
    // The origin guard refuses it first.
    await expect(origin(sql)).rejects.toMatchObject({
      code: "23514",
      message: expect.stringContaining(
        "requires a Referral effective at commencement",
      ) as unknown,
    });
    // Without the guard, the foreign key refuses it too.
    await rolledBack(async (tx) => {
      await tx`ALTER TABLE subscription DISABLE TRIGGER subscription_origin_guard`;
      await expect(tx.savepoint((sp) => origin(sp))).rejects.toMatchObject({
        code: "23503",
        constraint_name: "subscription_origin_referral_fk",
      });
    });
  });

  it("makes one Referral of a touch, pins its touch kind, and allows no binding fact only for a recorded touch", async () => {
    const f = await attributionFixture();
    const referral = (
      refereeId: string,
      touchId: string,
      touchKind: string,
      eventId: string | null,
    ) =>
      sql`INSERT INTO referral (id,project_id,referee_participant_id,referrer_participant_id,enrollment_id,program_id,touch_id,touch_kind,binding_event_id,binding_occurred_at,policy_version_id)
        VALUES (${f.key(`touch-referral-${++sequence}`)},${f.projectId},${refereeId},${f.referrerId},${f.enrollmentId},${f.programId},${touchId},${touchKind},${eventId},'2026-01-03',${f.policyId})`;
    // The touch kind must be the kind of the touch.
    await expect(
      referral(f.refereeId, f.touchId, "code", f.key("event")),
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "referral_touch_fk",
    });
    // Only a recorded referral has no binding fact.
    await expect(
      referral(f.refereeId, f.touchId, "click", null),
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "referral_binding_check",
    });
    await referral(f.refereeId, f.touchId, "click", f.key("event"));
    const other = await participant(f.projectId, { kind: "group" });
    await bindingEvent(f, "other-lead", other);
    await expect(
      referral(other, f.touchId, "click", f.key("other-lead")),
    ).rejects.toMatchObject({
      code: "23505",
      constraint_name: "referral_touch_unique",
    });
    const recorded = f.key("recorded-touch");
    await sql`INSERT INTO touch (id,project_id,kind,ref_code_id,enrollment_id,participant_id,program_id,principal)
      VALUES (${recorded},${f.projectId},'recorded',${f.key("code")},${f.enrollmentId},${f.referrerId},${f.programId},'user:support')`;
    await referral(other, recorded, "recorded", null);
  });
});

describe("fact actor", () => {
  it("names an actor of the same Project on Events and Subscription facts", async () => {
    const f = await attributionFixture();
    const actor = await participant(f.projectId);
    const foreign = await participant(await project());
    const event = (name: string, actorId: string) =>
      sql`INSERT INTO event (id,project_id,participant_id,actor_participant_id,type,source_namespace_id,source_event_id,occurred_at,normalized_facts,facts_hash,processing_reason,qualifying)
        VALUES (${f.key(name)},${f.projectId},${f.refereeId},${actorId},'purchase',${f.namespaceId},${name},'2026-01-03','{}','hash','awaiting_attribution',false)`;
    await expect(event("foreign-actor", foreign)).rejects.toMatchObject({
      code: "23503",
      constraint_name: "event_actor_fk",
    });
    await event("actor", actor);
    // An individual can act for itself.
    await event("own-actor", f.refereeId);
    const subscriptionId = f.key("subscription");
    await sql`INSERT INTO subscription (id,project_id,source_namespace_id,participant_id,external_subscription_id) VALUES (${subscriptionId},${f.projectId},${f.namespaceId},${f.refereeId},'external-sub')`;
    const fact = (name: string, actorId: string) =>
      sql`INSERT INTO subscription_fact (id,project_id,participant_id,actor_participant_id,subscription_id,source_namespace_id,source_fact_id,kind,occurred_at,normalized_facts,facts_hash,processing_reason,qualifying)
        VALUES (${f.key(name)},${f.projectId},${f.refereeId},${actorId},${subscriptionId},${f.namespaceId},${name},'subscription.paused','2026-01-03','{}','hash','awaiting_attribution',false)`;
    await expect(fact("foreign-fact-actor", foreign)).rejects.toMatchObject({
      code: "23503",
      constraint_name: "subscription_fact_actor_fk",
    });
    await fact("fact-actor", actor);
  });
});

async function rewardFixture() {
  const f = await attributionFixture();
  // A loyalty Program beside the referral Program.
  await sql`INSERT INTO program (id, project_id, kind, name, status) VALUES (${f.key("loyalty")}, ${f.projectId}, 'loyalty', 'Points', 'active')`;
  await sql`INSERT INTO referral (id,project_id,referee_participant_id,referrer_participant_id,enrollment_id,program_id,touch_id,touch_kind,binding_event_id,binding_occurred_at,policy_version_id)
    VALUES (${f.key("referral")},${f.projectId},${f.refereeId},${f.referrerId},${f.enrollmentId},${f.programId},${f.touchId},'click',${f.key("event")},'2026-01-03',${f.policyId})`;
  await sql`INSERT INTO conversion_attribution (id,project_id,event_id,participant_id,outcome,referral_id,program_id,referrer_participant_id,enrollment_id,policy_version_id,method,reason,inputs)
    VALUES (${f.key("decision")},${f.projectId},${f.key("event")},${f.refereeId},'attributed',${f.key("referral")},${f.programId},${f.referrerId},${f.enrollmentId},${f.policyId},'direct','touch','{}')`;
  await sql`INSERT INTO benefit_rule (id,project_id,program_id,event_type,beneficiary_role,purpose,name,initial_effective_at)
    VALUES (${f.key("rule")},${f.projectId},${f.programId},'signup','referrer','primary','Signup reward','2026-01-01')`;
  await sql`INSERT INTO reward_terms_version (id,project_id,rule_id,program_id,beneficiary_role,benefit_kind,version,published_at,effective_at,enabled,calculation,fixed_amount_minor,currency,currency_exponent,duration_mode,author,change_note)
    VALUES (${f.key("terms")},${f.projectId},${f.key("rule")},${f.programId},'referrer','cash',1,'2026-01-01','2026-01-01',true,'fixed',100,'USD',2,'once','user:admin','Initial terms')`;
  await sql`INSERT INTO benefit_allowance (id,project_id,participant_id,program_id,rule_id,beneficiary_role)
    VALUES (${f.key("allowance")},${f.projectId},${f.refereeId},${f.programId},${f.key("rule")},'referrer')`;
  return f;
}

/** A subject rule of the loyalty Program of the reward fixture. */
function subjectRule(
  f: Awaited<ReturnType<typeof rewardFixture>>,
  eventType: string,
) {
  return sql`INSERT INTO benefit_rule (id,project_id,program_id,program_kind,event_type,beneficiary_role,purpose,name,initial_effective_at)
    VALUES (${f.key("subject-rule")},${f.projectId},${f.key("loyalty")},'loyalty',${eventType},'subject','primary','Subject reward','2026-01-01')`;
}

/** A paid, attributed Purchase with an earned Reward, one applied refund, and a delivery receipt. */
async function adjustedRewardFixture(benefitKind: "cash" | "credit" = "cash") {
  const f = await rewardFixture();
  const eventId = f.key("purchase-event");
  await sql`INSERT INTO event (id,project_id,participant_id,type,source_namespace_id,source_event_id,occurred_at,normalized_facts,facts_hash,processing_reason,qualifying)
    VALUES (${eventId},${f.projectId},${f.refereeId},'purchase',${f.namespaceId},'invoice-paid:invoice-1','2026-01-04','{}','hash','awaiting_attribution',false)`;
  await sql`INSERT INTO purchase (id,project_id,event_id,participant_id,source_namespace_id,resource_type,external_resource_id,paid_at,currency,currency_exponent,paid_amount_minor,tax_minor,commissionable_amount_minor)
    VALUES (${f.key("purchase")},${f.projectId},${eventId},${f.refereeId},${f.namespaceId},'invoice','invoice-1','2026-01-04','USD',2,1000,0,1000)`;
  await sql`INSERT INTO conversion_attribution (id,project_id,event_id,participant_id,outcome,referral_id,program_id,referrer_participant_id,enrollment_id,policy_version_id,method,reason,inputs)
    VALUES (${f.key("purchase-decision")},${f.projectId},${eventId},${f.refereeId},'attributed',${f.key("referral")},${f.programId},${f.referrerId},${f.enrollmentId},${f.policyId},'preserved_referral','recorded_lead_preserved','{}')`;
  await sql`INSERT INTO benefit_rule (id,project_id,program_id,event_type,beneficiary_role,purpose,name,initial_effective_at)
    VALUES (${f.key("purchase-rule")},${f.projectId},${f.programId},'purchase','referrer','primary','Sale reward','2026-01-01')`;
  await sql`INSERT INTO reward_terms_version (id,project_id,rule_id,program_id,beneficiary_role,benefit_kind,version,published_at,effective_at,enabled,calculation,fixed_amount_minor,currency,currency_exponent,duration_mode,author,change_note)
    VALUES (${f.key("purchase-terms")},${f.projectId},${f.key("purchase-rule")},${f.programId},'referrer',${benefitKind},1,'2026-01-01','2026-01-01',true,'fixed',100,'USD',2,'once','user:admin','Initial terms')`;
  await sql`INSERT INTO reward_evaluation (id,project_id,event_id,conversion_attribution_id,participant_id,program_id,rule_id,terms_version_id,beneficiary_role,outcome,reason,calculation_snapshot)
    VALUES (${f.key("purchase-evaluation")},${f.projectId},${eventId},${f.key("purchase-decision")},${f.refereeId},${f.programId},${f.key("purchase-rule")},${f.key("purchase-terms")},'referrer','earned','eligible','{}')`;
  await sql`INSERT INTO earned_reward (id,project_id,evaluation_id,participant_id,program_id,rule_id,terms_version_id,beneficiary_role,beneficiary_participant_id,purchase_id,benefit_kind,amount_minor,currency,currency_exponent)
    VALUES (${f.key("purchase-reward")},${f.projectId},${f.key("purchase-evaluation")},${f.refereeId},${f.programId},${f.key("purchase-rule")},${f.key("purchase-terms")},'referrer',${f.referrerId},${f.key("purchase")},${benefitKind},100,'USD',2)`;
  await sql`INSERT INTO purchase_adjustment (id,project_id,source_namespace_id,external_operation_id,resource_type,external_resource_id,purchase_id,application_sequence,processing_state,kind,occurred_at,currency,eligible_base_delta_minor,actor,reason,evidence,facts_hash)
    VALUES (${f.key("refund")},${f.projectId},${f.namespaceId},'refund','invoice','invoice-1',${f.key("purchase")},1,'complete','refund','2026-01-05','USD',-500,'api_key:billing','refund','{}','hash')`;
  await sql`INSERT INTO reward_adjustment (id,project_id,purchase_adjustment_id,reward_id,purchase_id,currency,signed_amount_minor,calculation_snapshot)
    VALUES (${f.key("reward-adjustment")},${f.projectId},${f.key("refund")},${f.key("purchase-reward")},${f.key("purchase")},'USD',-50,'{}')`;
  await sql`INSERT INTO intake_receipt (id,project_id,participant_id,source_namespace_id,source_delivery_id,payload_hash,event_id)
    VALUES (${f.key("receipt")},${f.projectId},${f.refereeId},${f.namespaceId},'delivery-1','hash',${eventId})`;
  return f;
}

describe("reward accounting invariants", () => {
  it("accepts zero terms, rejects inconsistent money shape, and freezes published versions", async () => {
    const f = await rewardFixture();
    await sql`INSERT INTO reward_terms_version (id,project_id,rule_id,program_id,beneficiary_role,benefit_kind,version,published_at,effective_at,enabled,calculation,fixed_amount_minor,currency,currency_exponent,duration_mode,author,change_note)
      VALUES (${f.key("zero-terms")},${f.projectId},${f.key("rule")},${f.programId},'referrer','cash',2,'2026-01-02','2026-01-02',true,'fixed',0,'USD',2,'once','user:admin','Zero amount')`;
    await expect(sql`INSERT INTO reward_terms_version (id,project_id,rule_id,program_id,beneficiary_role,benefit_kind,version,published_at,effective_at,enabled,calculation,fixed_amount_minor,currency,currency_exponent,rate_bps,duration_mode,author,change_note)
      VALUES (${f.key("invalid-terms")},${f.projectId},${f.key("rule")},${f.programId},'referrer','cash',3,'2026-01-03','2026-01-03',true,'percentage',100,'USD',2,500,'once','user:admin','Mixed shape')`).rejects.toMatchObject(
      { code: "23514" },
    );
    await expect(
      sql`UPDATE reward_terms_version SET fixed_amount_minor = 200 WHERE id = ${f.key("terms")}`,
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("preserves one allowance anchor and claim across reward versions", async () => {
    const f = await rewardFixture();
    await sql`UPDATE benefit_allowance SET anchor_state = 'finalized',anchor_event_id = ${f.key("event")},anchor_at = '2026-01-03',anchor_basis = 'event',anchor_evidence = '{}' WHERE id = ${f.key("allowance")}`;
    await sql`UPDATE benefit_allowance SET once_claim_event_id = ${f.key("event")} WHERE id = ${f.key("allowance")}`;
    await expect(
      sql`UPDATE benefit_allowance SET once_claim_event_id = NULL WHERE id = ${f.key("allowance")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`UPDATE benefit_allowance SET anchor_event_id = ${f.key("later-event")} WHERE id = ${f.key("allowance")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`INSERT INTO benefit_allowance (id,project_id,participant_id,program_id,rule_id,beneficiary_role) VALUES (${f.key("duplicate-allowance")},${f.projectId},${f.refereeId},${f.programId},${f.key("rule")},'referrer')`,
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("requires an earned evaluation and its exact attributed beneficiary", async () => {
    const f = await rewardFixture();
    await sql`INSERT INTO reward_evaluation (id,project_id,event_id,conversion_attribution_id,participant_id,program_id,rule_id,terms_version_id,beneficiary_role,allowance_id,outcome,reason,calculation_snapshot)
      VALUES (${f.key("evaluation")},${f.projectId},${f.key("event")},${f.key("decision")},${f.refereeId},${f.programId},${f.key("rule")},${f.key("terms")},'referrer',${f.key("allowance")},'earned','eligible','{}')`;
    const otherParticipant = await participant(f.projectId);
    const insertReward = (
      recipient: string,
    ) => sql`INSERT INTO earned_reward (id,project_id,evaluation_id,participant_id,program_id,rule_id,terms_version_id,allowance_id,beneficiary_role,beneficiary_participant_id,benefit_kind,amount_minor,currency,currency_exponent)
      VALUES (${f.key("reward")},${f.projectId},${f.key("evaluation")},${f.refereeId},${f.programId},${f.key("rule")},${f.key("terms")},${f.key("allowance")},'referrer',${recipient},'cash',100,'USD',2)`;
    await expect(insertReward(f.referrerId)).rejects.toMatchObject({
      code: "23514",
    });
    await sql`UPDATE benefit_allowance SET anchor_state = 'finalized',anchor_event_id = ${f.key("event")},anchor_at = '2026-01-03',anchor_basis = 'event',anchor_evidence = '{}' WHERE id = ${f.key("allowance")}`;
    // Neither another participant nor the referee is the referrer.
    for (const recipient of [otherParticipant, f.refereeId])
      await expect(insertReward(recipient)).rejects.toMatchObject({
        code: "23514",
        message: expect.stringContaining("credited source") as unknown,
      });
    await insertReward(f.referrerId);
    await expect(
      sql`UPDATE earned_reward SET amount_minor = 50 WHERE id = ${f.key("reward")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`DELETE FROM reward_evaluation WHERE id = ${f.key("evaluation")}`,
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("gives a referee Reward only to the participant of the Event", async () => {
    const f = await rewardFixture();
    await sql`INSERT INTO benefit_rule (id,project_id,program_id,event_type,beneficiary_role,purpose,name,initial_effective_at)
      VALUES (${f.key("referee-rule")},${f.projectId},${f.programId},'signup','referee','primary','Referee reward','2026-01-01')`;
    await sql`INSERT INTO reward_terms_version (id,project_id,rule_id,program_id,beneficiary_role,benefit_kind,version,published_at,effective_at,enabled,calculation,fixed_amount_minor,currency,currency_exponent,duration_mode,author,change_note)
      VALUES (${f.key("referee-terms")},${f.projectId},${f.key("referee-rule")},${f.programId},'referee','credit',1,'2026-01-01','2026-01-01',true,'fixed',100,'USD',2,'once','user:admin','Referee terms')`;
    await sql`INSERT INTO benefit_allowance (id,project_id,participant_id,program_id,rule_id,beneficiary_role,anchor_state,anchor_event_id,anchor_at,anchor_basis,anchor_evidence)
      VALUES (${f.key("referee-allowance")},${f.projectId},${f.refereeId},${f.programId},${f.key("referee-rule")},'referee','finalized',${f.key("event")},'2026-01-03','event','{}')`;
    await sql`INSERT INTO reward_evaluation (id,project_id,event_id,conversion_attribution_id,participant_id,program_id,rule_id,terms_version_id,beneficiary_role,allowance_id,outcome,reason,calculation_snapshot)
      VALUES (${f.key("referee-evaluation")},${f.projectId},${f.key("event")},${f.key("decision")},${f.refereeId},${f.programId},${f.key("referee-rule")},${f.key("referee-terms")},'referee',${f.key("referee-allowance")},'earned','eligible','{}')`;
    const insertReward = (recipient: string) =>
      sql`INSERT INTO earned_reward (id,project_id,evaluation_id,participant_id,program_id,rule_id,terms_version_id,allowance_id,beneficiary_role,beneficiary_participant_id,benefit_kind,amount_minor,currency,currency_exponent)
        VALUES (${f.key("referee-reward")},${f.projectId},${f.key("referee-evaluation")},${f.refereeId},${f.programId},${f.key("referee-rule")},${f.key("referee-terms")},${f.key("referee-allowance")},'referee',${recipient},'credit',100,'USD',2)`;
    await expect(insertReward(f.referrerId)).rejects.toMatchObject({
      code: "23514",
      constraint_name: "earned_reward_beneficiary_check",
    });
    await insertReward(f.refereeId);
  });

  it("gives an attributed decision only the referee and the referrer of its Referral", async () => {
    const f = await rewardFixture();
    const stranger = await participant(f.projectId, { kind: "group" });
    await sql`INSERT INTO event (id,project_id,participant_id,type,source_namespace_id,source_event_id,occurred_at,normalized_facts,facts_hash,processing_reason,qualifying)
      VALUES (${f.key("stranger-event")},${f.projectId},${stranger},'signup',${f.namespaceId},'stranger-event','2026-01-03','{}','hash','awaiting_attribution',false)`;
    const decide = (event: string, participantId: string, referrerId: string) =>
      sql`INSERT INTO conversion_attribution (id,project_id,event_id,participant_id,outcome,referral_id,program_id,referrer_participant_id,enrollment_id,policy_version_id,method,reason,inputs)
        VALUES (${f.key(`decision-${++sequence}`)},${f.projectId},${f.key(event)},${participantId},'attributed',${f.key("referral")},${f.programId},${referrerId},${f.enrollmentId},${f.policyId},'preserved_referral','recorded_lead_preserved','{}')`;
    for (const [event, participantId, referrerId] of [
      // Another referrer than the Referral's.
      ["later-event", f.refereeId, stranger],
      // The Event of another participant than the referee.
      ["stranger-event", stranger, f.referrerId],
    ] as const)
      await expect(
        decide(event, participantId, referrerId),
      ).rejects.toMatchObject({
        code: "23503",
        constraint_name: "conversion_attribution_referral_fk",
      });
    await decide("later-event", f.refereeId, f.referrerId);
  });

  // The role itself comes through earned_reward_terms_fk and
  // reward_terms_rule_fk from the rule, whose role the contracts validate.
  it("checks a referee beneficiary on the Reward row itself", async () => {
    const f = await rewardFixture();
    const insert = (
      tx: postgres.TransactionSql,
      role: string,
      recipient: string,
    ) =>
      tx`INSERT INTO earned_reward (id,project_id,evaluation_id,participant_id,program_id,rule_id,terms_version_id,beneficiary_role,beneficiary_participant_id,benefit_kind,amount_minor,currency,currency_exponent)
        VALUES (${f.key(`checked-reward-${++sequence}`)},${f.projectId},${f.key(`checked-evaluation-${sequence}`)},${f.refereeId},${f.programId},${f.key("rule")},${f.key("terms")},${role},${recipient},'credit',100,'USD',2)`;
    // Replica mode fires no trigger, so check_earned_reward does not refuse
    // the rows first, and the CHECK constraints still apply.
    await rolledBack(async (tx) => {
      await tx`SET LOCAL session_replication_role = replica`;
      // A referee Reward goes to the participant of the Event only.
      await expect(
        tx.savepoint((sp) => insert(sp, "referee", f.referrerId)),
      ).rejects.toMatchObject({
        code: "23514",
        constraint_name: "earned_reward_beneficiary_check",
      });
      await insert(tx, "referee", f.refereeId);
      await insert(tx, "referrer", f.referrerId);
    });
  });

  it("keeps referral allowances for referees and lets a subject allowance stand alone", async () => {
    const f = await rewardFixture();
    // The referrer is the referee of no Referral (a trigger checks it, not a
    // foreign key).
    for (const role of ["referrer", "referee"])
      await expect(
        sql`INSERT INTO benefit_allowance (id,project_id,participant_id,program_id,rule_id,beneficiary_role)
          VALUES (${f.key(`${role}-allowance`)},${f.projectId},${f.referrerId},${f.programId},${f.key("rule")},${role})`,
      ).rejects.toMatchObject({
        code: "23514",
        message: expect.stringContaining("referee of a Referral") as unknown,
      });
    await subjectRule(f, "custom_review");
    await sql`INSERT INTO benefit_allowance (id,project_id,participant_id,program_id,rule_id,beneficiary_role)
      VALUES (${f.key("subject-allowance")},${f.projectId},${f.referrerId},${f.key("loyalty")},${f.key("subject-rule")},'subject')`;
    // The participant must exist; the period key is part of the identity.
    await expect(
      sql`INSERT INTO benefit_allowance (id,project_id,participant_id,program_id,rule_id,beneficiary_role)
        VALUES (${f.key("ghost-allowance")},${f.projectId},'ghost',${f.key("loyalty")},${f.key("subject-rule")},'subject')`,
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "benefit_allowance_participant_fk",
    });
    await expect(
      sql`INSERT INTO benefit_allowance (id,project_id,participant_id,program_id,rule_id,beneficiary_role)
        VALUES (${f.key("duplicate-subject-allowance")},${f.projectId},${f.referrerId},${f.key("loyalty")},${f.key("subject-rule")},'subject')`,
    ).rejects.toMatchObject({
      code: "23505",
      constraint_name: "benefit_allowance_rule_role_unique",
    });
    await sql`INSERT INTO benefit_allowance (id,project_id,participant_id,program_id,rule_id,beneficiary_role,period_key)
      VALUES (${f.key("period-allowance")},${f.projectId},${f.referrerId},${f.key("loyalty")},${f.key("subject-rule")},'subject','2026')`;
  });

  it("ties the role of a rule to the kind of its Program", async () => {
    const f = await rewardFixture();
    const insert = (program: string, kind: string, role: string) =>
      sql`INSERT INTO benefit_rule (id,project_id,program_id,program_kind,event_type,beneficiary_role,purpose,name,initial_effective_at)
        VALUES (${f.key(`${kind}-${role}`)},${f.projectId},${program},${kind},'purchase',${role},'bonus','Pinned rule','2026-01-01')`;
    // The pinned kind must be the Program's kind.
    await expect(
      insert(f.programId, "loyalty", "subject"),
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "benefit_rule_program_kind_fk",
    });
    // A referral Program has no subject rule; a loyalty Program only subject
    // rules.
    await expect(
      insert(f.programId, "referral", "subject"),
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "benefit_rule_role_kind_check",
    });
    for (const role of ["referrer", "referee"])
      await expect(
        insert(f.key("loyalty"), "loyalty", role),
      ).rejects.toMatchObject({
        code: "23514",
        constraint_name: "benefit_rule_role_kind_check",
      });
    await insert(f.key("loyalty"), "loyalty", "subject");
    await insert(f.programId, "referral", "referee");
  });

  it("evaluates and pays a subject rule without a decision", async () => {
    const f = await rewardFixture();
    // A loyalty rule on a tenant-defined type, for the referrer, who is the
    // referee of no Referral.
    await subjectRule(f, "custom_review");
    await sql`INSERT INTO reward_terms_version (id,project_id,rule_id,program_id,beneficiary_role,benefit_kind,version,published_at,effective_at,enabled,calculation,fixed_amount_minor,currency,currency_exponent,duration_mode,author,change_note)
      VALUES (${f.key("subject-terms")},${f.projectId},${f.key("subject-rule")},${f.key("loyalty")},'subject','cash',1,'2026-01-01','2026-01-01',true,'fixed',100,'USD',2,'once','user:admin','Cash for the subject')`;
    for (const type of ["Review", "custom review", "a".repeat(65)])
      await expect(
        sql`INSERT INTO event (id,project_id,participant_id,type,source_namespace_id,source_event_id,occurred_at,normalized_facts,facts_hash,processing_reason,qualifying)
          VALUES (${f.key(`bad-${type.length}`)},${f.projectId},${f.referrerId},${type},${f.namespaceId},${`bad:${type}`},'2026-01-03','{}','hash','reward_evaluation_pending',false)`,
      ).rejects.toMatchObject({
        code: "23514",
        constraint_name: "event_type_check",
      });
    await sql`INSERT INTO event (id,project_id,participant_id,type,source_namespace_id,source_event_id,occurred_at,normalized_facts,facts_hash,processing_reason,qualifying)
      VALUES (${f.key("review")},${f.projectId},${f.referrerId},'custom_review',${f.namespaceId},'review:1','2026-01-03','{}','hash','reward_evaluation_pending',false)`;
    await sql`INSERT INTO benefit_allowance (id,project_id,participant_id,program_id,rule_id,beneficiary_role,anchor_state,anchor_event_id,anchor_at,anchor_basis,anchor_evidence)
      VALUES (${f.key("subject-allowance")},${f.projectId},${f.referrerId},${f.key("loyalty")},${f.key("subject-rule")},'subject','finalized',${f.key("review")},'2026-01-03','event','{}')`;
    const evaluate = (role: string, decision: string | null) =>
      sql`INSERT INTO reward_evaluation (id,project_id,event_id,conversion_attribution_id,participant_id,program_id,rule_id,terms_version_id,beneficiary_role,allowance_id,outcome,reason,calculation_snapshot)
        VALUES (${f.key(`evaluation-${role}-${decision}`)},${f.projectId},${f.key("review")},${decision},${f.referrerId},${f.key("loyalty")},${f.key("subject-rule")},${f.key("subject-terms")},${role},${f.key("subject-allowance")},'earned','qualified','{}')`;
    // A subject evaluation has no decision; only a subject evaluation may lack
    // one.
    await expect(evaluate("subject", f.key("decision"))).rejects.toMatchObject({
      code: "23514",
      constraint_name: "reward_evaluation_subject_check",
    });
    await expect(
      sql`INSERT INTO reward_evaluation (id,project_id,event_id,conversion_attribution_id,participant_id,program_id,rule_id,terms_version_id,beneficiary_role,outcome,reason,calculation_snapshot)
        VALUES (${f.key("referrer-without-decision")},${f.projectId},${f.key("event")},NULL,${f.refereeId},${f.programId},${f.key("rule")},${f.key("terms")},'referrer','no_reward','test','{}')`,
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "reward_evaluation_subject_check",
    });
    await evaluate("subject", null);
    const reward = (recipient: string) =>
      sql`INSERT INTO earned_reward (id,project_id,evaluation_id,participant_id,program_id,rule_id,terms_version_id,allowance_id,beneficiary_role,beneficiary_participant_id,benefit_kind,amount_minor,currency,currency_exponent)
        VALUES (${f.key(`subject-reward-${recipient}`)},${f.projectId},${f.key("evaluation-subject-null")},${f.referrerId},${f.key("loyalty")},${f.key("subject-rule")},${f.key("subject-terms")},${f.key("subject-allowance")},'subject',${recipient},'cash',100,'USD',2)`;
    // The subject Reward goes to the participant of the Event, and to nobody
    // else.
    await expect(reward(f.refereeId)).rejects.toMatchObject({
      code: "23514",
      constraint_name: "earned_reward_beneficiary_check",
    });
    await reward(f.referrerId);
  });

  it("rejects direct UPDATE and DELETE of Referrals, reward adjustments, and receipts", async () => {
    const f = await adjustedRewardFixture();
    await expect(
      sql`UPDATE referral SET selected_at = selected_at + interval '1 second' WHERE id = ${f.key("referral")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`DELETE FROM referral WHERE id = ${f.key("referral")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`UPDATE reward_adjustment SET signed_amount_minor = -100 WHERE id = ${f.key("reward-adjustment")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`DELETE FROM reward_adjustment WHERE id = ${f.key("reward-adjustment")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`UPDATE intake_receipt SET payload_hash = 'rewritten' WHERE id = ${f.key("receipt")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`DELETE FROM intake_receipt WHERE id = ${f.key("receipt")}`,
    ).rejects.toMatchObject({ code: "23514" });
    const [remaining] = await sql`SELECT
      (SELECT count(*)::int FROM referral WHERE id = ${f.key("referral")}) AS referrals,
      (SELECT signed_amount_minor::int FROM reward_adjustment WHERE id = ${f.key("reward-adjustment")}) AS adjustment,
      (SELECT payload_hash FROM intake_receipt WHERE id = ${f.key("receipt")}) AS receipt`;
    expect(remaining).toEqual({
      referrals: 1,
      adjustment: -50,
      receipt: "hash",
    });
  });

  it("retains unknown-purchase operations then binds an immutable application order", async () => {
    const f = await attributionFixture();
    for (const [name, currency, amount] of [
      ["refund", "USD", -100],
      ["currency-mismatch", "EUR", -100],
      ["tax-only", "USD", 0],
    ] as const) {
      await sql`INSERT INTO purchase_adjustment (id,project_id,source_namespace_id,external_operation_id,resource_type,external_resource_id,kind,occurred_at,currency,eligible_base_delta_minor,actor,reason,evidence,facts_hash,processing_reason)
        VALUES (${f.key(name)},${f.projectId},${f.namespaceId},${name},'invoice','invoice-1','refund','2026-01-04',${currency},${amount},'api_key:billing','refund','{}','hash','purchase_not_found')`;
    }
    await sql`INSERT INTO purchase_adjustment (id,project_id,source_namespace_id,external_operation_id,resource_type,external_resource_id,kind,occurred_at,currency,eligible_base_delta_minor,reverses_adjustment_id,actor,reason,evidence,facts_hash,processing_reason)
      VALUES (${f.key("restoration")},${f.projectId},${f.namespaceId},'restoration','invoice','invoice-1','restoration','2026-01-05','USD',50,${f.key("refund")},'api_key:billing','restoration','{}','hash','purchase_not_found')`;
    await expect(
      sql`UPDATE purchase_adjustment SET eligible_base_delta_minor = -200 WHERE id = ${f.key("refund")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await sql`INSERT INTO event (id,project_id,participant_id,type,source_namespace_id,source_event_id,occurred_at,normalized_facts,facts_hash,processing_reason,qualifying)
      VALUES (${f.key("purchase-event")},${f.projectId},${f.refereeId},'purchase',${f.namespaceId},'invoice-paid:invoice-1','2026-01-03','{}','hash','awaiting_attribution',false)`;
    await sql`INSERT INTO purchase (id,project_id,event_id,participant_id,source_namespace_id,resource_type,external_resource_id,paid_at,currency,currency_exponent,paid_amount_minor,tax_minor,commissionable_amount_minor)
      VALUES (${f.key("purchase")},${f.projectId},${f.key("purchase-event")},${f.refereeId},${f.namespaceId},'invoice','invoice-1','2026-01-03','USD',2,1000,0,1000)`;
    await expect(
      sql`UPDATE purchase_adjustment SET purchase_id = ${f.key("purchase")} WHERE id = ${f.key("currency-mismatch")}`,
    ).rejects.toMatchObject({ code: "23503" });
    await sql`UPDATE purchase_adjustment SET purchase_id = ${f.key("purchase")},processing_state = 'complete',processing_reason = NULL,application_sequence = 1 WHERE id = ${f.key("refund")}`;
    await expect(
      sql`UPDATE purchase_adjustment SET application_sequence = 2 WHERE id = ${f.key("refund")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`UPDATE purchase_adjustment SET purchase_id = NULL WHERE id = ${f.key("refund")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`DELETE FROM purchase_adjustment WHERE id = ${f.key("refund")}`,
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("keeps one primary rule per slot and freezes every rule column except its name", async () => {
    const f = await rewardFixture();
    const insertRule = (name: string, purpose: string, label = "Extra") =>
      sql`INSERT INTO benefit_rule (id,project_id,program_id,event_type,beneficiary_role,purpose,name,initial_effective_at)
        VALUES (${f.key(name)},${f.projectId},${f.programId},'signup','referrer',${purpose},${label},'2026-01-01')`;
    await expect(insertRule("second-primary", "primary")).rejects.toMatchObject(
      { code: "23505", constraint_name: "benefit_rule_primary_slot" },
    );
    await insertRule("bonus", "bonus");
    await insertRule("second-bonus", "bonus");
    await expect(insertRule("blank", "bonus", "  ")).rejects.toMatchObject({
      code: "23514",
      constraint_name: "benefit_rule_name_check",
    });
    const rule = f.key("rule");
    await sql`UPDATE benefit_rule SET name = 'Renamed', updated_at = now() WHERE id = ${rule}`;
    await expect(
      sql`UPDATE benefit_rule SET name = ' ' WHERE id = ${rule}`,
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "benefit_rule_name_check",
    });
    for (const change of [
      () => sql`UPDATE benefit_rule SET purpose = 'bonus' WHERE id = ${rule}`,
      () =>
        sql`UPDATE benefit_rule SET event_type = 'purchase' WHERE id = ${rule}`,
      () =>
        sql`UPDATE benefit_rule SET initial_effective_at = '2026-01-02' WHERE id = ${rule}`,
      () => sql`DELETE FROM benefit_rule WHERE id = ${f.key("second-bonus")}`,
    ])
      await expect(change()).rejects.toMatchObject({ code: "23514" });
    const [row] =
      await sql`SELECT name, purpose FROM benefit_rule WHERE id = ${rule}`;
    expect(row).toEqual({ name: "Renamed", purpose: "primary" });
  });

  it("starts terms at publication, keeps cash for the referrer role, and admits only the terms in effect", async () => {
    // The signup Event occurs at 2026-01-03; version 1 takes effect at
    // 2026-01-01.
    const f = await rewardFixture();
    const terms = (
      name: string,
      version: number,
      published: string,
      effective: string,
      rule = "rule",
      role = "referrer",
      kind = "cash",
    ) =>
      sql`INSERT INTO reward_terms_version (id,project_id,rule_id,program_id,beneficiary_role,benefit_kind,version,published_at,effective_at,enabled,calculation,fixed_amount_minor,currency,currency_exponent,duration_mode,author,change_note)
        VALUES (${f.key(name)},${f.projectId},${f.key(rule)},${f.programId},${role},${kind},${version},${published},${effective},true,'fixed',100,'USD',2,'once','user:admin','Terms')`;
    await expect(
      terms("scheduled", 2, "2026-01-02", "2026-01-05"),
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "reward_terms_publication_check",
    });
    await sql`INSERT INTO benefit_rule (id,project_id,program_id,event_type,beneficiary_role,purpose,name,initial_effective_at)
      VALUES (${f.key("referee-rule")},${f.projectId},${f.programId},'signup','referee','primary','Referee reward','2026-01-01')`;
    await expect(
      terms(
        "referee-cash",
        1,
        "2026-01-01",
        "2026-01-01",
        "referee-rule",
        "referee",
      ),
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "reward_terms_cash_referrer_check",
    });
    await terms(
      "referee-credit",
      1,
      "2026-01-01",
      "2026-01-01",
      "referee-rule",
      "referee",
      "credit",
    );
    // Cash pays a referrer or the subject of a loyalty Program.
    await subjectRule(f, "signup");
    await sql`INSERT INTO reward_terms_version (id,project_id,rule_id,program_id,beneficiary_role,benefit_kind,version,published_at,effective_at,enabled,calculation,fixed_amount_minor,currency,currency_exponent,duration_mode,author,change_note)
      VALUES (${f.key("subject-cash")},${f.projectId},${f.key("subject-rule")},${f.key("loyalty")},'subject','cash',1,'2026-01-01','2026-01-01',true,'fixed',100,'USD',2,'once','user:admin','Cash for the subject')`;
    await terms("second", 2, "2026-01-02", "2026-01-02");
    const evaluate = (name: string, termsId: string) =>
      sql`INSERT INTO reward_evaluation (id,project_id,event_id,conversion_attribution_id,participant_id,program_id,rule_id,terms_version_id,beneficiary_role,outcome,reason,calculation_snapshot)
        VALUES (${f.key(name)},${f.projectId},${f.key("event")},${f.key("decision")},${f.refereeId},${f.programId},${f.key("rule")},${termsId},'referrer','no_reward','test','{}')`;
    await expect(
      evaluate("superseded-evaluation", f.key("terms")),
    ).rejects.toMatchObject({ code: "23514" });
    await evaluate("current-evaluation", f.key("second"));
  });

  it("anchors a purchase only on a proof of the referee from the lower bound through the anchor", async () => {
    // The rule starts at 2026-01-01 and the referral binds at 2026-01-03, so
    // the lower bound is 2026-01-03. The attributed Purchase is paid
    // 2026-01-04.
    const f = await adjustedRewardFixture();
    await sql`INSERT INTO event (id,project_id,participant_id,type,source_namespace_id,source_event_id,occurred_at,normalized_facts,facts_hash,processing_reason,qualifying)
      VALUES (${f.key("early-event")},${f.projectId},${f.refereeId},'purchase',${f.namespaceId},'invoice-paid:early','2026-01-02','{}','hash','awaiting_attribution',false)`;
    for (const [name, from, through] of [
      ["late-start", "2026-01-04", "2026-01-05"],
      ["early-end", "2026-01-01", "2026-01-03T12:00:00Z"],
      ["complete", "2026-01-01", "2026-01-05"],
    ] as const)
      await sql`INSERT INTO paid_history_evidence (id,project_id,participant_id,source_namespace_id,source_evidence_id,covered_from,covered_through,purchase_keys,complete,source_snapshot,facts_hash)
        VALUES (${f.key(name)},${f.projectId},${f.refereeId},${f.namespaceId},${name},${from},${through},'[]',true,'{}','hash')`;
    const allowance = f.key("purchase-allowance");
    await sql`INSERT INTO benefit_allowance (id,project_id,participant_id,program_id,rule_id,beneficiary_role)
      VALUES (${allowance},${f.projectId},${f.refereeId},${f.programId},${f.key("purchase-rule")},'referrer')`;
    const anchor = (
      event: string,
      at: string,
      proof: string,
      target = allowance,
    ) =>
      sql`UPDATE benefit_allowance SET anchor_state = 'finalized',anchor_event_id = ${f.key(event)},anchor_at = ${at},anchor_basis = 'purchase',anchor_history_evidence_id = ${f.key(proof)},anchor_evidence = '{}' WHERE id = ${target}`;
    const lowerBoundFailure = {
      code: "23514",
      message: expect.stringContaining("lower bound") as unknown,
    };
    for (const [event, at, proof] of [
      ["purchase-event", "2026-01-04", "late-start"],
      ["purchase-event", "2026-01-04", "early-end"],
      ["early-event", "2026-01-02", "complete"],
    ] as const)
      await expect(anchor(event, at, proof)).rejects.toMatchObject(
        lowerBoundFailure,
      );
    await anchor("purchase-event", "2026-01-04", "complete");
    // A bonus rule that starts 12 hours after the binding moves the lower bound
    // to its own start. A proof that starts between the two times is usable.
    await sql`INSERT INTO benefit_rule (id,project_id,program_id,event_type,beneficiary_role,purpose,name,initial_effective_at)
      SELECT ${f.key("late-rule")},${f.projectId},${f.programId},'purchase','referrer','bonus','Late bonus',binding_occurred_at + interval '12 hours'
      FROM referral WHERE id = ${f.key("referral")}`;
    for (const [name, hours] of [
      ["after-binding", 6],
      ["after-rule-start", 18],
    ] as const)
      await sql`INSERT INTO paid_history_evidence (id,project_id,participant_id,source_namespace_id,source_evidence_id,covered_from,covered_through,purchase_keys,complete,source_snapshot,facts_hash)
        SELECT ${f.key(name)},${f.projectId},${f.refereeId},${f.namespaceId},${name},binding_occurred_at + make_interval(hours => ${hours}),'2026-01-05','[]',true,'{}','hash'
        FROM referral WHERE id = ${f.key("referral")}`;
    const lateAllowance = f.key("late-allowance");
    await sql`INSERT INTO benefit_allowance (id,project_id,participant_id,program_id,rule_id,beneficiary_role)
      VALUES (${lateAllowance},${f.projectId},${f.refereeId},${f.programId},${f.key("late-rule")},'referrer')`;
    await expect(
      anchor("purchase-event", "2026-01-04", "after-rule-start", lateAllowance),
    ).rejects.toMatchObject(lowerBoundFailure);
    await anchor(
      "purchase-event",
      "2026-01-04",
      "after-binding",
      lateAllowance,
    );
  });
});

/** A custom unit, a bonus custom rule, and its finalized allowance and earned evaluation. */
async function customRewardFixture() {
  const f = await rewardFixture();
  await sql`INSERT INTO custom_unit (id,project_id,key,name,name_plural)
    VALUES (${f.key("unit")},${f.projectId},'storage_mb','MB of storage','MB of storage')`;
  await sql`INSERT INTO benefit_rule (id,project_id,program_id,event_type,beneficiary_role,purpose,name,initial_effective_at)
    VALUES (${f.key("custom-rule")},${f.projectId},${f.programId},'signup','referrer','bonus','Storage','2026-01-01')`;
  await sql`INSERT INTO reward_terms_version (id,project_id,rule_id,program_id,beneficiary_role,benefit_kind,version,published_at,effective_at,enabled,calculation,custom_unit_id,quantity,max_rewards_per_beneficiary,duration_mode,author,change_note)
    VALUES (${f.key("custom-terms")},${f.projectId},${f.key("custom-rule")},${f.programId},'referrer','custom',1,'2026-01-01','2026-01-01',true,'fixed_quantity',${f.key("unit")},500,32,'once','user:admin','Storage')`;
  await sql`INSERT INTO benefit_allowance (id,project_id,participant_id,program_id,rule_id,beneficiary_role,anchor_state,anchor_event_id,anchor_at,anchor_basis,anchor_evidence)
    VALUES (${f.key("custom-allowance")},${f.projectId},${f.refereeId},${f.programId},${f.key("custom-rule")},'referrer','finalized',${f.key("event")},'2026-01-03','event','{}')`;
  await sql`INSERT INTO reward_evaluation (id,project_id,event_id,conversion_attribution_id,participant_id,program_id,rule_id,terms_version_id,beneficiary_role,allowance_id,outcome,reason,calculation_snapshot)
    VALUES (${f.key("custom-evaluation")},${f.projectId},${f.key("event")},${f.key("decision")},${f.refereeId},${f.programId},${f.key("custom-rule")},${f.key("custom-terms")},'referrer',${f.key("custom-allowance")},'earned','qualified','{}')`;
  const snapshot = {
    kind: "fixed_quantity",
    quantity: 500,
    customUnitId: f.key("unit"),
    unitKey: "storage_mb",
    unitName: "MB of storage",
    unitNamePlural: "MB of storage",
    validityDays: null,
  };
  const insertReward = (value: Record<string, unknown>) =>
    sql`INSERT INTO earned_reward (id,project_id,evaluation_id,participant_id,program_id,rule_id,terms_version_id,allowance_id,beneficiary_role,beneficiary_participant_id,benefit_kind,typed_benefit_snapshot)
      VALUES (${f.key("custom-reward")},${f.projectId},${f.key("custom-evaluation")},${f.refereeId},${f.programId},${f.key("custom-rule")},${f.key("custom-terms")},${f.key("custom-allowance")},'referrer',${f.referrerId},'custom',${JSON.stringify(value)}::jsonb)`;
  return { ...f, snapshot, insertReward };
}

describe("custom rewards", () => {
  it("keeps one key for each unit of a Project and fixes it once terms use it", async () => {
    const f = await customRewardFixture();
    for (const [key, name] of [
      ["Storage", "Storage"],
      ["9gb", "GB"],
      ["storage_gb", " "],
    ] as const)
      await expect(
        sql`INSERT INTO custom_unit (id,project_id,key,name,name_plural) VALUES (${f.key(`bad-${key}`)},${f.projectId},${key},${name},${name})`,
      ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`INSERT INTO custom_unit (id,project_id,key,name,name_plural) VALUES (${f.key("again")},${f.projectId},'storage_mb','MB','MB')`,
    ).rejects.toMatchObject({ code: "23505" });
    // Names are labels; the key is fixed once terms use the unit.
    await sql`UPDATE custom_unit SET name = 'MB of cloud storage' WHERE id = ${f.key("unit")}`;
    await expect(
      sql`UPDATE custom_unit SET key = 'storage_gb' WHERE id = ${f.key("unit")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`DELETE FROM custom_unit WHERE id = ${f.key("unit")}`,
    ).rejects.toMatchObject({ code: restrictViolation });
    // An unused unit can change its key.
    await sql`INSERT INTO custom_unit (id,project_id,key,name,name_plural) VALUES (${f.key("seat")},${f.projectId},'seat','seat','seats')`;
    await sql`UPDATE custom_unit SET key = 'seats' WHERE id = ${f.key("seat")}`;
  });

  it("gives custom terms a unit and a quantity, and only custom terms", async () => {
    const f = await customRewardFixture();
    let version = 1;
    const unit = f.key("unit");
    const terms = (
      kind: string,
      calculation: string,
      columns: Record<string, string | number | boolean>,
    ) => {
      version += 1;
      const row = {
        id: f.key(`terms-${version}`),
        project_id: f.projectId,
        rule_id: f.key("custom-rule"),
        program_id: f.programId,
        beneficiary_role: "referrer",
        benefit_kind: kind,
        version,
        published_at: `2026-01-0${version}`,
        effective_at: `2026-01-0${version}`,
        enabled: true,
        calculation,
        duration_mode: "once",
        author: "user:admin",
        change_note: "Terms",
        ...columns,
      };
      return sql`INSERT INTO reward_terms_version ${sql(row)}`;
    };
    const money = {
      fixed_amount_minor: 100,
      currency: "USD",
      currency_exponent: 2,
    };
    for (const [kind, calculation, columns] of [
      // A custom reward needs its unit and its quantity.
      ["custom", "fixed_quantity", { quantity: 500 }],
      ["custom", "fixed_quantity", { custom_unit_id: unit }],
      // No other calculation and no money.
      ["custom", "fixed", { custom_unit_id: unit, quantity: 500, ...money }],
      // No other kind takes a quantity or a validity.
      ["credit", "fixed", { ...money, quantity: 5 }],
      ["credit", "fixed", { ...money, validity_days: 30 }],
      ["custom", "fixed_quantity", { custom_unit_id: unit, quantity: 0 }],
      [
        "custom",
        "fixed_quantity",
        { custom_unit_id: unit, quantity: 5, max_rewards_per_beneficiary: 0 },
      ],
    ] as const)
      await expect(terms(kind, calculation, columns)).rejects.toMatchObject({
        code: "23514",
      });
    await terms("custom", "fixed_quantity", {
      custom_unit_id: unit,
      quantity: 100,
      validity_days: 365,
    });
    // An archived unit takes no new rule; a rule that uses it keeps it.
    await sql`UPDATE custom_unit SET archived_at = now() WHERE id = ${unit}`;
    await terms("custom", "fixed_quantity", {
      custom_unit_id: unit,
      quantity: 100,
      enabled: false,
    });
    await sql`INSERT INTO benefit_rule (id,project_id,program_id,event_type,beneficiary_role,purpose,name,initial_effective_at)
      VALUES (${f.key("new-rule")},${f.projectId},${f.programId},'signup','referee','bonus','New','2026-01-01')`;
    await expect(
      sql`INSERT INTO reward_terms_version (id,project_id,rule_id,program_id,beneficiary_role,benefit_kind,version,published_at,effective_at,enabled,calculation,custom_unit_id,quantity,duration_mode,author,change_note)
        VALUES (${f.key("new-terms")},${f.projectId},${f.key("new-rule")},${f.programId},'referee','custom',1,'2026-01-01','2026-01-01',true,'fixed_quantity',${unit},5,'once','user:admin','New')`,
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("keeps the exact quantity and unit on a custom Reward", async () => {
    const f = await customRewardFixture();
    for (const wrong of [
      { ...f.snapshot, quantity: 1000 },
      { ...f.snapshot, unitKey: "storage_gb" },
      { kind: "percentage_discount", rateBps: 100 },
    ])
      await expect(f.insertReward(wrong)).rejects.toMatchObject({
        code: "23514",
        message: expect.stringContaining("quantity and unit") as unknown,
      });
    await f.insertReward(f.snapshot);
  });

  it("keeps one fulfillment record for each Reward, with a method of its kind", async () => {
    const f = await customRewardFixture();
    await f.insertReward(f.snapshot);
    const record = (name: string, kind: string, method: string) =>
      sql`INSERT INTO reward_fulfillment (id,project_id,reward_id,benefit_kind,method,status,reason)
        VALUES (${f.key(`fulfillment-${name}`)},${f.projectId},${f.key("custom-reward")},${kind},${method},'pending','awaiting_operator')`;
    // The record keeps the kind of its Reward, and the kind admits the method.
    await expect(record("cash", "cash", "manual")).rejects.toMatchObject({
      code: "23503",
      constraint_name: "reward_fulfillment_reward_fk",
    });
    for (const [kind, method] of [
      ["cash", "operator"],
      ["custom", "unknown"],
    ] as const)
      await expect(record(method, kind, method)).rejects.toMatchObject({
        code: "23514",
        constraint_name: "reward_fulfillment_method_check",
      });
    await record("custom", "custom", "operator");
    await expect(record("again", "custom", "manual")).rejects.toMatchObject({
      code: "23505",
    });
    const id = f.key("fulfillment-custom");
    // A grant has its time and actor.
    await expect(
      sql`UPDATE reward_fulfillment SET status = 'fulfilled', reason = NULL WHERE id = ${id}`,
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "reward_fulfillment_grant_check",
    });
    await expect(
      sql`UPDATE reward_fulfillment SET status = 'fulfilled', fulfilled_at = now(), fulfilled_by = 'api_key:backend' WHERE id = ${id}`,
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "reward_fulfillment_reason_check",
    });
    await sql`UPDATE reward_fulfillment SET status = 'fulfilled', reason = NULL, external_reference = 'grant-1',
      fulfilled_at = now(), fulfilled_by = 'api_key:backend' WHERE id = ${id}`;
    // A recorded grant is immutable, and no record is deleted.
    for (const change of [
      sql`UPDATE reward_fulfillment SET external_reference = 'other' WHERE id = ${id}`,
      sql`UPDATE reward_fulfillment SET method = 'manual' WHERE id = ${id}`,
      sql`UPDATE reward_fulfillment SET fulfilled_at = now() - interval '1 day' WHERE id = ${id}`,
      sql`DELETE FROM reward_fulfillment WHERE id = ${id}`,
    ])
      await expect(change).rejects.toMatchObject({ code: "23514" });
    // A revocation needs a void.
    await expect(
      sql`UPDATE reward_fulfillment SET status = 'revocation_pending' WHERE id = ${id}`,
    ).rejects.toMatchObject({
      code: "23514",
      message: expect.stringContaining("needs a void") as unknown,
    });
    await sql`INSERT INTO reward_void (id,project_id,reward_id,reason_code,reason,actor,operation_key)
      VALUES (${f.key("custom-void")},${f.projectId},${f.key("custom-reward")},'fraud','Fraud','user:admin','custom-void')`;
    await sql`UPDATE reward_fulfillment SET status = 'revocation_pending' WHERE id = ${id}`;
    await expect(
      sql`UPDATE reward_fulfillment SET status = 'revoked' WHERE id = ${id}`,
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "reward_fulfillment_revocation_check",
    });
    await sql`UPDATE reward_fulfillment SET status = 'revoked', revocation_reference = 'take-back-1',
      revoked_at = now(), revoked_by = 'user:admin' WHERE id = ${id}`;
    // A revoked record is final.
    await expect(
      sql`UPDATE reward_fulfillment SET revocation_reference = 'late' WHERE id = ${id}`,
    ).rejects.toMatchObject({
      code: "23514",
      message: expect.stringContaining("is final") as unknown,
    });
    // The history is append-only.
    await sql`INSERT INTO reward_fulfillment_change (id,project_id,fulfillment_id,reward_id,method,from_status,to_status,actor,occurred_at)
      VALUES (${f.key("change")},${f.projectId},${id},${f.key("custom-reward")},'operator','pending','fulfilled','api_key:backend',now())`;
    for (const change of [
      sql`UPDATE reward_fulfillment_change SET reference = 'other' WHERE id = ${f.key("change")}`,
      sql`DELETE FROM reward_fulfillment_change WHERE id = ${f.key("change")}`,
    ])
      await expect(change).rejects.toMatchObject({ code: "23514" });
  });

  it("keeps a cancelled record final and never revokes cash", async () => {
    const f = await customRewardFixture();
    await f.insertReward(f.snapshot);
    const id = f.key("fulfillment");
    await sql`INSERT INTO reward_fulfillment (id,project_id,reward_id,benefit_kind,method,status)
      VALUES (${id},${f.projectId},${f.key("custom-reward")},'custom','operator','cancelled')`;
    await expect(
      sql`UPDATE reward_fulfillment SET status = 'pending' WHERE id = ${id}`,
    ).rejects.toMatchObject({
      code: "23514",
      message: expect.stringContaining("is final") as unknown,
    });
    // A fulfilled cash Reward stays fulfilled after a void.
    const g = await adjustedRewardFixture();
    const cash = g.key("cash-fulfillment");
    await sql`INSERT INTO reward_fulfillment (id,project_id,reward_id,benefit_kind,method,status,fulfilled_at,fulfilled_by)
      VALUES (${cash},${g.projectId},${g.key("purchase-reward")},'cash','manual','fulfilled',now(),'user:admin')`;
    await sql`INSERT INTO reward_void (id,project_id,reward_id,reason_code,reason,actor,operation_key)
      VALUES (${g.key("cash-void")},${g.projectId},${g.key("purchase-reward")},'fraud','Fraud','user:admin','cash-void')`;
    await expect(
      sql`UPDATE reward_fulfillment SET status = 'revocation_pending' WHERE id = ${cash}`,
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "reward_fulfillment_cash_check",
    });
  });

  it("checks the method of each kind in the delivery settings of a Program", async () => {
    const f = await customRewardFixture();
    const settings = (name: string, column: string, method: string) =>
      sql`INSERT INTO program_delivery_settings (id,project_id,program_id,${sql(column)})
        VALUES (${f.key(`settings-${name}`)},${f.projectId},${f.programId},${method})`;
    for (const [column, method] of [
      ["cash_method", "operator"],
      ["credit_method", "unknown"],
      ["discount_method", ""],
      ["custom_method", "cash"],
    ] as const)
      await expect(settings(column, column, method)).rejects.toMatchObject({
        code: "23514",
        constraint_name: "program_delivery_settings_method_check",
      });
    await settings("credit", "credit_method", "manual");
    await expect(
      settings("again", "cash_method", "manual"),
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("appends webhook events with their transaction, and counts Rewards at zero or more", async () => {
    const f = await customRewardFixture();
    await f.insertReward(f.snapshot);
    const [event] = await sql<{ transaction_id: string; current: string }[]>`
      INSERT INTO webhook_event (id,project_id,type,api_version,subject_id,data)
      VALUES (${f.key("webhook-event")},${f.projectId},'reward.earned','2026-10-04',${f.key("custom-reward")},'{}')
      RETURNING transaction_id::text, pg_current_xact_id()::text AS current`;
    expect(event?.transaction_id).toBe(event?.current);
    await expect(
      sql`DELETE FROM webhook_event WHERE id = ${f.key("webhook-event")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`UPDATE webhook_event SET subject_id = 'other' WHERE id = ${f.key("webhook-event")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`INSERT INTO benefit_cap_usage (id,project_id,rule_id,beneficiary_participant_id,reward_count)
        VALUES (${f.key("usage")},${f.projectId},${f.key("custom-rule")},${f.referrerId},-1)`,
    ).rejects.toMatchObject({ code: "23514" });
  });
});

describe("reward void", () => {
  it("appends one final void per Reward and blocks later adjustments to it", async () => {
    const f = await adjustedRewardFixture();
    const other = await adjustedRewardFixture();
    const insertVoid = (
      name: string,
      rewardId: string,
      {
        reasonCode = "duplicate",
        reason = "Duplicate reward",
        operationKey = name,
      } = {},
    ) =>
      sql`INSERT INTO reward_void (id,project_id,reward_id,reason_code,reason,actor,operation_key)
        VALUES (${f.key(name)},${f.projectId},${rewardId},${reasonCode},${reason},'user:admin',${operationKey})`;
    const reward = f.key("purchase-reward");
    await expect(
      insertVoid("foreign", other.key("purchase-reward")),
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "reward_void_reward_fk",
    });
    await insertVoid("void", reward);
    await expect(insertVoid("second", reward)).rejects.toMatchObject({
      code: "23505",
      constraint_name: "reward_void_reward_unique",
    });
    // A second Reward of the Project: an earned signup Reward.
    const signupReward = f.key("signup-reward");
    await sql`UPDATE benefit_allowance SET anchor_state = 'finalized',anchor_event_id = ${f.key("event")},anchor_at = '2026-01-03',anchor_basis = 'event',anchor_evidence = '{}' WHERE id = ${f.key("allowance")}`;
    await sql`INSERT INTO reward_evaluation (id,project_id,event_id,conversion_attribution_id,participant_id,program_id,rule_id,terms_version_id,beneficiary_role,allowance_id,outcome,reason,calculation_snapshot)
      VALUES (${f.key("signup-evaluation")},${f.projectId},${f.key("event")},${f.key("decision")},${f.refereeId},${f.programId},${f.key("rule")},${f.key("terms")},'referrer',${f.key("allowance")},'earned','eligible','{}')`;
    await sql`INSERT INTO earned_reward (id,project_id,evaluation_id,participant_id,program_id,rule_id,terms_version_id,allowance_id,beneficiary_role,beneficiary_participant_id,benefit_kind,amount_minor,currency,currency_exponent)
      VALUES (${signupReward},${f.projectId},${f.key("signup-evaluation")},${f.refereeId},${f.programId},${f.key("rule")},${f.key("terms")},${f.key("allowance")},'referrer',${f.referrerId},'cash',100,'USD',2)`;
    await expect(
      insertVoid("reused-key", signupReward, { operationKey: "void" }),
    ).rejects.toMatchObject({
      code: "23505",
      constraint_name: "reward_void_operation_unique",
    });
    await expect(
      insertVoid("blank-reason", signupReward, { reason: "  " }),
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "reward_void_reason_check",
    });
    await insertVoid("signup-void", signupReward);
    await expect(
      sql`UPDATE reward_void SET reason = 'Changed' WHERE id = ${f.key("void")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`DELETE FROM reward_void WHERE id = ${f.key("void")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await sql`INSERT INTO purchase_adjustment (id,project_id,source_namespace_id,external_operation_id,resource_type,external_resource_id,purchase_id,application_sequence,processing_state,kind,occurred_at,currency,eligible_base_delta_minor,actor,reason,evidence,facts_hash)
      VALUES (${f.key("second-refund")},${f.projectId},${f.namespaceId},'second-refund','invoice','invoice-1',${f.key("purchase")},2,'complete','refund','2026-01-06','USD',-100,'api_key:billing','refund','{}','hash')`;
    await expect(
      sql`INSERT INTO reward_adjustment (id,project_id,purchase_adjustment_id,reward_id,purchase_id,currency,signed_amount_minor,calculation_snapshot)
        VALUES (${f.key("blocked")},${f.projectId},${f.key("second-refund")},${reward},${f.key("purchase")},'USD',-10,'{}')`,
    ).rejects.toMatchObject({
      code: "23514",
      message: expect.stringContaining("voided") as unknown,
    });
  });
});

describe("referral void", () => {
  it("appends one final void per referral and links the Reward voids to it", async () => {
    const f = await adjustedRewardFixture();
    const other = await adjustedRewardFixture();
    const insertVoid = (
      name: string,
      referralId: string,
      { reason = "Fake account" } = {},
    ) =>
      sql`INSERT INTO referral_void (id,project_id,referral_id,reason_code,reason,actor,operation_key)
        VALUES (${f.key(name)},${f.projectId},${referralId},'fraud',${reason},'user:admin',${name})`;
    await expect(
      insertVoid("foreign", other.key("referral")),
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "referral_void_referral_fk",
    });
    await expect(
      insertVoid("blank", f.key("referral"), { reason: " " }),
    ).rejects.toMatchObject({
      code: "23514",
      constraint_name: "referral_void_reason_check",
    });
    await insertVoid("void", f.key("referral"));
    await expect(insertVoid("second", f.key("referral"))).rejects.toMatchObject(
      { code: "23505", constraint_name: "referral_void_referral_unique" },
    );
    await expect(
      sql`UPDATE referral_void SET reason = 'Changed' WHERE id = ${f.key("void")}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`DELETE FROM referral_void WHERE id = ${f.key("void")}`,
    ).rejects.toMatchObject({ code: "23514" });
    // A Reward void names a referral void of its own Project only.
    await expect(
      sql`INSERT INTO reward_void (id,project_id,reward_id,reason_code,reason,actor,operation_key,referral_void_id)
        VALUES (${other.key("linked")},${other.projectId},${other.key("purchase-reward")},'fraud','Fake account','user:admin','linked',${f.key("void")})`,
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "reward_void_referral_void_fk",
    });
    await sql`INSERT INTO reward_void (id,project_id,reward_id,reason_code,reason,actor,operation_key,referral_void_id)
      VALUES (${f.key("linked")},${f.projectId},${f.key("purchase-reward")},'fraud','Fake account','user:admin','linked',${f.key("void")})`;
  });
});

// Custom guards from tracked migrations, as "table.trigger EVENTS
// function". Drizzle does not model them, so db:push omits them. Update this
// list with any guard change.
const guardTriggers = [
  "acquisition.acquisition_guard UPDATE OR DELETE protect_acquisition_result",
  "attribution_policy_version.attribution_policy_guard UPDATE OR DELETE protect_intake_fact",
  "benefit_allowance.benefit_allowance_guard INSERT OR UPDATE OR DELETE protect_benefit_allowance",
  "benefit_rule.benefit_rule_identity_guard UPDATE OR DELETE protect_intake_fact",
  "conversion_attribution.conversion_attribution_guard UPDATE OR DELETE protect_intake_fact",
  "custom_unit.custom_unit_guard UPDATE protect_custom_unit",
  "earned_reward.earned_reward_admission_guard INSERT check_earned_reward",
  "earned_reward.earned_reward_guard UPDATE OR DELETE protect_intake_fact",
  "event.event_fact_guard UPDATE OR DELETE protect_intake_fact",
  "handle.handle_guard UPDATE OR DELETE protect_intake_fact",
  "identification.identification_admission_guard INSERT lock_identified_handle",
  "identification.identification_guard UPDATE OR DELETE protect_intake_fact",
  "intake_receipt.intake_receipt_guard UPDATE OR DELETE protect_intake_fact",
  "paid_history_evidence.paid_history_evidence_guard UPDATE OR DELETE protect_intake_fact",
  "paid_history_namespace.paid_history_namespace_guard UPDATE OR DELETE protect_intake_fact",
  "participant.participant_identity_guard UPDATE guard_referral_identity",
  "participant.participant_retired_id_guard INSERT OR UPDATE participant_retired_id",
  "participant_rekey.participant_rekey_admission_guard INSERT check_participant_rekey",
  "participant_rekey.participant_rekey_guard UPDATE OR DELETE protect_intake_fact",
  "program_enrollment.program_enrollment_identity_guard UPDATE guard_referral_identity",
  "project.project_boundary_guard UPDATE guard_project_boundary",
  "project.project_live_target_guard INSERT guard_project_live_target",
  "purchase.purchase_canonical_key_guard INSERT check_purchase_event_key",
  "purchase.purchase_fact_guard UPDATE OR DELETE protect_intake_fact",
  "purchase_adjustment.purchase_adjustment_guard INSERT OR UPDATE OR DELETE protect_purchase_adjustment",
  "reference.reference_guard UPDATE OR DELETE protect_reference",
  "referral.referral_binding_guard INSERT check_referral_binding",
  "referral.referral_guard UPDATE OR DELETE protect_intake_fact",
  "referral_code.referral_code_guard UPDATE OR DELETE protect_intake_fact",
  "referral_void.referral_void_guard UPDATE OR DELETE protect_intake_fact",
  "reward_adjustment.reward_adjustment_direction_guard INSERT check_reward_adjustment_direction",
  "reward_adjustment.reward_adjustment_guard UPDATE OR DELETE protect_intake_fact",
  "reward_adjustment.reward_adjustment_void_guard INSERT check_reward_not_voided",
  "reward_evaluation.reward_evaluation_admission_guard INSERT check_reward_evaluation",
  "reward_evaluation.reward_evaluation_guard UPDATE OR DELETE protect_intake_fact",
  "reward_fulfillment.reward_fulfillment_guard UPDATE OR DELETE guard_reward_fulfillment",
  "reward_fulfillment_change.reward_fulfillment_change_guard UPDATE OR DELETE protect_intake_fact",
  "reward_terms_version.reward_terms_unit_guard INSERT check_reward_terms_unit",
  "reward_terms_version.reward_terms_version_guard UPDATE OR DELETE protect_intake_fact",
  "reward_void.reward_void_guard UPDATE OR DELETE protect_intake_fact",
  "source_namespace.source_namespace_identity_guard UPDATE guard_referral_identity",
  "subscription.subscription_identity_guard UPDATE protect_subscription_identity",
  "subscription.subscription_origin_guard INSERT OR UPDATE OR DELETE protect_subscription_origin",
  "subscription_fact.subscription_fact_guard UPDATE OR DELETE protect_intake_fact",
  "subscription_fact_key.subscription_fact_key_guard UPDATE OR DELETE protect_intake_fact",
  "subscription_resource.subscription_resource_guard UPDATE OR DELETE protect_intake_fact",
  "touch.touch_guard INSERT OR UPDATE OR DELETE protect_touch",
  "webhook_event.webhook_event_guard UPDATE OR DELETE protect_intake_fact",
];

describe("typed actor references", () => {
  const valid = ["user:x", "api_key:x", "system:seed"];
  const invalid = ["refref-seed", "user:", "robot:x", "system:Worker", ""];

  it("accepts only a <kind>:<id> actor in every actor CHECK", async () => {
    const f = await rewardFixture();
    let n = 0;
    const at = () => new Date(Date.UTC(2026, 1, 1) + n * 60_000).toISOString();
    const writers: [string, (actor: string) => Promise<unknown>][] = [
      [
        "attribution_policy_author_check",
        (actor) =>
          sql`INSERT INTO attribution_policy_version (id,project_id,version,published_at,effective_at,author,change_note)
            VALUES (${f.key(`actor-policy-${n}`)},${f.projectId},${n + 1},${at()},${at()},${actor},'Actor policy')`,
      ],
      [
        "reward_terms_policy_check",
        (actor) =>
          sql`INSERT INTO reward_terms_version (id,project_id,rule_id,program_id,beneficiary_role,benefit_kind,version,published_at,effective_at,enabled,calculation,fixed_amount_minor,currency,currency_exponent,duration_mode,author,change_note)
            VALUES (${f.key(`actor-terms-${n}`)},${f.projectId},${f.key("rule")},${f.programId},'referrer','cash',${n + 1},${at()},${at()},true,'fixed',100,'USD',2,'once',${actor},'Actor terms')`,
      ],
      [
        "purchase_adjustment_actor_check",
        (actor) =>
          sql`INSERT INTO purchase_adjustment (id,project_id,source_namespace_id,external_operation_id,resource_type,external_resource_id,kind,occurred_at,currency,eligible_base_delta_minor,actor,reason,evidence,facts_hash,processing_reason)
            VALUES (${f.key(`actor-adjustment-${n}`)},${f.projectId},${f.namespaceId},${`actor-${n}`},'invoice','invoice-1','refund','2026-01-04','USD',-100,${actor},'refund','{}','hash','purchase_not_found')`,
      ],
      [
        "reward_void_actor_check",
        // One Reward has at most one void, so each write gets its own Reward.
        async (actor) => {
          const g = await adjustedRewardFixture();
          return sql`INSERT INTO reward_void (id,project_id,reward_id,reason_code,reason,actor,operation_key)
            VALUES (${g.key("actor-void")},${g.projectId},${g.key("purchase-reward")},'other','Actor void',${actor},'actor-void')`;
        },
      ],
      [
        "referral_void_actor_check",
        // One referral has at most one void, so each write gets its own
        // referral.
        async (actor) => {
          const g = await adjustedRewardFixture();
          return sql`INSERT INTO referral_void (id,project_id,referral_id,reason_code,reason,actor,operation_key)
            VALUES (${g.key("actor-referral-void")},${g.projectId},${g.key("referral")},'other','Actor void',${actor},'actor-referral-void')`;
        },
      ],
      [
        "identification_principal_check",
        // A handle is identified once, so each write gets its own handle.
        async (actor) => {
          const handleId = f.key(`actor-handle-${n}`);
          await sql`INSERT INTO handle (id,project_id,kind) VALUES (${handleId},${f.projectId},'browser')`;
          return sql`INSERT INTO identification (id,project_id,handle_id,participant_id,identified_at,principal)
            VALUES (${f.key(`actor-identification-${n}`)},${f.projectId},${handleId},${f.refereeId},'2026-01-03',${actor})`;
        },
      ],
    ];
    for (const [constraint, write] of writers) {
      for (const actor of valid) {
        n += 1;
        await write(actor);
      }
      for (const actor of invalid) {
        n += 1;
        await expect(write(actor)).rejects.toMatchObject({
          code: "23514",
          constraint_name: constraint,
        });
      }
    }
  });
});

describe("processing reasons", () => {
  it("requires a reason from the table's own list exactly while an item is pending", async () => {
    const f = await adjustedRewardFixture();
    const subscriptionId = f.key("subscription");
    await sql`INSERT INTO subscription (id,project_id,source_namespace_id,participant_id,external_subscription_id) VALUES (${subscriptionId},${f.projectId},${f.namespaceId},${f.refereeId},'external-sub')`;
    for (const kind of ["subscription.started", "subscription.paused"]) {
      await sql`INSERT INTO subscription_fact (id,project_id,participant_id,subscription_id,source_namespace_id,source_fact_id,kind,commencement_phase,occurred_at,normalized_facts,facts_hash,processing_reason,qualifying)
        VALUES (${f.key(kind)},${f.projectId},${f.refereeId},${subscriptionId},${f.namespaceId},${kind},${kind},${kind === "subscription.started" ? "trial" : null},'2026-01-03','{}','hash','awaiting_attribution',false)`;
    }
    await sql`INSERT INTO purchase_adjustment (id,project_id,source_namespace_id,external_operation_id,resource_type,external_resource_id,kind,occurred_at,currency,eligible_base_delta_minor,actor,reason,evidence,facts_hash,processing_reason)
      VALUES (${f.key("unknown-refund")},${f.projectId},${f.namespaceId},'unknown-refund','invoice','invoice-2','refund','2026-01-04','USD',-100,'api_key:billing','refund','{}','hash','purchase_not_found')`;
    // Completion clears the reason. The fixture refund is already complete.
    for (const [table, id] of [
      ["event", f.key("event")],
      ["subscription_fact", f.key("subscription.paused")],
    ] as const)
      await sql`UPDATE ${sql(table)} SET processing_state = 'complete', processing_reason = NULL WHERE id = ${id}`;
    const queues = [
      {
        table: "event",
        pending: f.key("later-event"),
        complete: f.key("event"),
        reasons: eventProcessingReasons,
      },
      {
        table: "subscription_fact",
        pending: f.key("subscription.started"),
        complete: f.key("subscription.paused"),
        reasons: subscriptionFactProcessingReasons,
      },
      {
        table: "purchase_adjustment",
        pending: f.key("unknown-refund"),
        complete: f.key("refund"),
        reasons: purchaseAdjustmentProcessingReasons,
      },
    ] as const;
    const known = new Set(queues.flatMap(({ reasons }) => reasons));
    for (const { table, pending, complete, reasons } of queues) {
      const own = new Set<string>(reasons);
      const write = (id: string, reason: string | null) =>
        sql`UPDATE ${sql(table)} SET processing_reason = ${reason} WHERE id = ${id}`;
      for (const reason of reasons) await write(pending, reason);
      // Another table's reason, an unknown reason, and no reason while pending.
      for (const reason of [
        ...[...known].filter((reason) => !own.has(reason)),
        "unknown_reason",
        null,
      ])
        await expect(write(pending, reason)).rejects.toMatchObject({
          code: "23514",
          constraint_name: `${table}_processing_reason_check`,
        });
      await expect(write(complete, "processing_error")).rejects.toMatchObject({
        code: "23514",
        constraint_name: `${table}_processing_reason_check`,
      });
    }
  });
});

describe("guard catalog", () => {
  it("installs exactly the declared row triggers, the commit-time constraint triggers, and the enrollment exclusion", async () => {
    const triggers = await sql<
      { guard: string; beforeRow: boolean; enabled: boolean }[]
    >`SELECT concat_ws(' ', c.relname || '.' || t.tgname,
          array_to_string(ARRAY[
            CASE WHEN t.tgtype & 4 <> 0 THEN 'INSERT' END,
            CASE WHEN t.tgtype & 16 <> 0 THEN 'UPDATE' END,
            CASE WHEN t.tgtype & 8 <> 0 THEN 'DELETE' END], ' OR '),
          t.tgfoid::regproc::text) AS guard,
        t.tgtype & 3 = 3 AS "beforeRow",
        t.tgenabled = 'O' AS enabled
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
        AND t.tgconstraint = 0
      ORDER BY c.relname, t.tgname`;
    expect(triggers.map((trigger) => trigger.guard)).toEqual(guardTriggers);
    // The constraint trigger runs at commit: the Sandbox of a Project.
    const constraintTriggers = await sql`SELECT c.relname, t.tgname,
        t.tgfoid::regproc::text AS function, t.tgdeferrable, t.tginitdeferred
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
        AND t.tgconstraint <> 0
      ORDER BY c.relname, t.tgname`;
    expect(constraintTriggers).toEqual([
      {
        relname: "project",
        tgname: "project_sandbox_required",
        function: "require_project_sandbox",
        tgdeferrable: true,
        tginitdeferred: true,
      },
    ]);
    expect(
      triggers.filter((trigger) => !trigger.enabled || !trigger.beforeRow),
    ).toEqual([]);
    const exclusions = await sql`SELECT conname FROM pg_constraint
      WHERE contype = 'x' AND connamespace = 'public'::regnamespace`;
    expect(exclusions).toEqual([{ conname: "program_enrollment_no_overlap" }]);
  });

  it("includes project_id in every foreign key between Project-scoped tables", async () => {
    const foreignKeys = await sql<
      { name: string; columns: string[]; referencedColumns: string[] }[]
    >`SELECT con.conname AS name,
        ARRAY(SELECT a.attname FROM unnest(con.conkey) WITH ORDINALITY k(attnum, position)
          JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum
          ORDER BY k.position)::text[] AS columns,
        ARRAY(SELECT a.attname FROM unnest(con.confkey) WITH ORDINALITY k(attnum, position)
          JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum
          ORDER BY k.position)::text[] AS "referencedColumns"
      FROM pg_constraint con
      WHERE con.contype = 'f' AND con.connamespace = 'public'::regnamespace
        AND EXISTS (SELECT 1 FROM pg_attribute a
          WHERE a.attrelid = con.conrelid AND a.attname = 'project_id' AND NOT a.attisdropped)
        AND EXISTS (SELECT 1 FROM pg_attribute a
          WHERE a.attrelid = con.confrelid AND a.attname = 'project_id' AND NOT a.attisdropped)
      ORDER BY con.conname`;
    expect(foreignKeys.map((key) => key.name)).toEqual(
      expect.arrayContaining([
        "benefit_allowance_participant_fk",
        "conversion_attribution_referral_fk",
        "event_actor_fk",
        "referral_enrollment_fk",
        "reward_adjustment_reward_fk",
        "subscription_start_fact_fk",
      ]),
    );
    expect(
      foreignKeys.filter(
        (key) =>
          !key.columns.includes("project_id") ||
          key.columns.indexOf("project_id") !==
            key.referencedColumns.indexOf("project_id"),
      ),
    ).toEqual([]);
  });
});

describe("lookup indexes", () => {
  // Each index serves a service query; the comment on it in src/schema.ts
  // names the query.
  const lookupIndexes = {
    apikey_key_idx:
      "CREATE INDEX apikey_key_idx ON public.apikey USING btree (key)",
    apikey_reference_id_idx:
      "CREATE INDEX apikey_reference_id_idx ON public.apikey USING btree (reference_id)",
    event_participant_created_idx:
      "CREATE INDEX event_participant_created_idx ON public.event USING btree (project_id, participant_id, created_at DESC, id)",
    event_participant_pending_idx:
      "CREATE INDEX event_participant_pending_idx ON public.event USING btree (project_id, participant_id) WHERE (processing_state = 'pending'::text)",
    identification_participant_idx:
      "CREATE INDEX identification_participant_idx ON public.identification USING btree (project_id, participant_id) WHERE (participant_id IS NOT NULL)",
    identification_reference_idx:
      "CREATE INDEX identification_reference_idx ON public.identification USING btree (project_id, reference_id) WHERE (reference_id IS NOT NULL)",
    event_provider_subscription_idx:
      "CREATE INDEX event_provider_subscription_idx ON public.event USING btree ((((normalized_facts -> 'purchase'::text) ->> 'externalProviderSubscriptionId'::text))) WHERE (((normalized_facts -> 'purchase'::text) ->> 'externalProviderSubscriptionId'::text) IS NOT NULL)",
    earned_reward_purchase_idx:
      "CREATE INDEX earned_reward_purchase_idx ON public.earned_reward USING btree (project_id, purchase_id)",
    paid_history_evidence_participant_idx:
      "CREATE INDEX paid_history_evidence_participant_idx ON public.paid_history_evidence USING btree (project_id, participant_id)",
    participant_rekey_participant_idx:
      "CREATE INDEX participant_rekey_participant_idx ON public.participant_rekey USING btree (project_id, participant_id)",
    participant_project_created_idx:
      "CREATE INDEX participant_project_created_idx ON public.participant USING btree (project_id, created_at DESC, id)",
    project_secret_project_id_idx:
      "CREATE INDEX project_secret_project_id_idx ON public.project_secret USING btree (project_id)",
    project_workspace_id_idx:
      "CREATE INDEX project_workspace_id_idx ON public.project USING btree (workspace_id)",
    purchase_adjustment_target_idx:
      "CREATE INDEX purchase_adjustment_target_idx ON public.purchase_adjustment USING btree (project_id, source_namespace_id, resource_type, external_resource_id)",
    purchase_participant_paid_idx:
      "CREATE INDEX purchase_participant_paid_idx ON public.purchase USING btree (project_id, participant_id, paid_at)",
    reference_participant_idx:
      "CREATE INDEX reference_participant_idx ON public.reference USING btree (project_id, participant_id) WHERE (participant_id IS NOT NULL)",
    referral_referrer_created_idx:
      "CREATE INDEX referral_referrer_created_idx ON public.referral USING btree (project_id, referrer_participant_id, created_at DESC, id)",
    reward_adjustment_purchase_idx:
      "CREATE INDEX reward_adjustment_purchase_idx ON public.reward_adjustment USING btree (project_id, purchase_id)",
    subscription_fact_participant_pending_idx:
      "CREATE INDEX subscription_fact_participant_pending_idx ON public.subscription_fact USING btree (project_id, participant_id) WHERE (processing_state = 'pending'::text)",
  };

  it("installs each lookup index with its columns and predicate", async () => {
    const rows = await sql<{ name: string; definition: string }[]>`
      SELECT indexname AS name, indexdef AS definition FROM pg_indexes
      WHERE schemaname = 'public' AND indexname IN ${sql(Object.keys(lookupIndexes))}`;
    expect(
      Object.fromEntries(rows.map((row) => [row.name, row.definition])),
    ).toEqual(lookupIndexes);
  });
});

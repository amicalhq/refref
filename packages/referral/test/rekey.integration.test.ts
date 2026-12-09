import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import type { ParticipantRef } from "@refref/api-contracts/v1";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import {
  createWorkspaceProject,
  migratedDatabase,
  tableChecksums,
} from "../../coredb/test/tenant-world.js";
import {
  createReferralCode,
  enrollParticipant,
  identifyHandle,
  initializeWidget,
  intakeEvent,
  rekeyParticipant,
  submitPaidHistory,
  upsertParticipant,
} from "../src/index.js";
import { lockParty, participantByRef } from "../src/participants.js";
import type { Principal, ReferralError } from "../src/service.js";
import { hold, lockWaiters, waitingFor } from "./helpers.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let sql: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
let sequence = 0;

beforeAll(async () => {
  cluster = await startPostgres();
  sql = await migratedDatabase(cluster, "rekey");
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

const individual = (externalId: string): ParticipantRef => ({
  kind: "individual",
  externalId,
});

/** A Project with one participant that the backend registered as `old`. */
async function fixture() {
  const key = `rekey-${++sequence}`;
  const { workspaceId, projectId, programId } = await createWorkspaceProject(
    sql,
    key,
  );
  const principal = {
    workspaceId,
    kind: "api_key",
    id: `backend-${key}`,
    environment: "live",
  } satisfies Principal;
  const old = individual("user@example.test");
  const { participantId } = await accepted(
    upsertParticipant(principal, { projectId, participant: old }),
  );
  return { key, principal, projectId, programId, old, participantId };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

const rekey = (
  f: Fixture,
  participant: ParticipantRef,
  newExternalId: string,
) =>
  rekeyParticipant(f.principal, {
    projectId: f.projectId,
    participant,
    newExternalId,
  });
const participants = (f: Fixture) =>
  db
    .select({
      id: schema.participant.id,
      kind: schema.participant.kind,
      externalId: schema.participant.externalId,
    })
    .from(schema.participant)
    .where(eq(schema.participant.projectId, f.projectId));
const renames = (f: Fixture) =>
  db
    .select({
      participantId: schema.participantRekey.participantId,
      kind: schema.participantRekey.kind,
      previousExternalId: schema.participantRekey.previousExternalId,
      newExternalId: schema.participantRekey.newExternalId,
      principal: schema.participantRekey.principal,
    })
    .from(schema.participantRekey)
    .where(eq(schema.participantRekey.projectId, f.projectId))
    .orderBy(schema.participantRekey.createdAt);

describe("participant rekey", () => {
  it("renames the participant, retires the old ID with the principal, and converges on a retry", async () => {
    const f = await fixture();
    const renamed = await accepted(rekey(f, f.old, "uuid-1"));
    expect(renamed).toEqual({
      participantId: f.participantId,
      kind: "individual",
      externalId: "uuid-1",
      name: null,
      email: null,
    });
    expect(await participants(f)).toEqual([
      { id: f.participantId, kind: "individual", externalId: "uuid-1" },
    ]);
    const first = {
      participantId: f.participantId,
      kind: "individual",
      previousExternalId: f.old.externalId,
      newExternalId: "uuid-1",
      principal: `api_key:${f.principal.id}`,
    };
    expect(await renames(f)).toEqual([first]);
    // A retry by the old ID, or the new ID again, changes nothing.
    const before = await tableChecksums(sql);
    expect(await accepted(rekey(f, f.old, "uuid-1"))).toEqual(renamed);
    expect(await accepted(rekey(f, individual("uuid-1"), "uuid-1"))).toEqual(
      renamed,
    );
    expect(await tableChecksums(sql)).toEqual(before);
    // A second rename retires the current ID; both old IDs name the
    // participant.
    await accepted(rekey(f, individual("uuid-1"), "uuid-2"));
    expect(await renames(f)).toEqual([
      first,
      {
        ...first,
        previousExternalId: "uuid-1",
        newExternalId: "uuid-2",
      },
    ]);
    for (const ref of [f.old, individual("uuid-1"), individual("uuid-2")])
      expect(
        (await db.transaction((tx) => participantByRef(tx, f.projectId, ref)))
          ?.id,
      ).toBe(f.participantId);
  });

  it("refuses a new ID that a participant holds or retired, and a name that is not current, and writes nothing", async () => {
    const f = await fixture();
    const other = individual("other-user");
    await accepted(
      upsertParticipant(f.principal, {
        projectId: f.projectId,
        participant: other,
      }),
    );
    await accepted(rekey(f, f.old, "uuid-1"));
    const before = await tableChecksums(sql);
    for (const [participant, newExternalId] of [
      // Another participant holds the ID.
      [individual("uuid-1"), "other-user"],
      // A rekey of another participant, or of this one, retired it.
      [other, f.old.externalId],
      [individual("uuid-1"), f.old.externalId],
      // The old ID is not the current ID any more.
      [f.old, "uuid-3"],
    ] as const)
      expect(await run(rekey(f, participant, newExternalId))).toEqual({
        ok: false,
        code: "conflict",
      });
    expect(await tableChecksums(sql)).toEqual(before);
    // The IDs of each kind are separate: a group can take the retired ID.
    const group = { kind: "group" as const, externalId: "team-1" };
    await accepted(
      upsertParticipant(f.principal, {
        projectId: f.projectId,
        participant: group,
      }),
    );
    expect(await accepted(rekey(f, group, f.old.externalId))).toMatchObject({
      kind: "group",
      externalId: f.old.externalId,
    });
    // So does another Project.
    const elsewhere = await fixture();
    expect(
      await accepted(rekey(elsewhere, elsewhere.old, "uuid-1")),
    ).toMatchObject({ externalId: "uuid-1" });
  });

  it("refuses an unknown participant, another Workspace's Project, and a blank ID, and writes nothing", async () => {
    const f = await fixture();
    const other = await fixture();
    const before = await tableChecksums(sql);
    // A rekey never creates a participant.
    expect(await run(rekey(f, individual("nobody"), "uuid-1"))).toEqual({
      ok: false,
      code: "not_found",
    });
    expect(
      await run(
        rekeyParticipant(other.principal, {
          projectId: f.projectId,
          participant: f.old,
          newExternalId: "uuid-1",
        }),
      ),
    ).toEqual({ ok: false, code: "not_found" });
    for (const newExternalId of [" ", ""])
      expect(await run(rekey(f, f.old, newExternalId))).toEqual({
        ok: false,
        code: "invalid",
      });
    expect(await tableChecksums(sql)).toEqual(before);
  });

  it("resolves a retired ID wherever the tenant names a participant, and creates no participant for it", async () => {
    const f = await fixture();
    await accepted(rekey(f, f.old, "uuid-1"));
    // The registration answers with the current ID.
    expect(
      await accepted(
        upsertParticipant(f.principal, {
          projectId: f.projectId,
          participant: f.old,
          name: "Renamed",
        }),
      ),
    ).toMatchObject({
      participantId: f.participantId,
      externalId: "uuid-1",
      name: "Renamed",
    });
    // A fact names its participant by the old ID and its actor by the new one.
    const signup = await accepted(
      intakeEvent(f.principal, {
        type: "signup",
        projectId: f.projectId,
        participant: f.old,
        actor: individual("uuid-1"),
      }),
    );
    expect(signup.participantId).toBe(f.participantId);
    const [event] = await db
      .select({ actor: schema.event.actorParticipantId })
      .from(schema.event)
      .where(eq(schema.event.id, signup.eventId));
    expect(event?.actor).toBe(f.participantId);
    const handle = `${f.key}-handle`;
    await db
      .insert(schema.handle)
      .values({ id: handle, projectId: f.projectId, kind: "browser" });
    expect(
      await accepted(
        identifyHandle(f.principal, {
          projectId: f.projectId,
          handle,
          participant: f.old,
        }),
      ),
    ).toMatchObject({ participantId: f.participantId });
    const program = {
      projectId: f.projectId,
      participant: f.old,
      programId: f.programId,
    };
    expect(
      await accepted(enrollParticipant(f.principal, program)),
    ).toMatchObject({ participantId: f.participantId });
    expect(
      await accepted(createReferralCode(f.principal, program)),
    ).toMatchObject({ participantId: f.participantId });
    // The Widget JWT names the participant by the old ID.
    expect(
      await accepted(
        initializeWidget(
          {
            workspaceId: f.principal.workspaceId,
            kind: "system",
            id: "widget",
          },
          {
            projectId: f.projectId,
            programId: f.programId,
            participant: f.old,
          },
        ),
      ),
    ).toMatchObject({ status: "enrolled", participantId: f.participantId });
    // Paid history only resolves the participant.
    const { evidenceId } = await accepted(
      submitPaidHistory(f.principal, {
        projectId: f.projectId,
        sourceEvidenceId: `${f.key}-history`,
        participant: f.old,
        coverage: {
          from: "2024-01-01T00:00:00.000Z",
          through: "2024-01-05T00:00:00.000Z",
          complete: true,
          purchaseKeys: [],
        },
        sourceSnapshot: { source: "rekey" },
      }),
    );
    const [evidence] = await db
      .select({ participantId: schema.paidHistoryEvidence.participantId })
      .from(schema.paidHistoryEvidence)
      .where(eq(schema.paidHistoryEvidence.id, evidenceId));
    expect(evidence?.participantId).toBe(f.participantId);
    expect(await participants(f)).toEqual([
      { id: f.participantId, kind: "individual", externalId: "uuid-1" },
    ]);
  });

  it("makes an intake that names the old ID wait for the rekey, then find the participant", async () => {
    const f = await fixture();
    // A fact of the participant holds its party lock, so the rekey waits
    // after it takes the locks of both external IDs.
    const fact = hold(db, (tx) =>
      lockParty(tx, f.projectId, f.participantId, "no key update"),
    );
    const holder = await fact.pid;
    const renaming = run(rekey(f, f.old, "uuid-1"));
    let intake: Promise<unknown> | undefined;
    try {
      await expect
        .poll(async () => (await waitingFor(db, holder)).length, {
          timeout: 3000,
        })
        .toBe(1);
      // The intake waits for the lock of the old ID that the rekey holds.
      intake = run(
        intakeEvent(f.principal, {
          type: "signup",
          projectId: f.projectId,
          participant: f.old,
        }),
      );
      await expect
        .poll(async () => lockWaiters(db), { timeout: 10_000 })
        .toBe(2);
    } finally {
      await fact.release();
    }
    expect(await renaming).toMatchObject({
      ok: true,
      value: { externalId: "uuid-1" },
    });
    // After the rename, the old ID is retired and names the participant.
    expect(await intake).toMatchObject({
      ok: true,
      value: { participantId: f.participantId },
    });
    expect(await participants(f)).toHaveLength(1);
  });

  it("lets one of two concurrent renames win", async () => {
    const f = await fixture();
    const fact = hold(db, (tx) =>
      lockParty(tx, f.projectId, f.participantId, "no key update"),
    );
    await fact.pid;
    const results = [
      run(rekey(f, f.old, "uuid-1")),
      run(rekey(f, f.old, "uuid-2")),
    ];
    try {
      await expect
        .poll(async () => lockWaiters(db), { timeout: 10_000 })
        .toBe(2);
    } finally {
      await fact.release();
    }
    const outcomes = await Promise.all(results);
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
    expect(outcomes.filter((outcome) => !outcome.ok)).toEqual([
      { ok: false, code: "conflict" },
    ]);
    expect(await renames(f)).toHaveLength(1);
    // Two participants that race for one new ID: one gets it.
    const other = individual("other-user");
    await accepted(
      upsertParticipant(f.principal, {
        projectId: f.projectId,
        participant: other,
      }),
    );
    const current = (await participants(f)).find(
      (row) => row.id === f.participantId,
    );
    if (!current?.externalId) throw new Error("Missing participant");
    const raced = await Promise.all([
      run(rekey(f, individual(current.externalId), "uuid-3")),
      run(rekey(f, other, "uuid-3")),
    ]);
    expect(raced.filter((outcome) => outcome.ok)).toHaveLength(1);
    expect(raced.filter((outcome) => !outcome.ok)).toEqual([
      { ok: false, code: "conflict" },
    ]);
  });
});

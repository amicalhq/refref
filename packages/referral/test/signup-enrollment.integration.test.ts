import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import {
  createWorkspaceProject,
  migratedDatabase,
} from "../../coredb/test/tenant-world.js";
import { intakeEvent } from "../src/events.js";
import { identifyHandle } from "../src/identify.js";
import { endEnrollment } from "../src/programs.js";
import type { Principal, ReferralError } from "../src/service.js";
import { initializeWidget } from "../src/widget.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let sql: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
let sequence = 0;

beforeAll(async () => {
  cluster = await startPostgres();
  sql = await migratedDatabase(cluster, "signup_enrollment");
  db = drizzle(sql, { schema });
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});

async function accepted<A>(
  operation: Effect.Effect<A, ReferralError, Database>,
) {
  return Effect.runPromise(operation.pipe(Effect.provideService(Database, db)));
}

async function fixture() {
  const key = `signup-enrollment-${++sequence}`;
  const { workspaceId, projectId, programId } = await createWorkspaceProject(
    sql,
    key,
  );
  const principal = {
    workspaceId,
    kind: "api_key",
    id: `service-${key}`,
    environment: "live",
  } satisfies Principal;
  const participant = { kind: "individual" as const, externalId: "user-42" };
  return { key, principal, projectId, programId, participant };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

/** A copy of the Program of the fixture, with another ID and kind. */
async function addProgram(
  f: Fixture,
  suffix: string,
  values: Partial<typeof schema.program.$inferInsert> = {},
) {
  const [base] = await db
    .select()
    .from(schema.program)
    .where(eq(schema.program.id, f.programId));
  if (!base) throw new Error("Missing Program");
  const id = `${f.programId}-${suffix}`;
  await db
    .insert(schema.program)
    .values({ ...base, id, name: suffix, ...values });
  return id;
}
/** The switch off, as the Console writes it: the whole config. */
async function switchOff(programId: string) {
  const [program] = await db
    .select({ config: schema.program.config })
    .from(schema.program)
    .where(eq(schema.program.id, programId));
  if (!program?.config) throw new Error("Missing Program config");
  await db
    .update(schema.program)
    .set({ config: { ...program.config, enrollAtSignup: false } })
    .where(eq(schema.program.id, programId));
}
const newHandle = async (f: Fixture, name: string) => {
  const id = `${f.projectId}-${name}`;
  await db
    .insert(schema.handle)
    .values({ id, projectId: f.projectId, kind: "browser" });
  return id;
};
/** A signup at its receipt: the identity moment of a new customer. */
const signup = (f: Fixture, extra: object = {}) =>
  intakeEvent(f.principal, {
    projectId: f.projectId,
    type: "signup",
    participant: f.participant,
    ...extra,
  });
const enrollments = (f: Fixture) =>
  db
    .select()
    .from(schema.programEnrollment)
    .where(eq(schema.programEnrollment.projectId, f.projectId));
const codes = (f: Fixture) =>
  db
    .select()
    .from(schema.referralCode)
    .where(eq(schema.referralCode.projectId, f.projectId));
const programsOf = async (f: Fixture) =>
  (await enrollments(f)).map((row) => row.programId).toSorted();

describe("enrollment at sign-up", () => {
  it("enrolls a new customer with its code at its signup, once across retries, so the Widget opens enrolled", async () => {
    const f = await fixture();
    const handle = await newHandle(f, "browser");
    const first = await accepted(signup(f, { identify: { handle } }));
    expect(first).toMatchObject({ identified: true });
    // A retry of the stored signup is not a second identity moment.
    await accepted(signup(f, { identify: { handle } }));
    const [enrolled, issued] = await Promise.all([enrollments(f), codes(f)]);
    expect(enrolled).toEqual([
      expect.objectContaining({
        participantId: first.participantId,
        programId: f.programId,
        endsAt: null,
      }),
    ]);
    expect(issued).toEqual([
      expect.objectContaining({
        participantId: first.participantId,
        programId: f.programId,
      }),
    ]);
    // The Widget finds the enrollment and its code; it enrolls nothing more.
    const widget = await accepted(
      initializeWidget(
        { workspaceId: f.principal.workspaceId, kind: "system", id: "widget" },
        {
          projectId: f.projectId,
          programId: f.programId,
          participant: f.participant,
        },
      ),
    );
    expect(widget).toMatchObject({
      status: "enrolled",
      enrollmentId: enrolled[0]?.id,
      refCode: { id: issued[0]?.id },
    });
    expect(await enrollments(f)).toHaveLength(1);
  });

  it("enrolls at a signup without a handle", async () => {
    const f = await fixture();
    await accepted(signup(f));
    expect(await programsOf(f)).toEqual([f.programId]);
  });

  it("enrolls nothing in a Program whose switch is off", async () => {
    const f = await fixture();
    await switchOff(f.programId);
    await accepted(signup(f));
    expect(await enrollments(f)).toEqual([]);
    expect(await codes(f)).toEqual([]);
  });

  it("enrolls in each Live referral Program with the switch on, and never in a loyalty, draft, paused, or ended Program", async () => {
    const f = await fixture();
    const second = await addProgram(f, "second");
    await addProgram(f, "loyalty", { kind: "loyalty" });
    // Only a Live (`active`) Program enrolls.
    await addProgram(f, "draft", { status: "draft" });
    await addProgram(f, "paused", { status: "paused" });
    await addProgram(f, "ended", {
      status: "ended",
      endDate: new Date(Date.now() - 60_000),
    });
    await addProgram(f, "past-end", {
      endDate: new Date(Date.now() - 60_000),
    });
    const off = await addProgram(f, "off");
    await switchOff(off);
    const { participantId } = await accepted(signup(f));
    expect(await programsOf(f)).toEqual([f.programId, second].toSorted());
    expect(
      (await codes(f)).map((row) => [row.participantId, row.programId]),
    ).toEqual(
      expect.arrayContaining([
        [participantId, f.programId],
        [participantId, second],
      ]),
    );
    expect(await codes(f)).toHaveLength(2);
  });

  it("makes one enrollment from concurrent identifications of one participant", async () => {
    const f = await fixture();
    const handle = await newHandle(f, "browser");
    const identify = () =>
      accepted(
        identifyHandle(f.principal, {
          projectId: f.projectId,
          handle,
          participant: f.participant,
        }),
      );
    const results = await Promise.all([identify(), identify(), identify()]);
    expect(results).toEqual([results[0], results[0], results[0]]);
    expect(await enrollments(f)).toHaveLength(1);
    expect(await codes(f)).toHaveLength(1);
  });

  it("makes one enrollment from a signup that races Widget inits", async () => {
    const f = await fixture();
    const widget: Principal = {
      workspaceId: f.principal.workspaceId,
      kind: "system",
      id: "widget",
    };
    const init = () =>
      accepted(
        initializeWidget(widget, {
          projectId: f.projectId,
          programId: f.programId,
          participant: f.participant,
        }),
      );
    const [inits, signed] = await Promise.all([
      Promise.all([init(), init()]),
      accepted(signup(f)),
    ]);
    const [enrolled] = await enrollments(f);
    expect(await enrollments(f)).toHaveLength(1);
    expect(await codes(f)).toHaveLength(1);
    expect(enrolled?.participantId).toBe(signed.participantId);
    for (const result of inits)
      expect(result).toMatchObject({
        status: "enrolled",
        enrollmentId: enrolled?.id,
      });
  });

  it("enrolls when a reference resolves to the new account, not when a handle is identified to the reference", async () => {
    const f = await fixture();
    const handle = await newHandle(f, "browser");
    const reference = { key: "checkout-7" };
    await accepted(
      identifyHandle(f.principal, {
        projectId: f.projectId,
        handle,
        reference,
      }),
    );
    expect(await enrollments(f)).toEqual([]);
    await accepted(
      identifyHandle(f.principal, {
        projectId: f.projectId,
        reference,
        participant: f.participant,
      }),
    );
    expect(await programsOf(f)).toEqual([f.programId]);
  });

  it("keeps an ended enrollment ended", async () => {
    const f = await fixture();
    await accepted(signup(f));
    const [enrollment] = await enrollments(f);
    if (!enrollment) throw new Error("Missing enrollment");
    await accepted(
      endEnrollment(f.principal, {
        projectId: f.projectId,
        enrollmentId: enrollment.id,
      }),
    );
    await accepted(
      identifyHandle(f.principal, {
        projectId: f.projectId,
        handle: await newHandle(f, "later"),
        participant: f.participant,
      }),
    );
    expect(await enrollments(f)).toEqual([
      expect.objectContaining({
        id: enrollment.id,
        endsAt: expect.any(Date) as unknown,
      }),
    ]);
  });

  it("enrolls nothing for the signup of an existing user, sent with a time from before the Project's source", async () => {
    const f = await fixture();
    await accepted(
      signup(f, { occurredAt: new Date("2020-01-01").toISOString() }),
    );
    expect(await enrollments(f)).toEqual([]);
    expect(
      await db
        .select()
        .from(schema.event)
        .where(
          and(
            eq(schema.event.projectId, f.projectId),
            eq(schema.event.type, "signup"),
          ),
        ),
    ).toHaveLength(1);
  });
});

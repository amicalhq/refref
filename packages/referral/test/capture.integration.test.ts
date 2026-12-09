import { setTimeout as sleep } from "node:timers/promises";
import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { defaultWidgetConfig } from "@refref/types";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import {
  createLoyaltyProgram,
  createWorkspaceProject,
  migratedDatabase,
} from "../../coredb/test/tenant-world.js";
import { captureHandle, createTouch } from "../src/capture.js";
import { intakeEvent } from "../src/events.js";
import { identifyHandle, identifyParty } from "../src/identify.js";
import {
  lockCodeOwners,
  lockParty,
  lockProgramParticipant,
} from "../src/participants.js";
import {
  endEnrollment,
  enrollParticipant,
  serverNow,
  createReferralCode,
} from "../src/programs.js";
import type { Principal, ReferralError } from "../src/service.js";
import { signHandoff } from "../src/tokens.js";
import { hold, waitingFor } from "./helpers.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let client: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
let sequence = 0;
const secret = "capture-test-project-secret-long-enough-for-hs256";

beforeAll(async () => {
  cluster = await startPostgres();
  client = await migratedDatabase(cluster, "capture");
  db = drizzle(client, { schema });
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});
afterEach(() => vi.useRealTimers());

const programConfig = (landing?: string) => ({
  schemaVersion: 1 as const,
  widgetConfig: defaultWidgetConfig,
  brandConfig: landing ? { landingPageUrl: landing } : undefined,
});
/** An exact retry returns the stored arrival without its landing page. */
const stored = <A extends object>(arrival: A) => ({
  ...arrival,
  landingPageUrl: undefined,
});

async function accepted<A>(
  operation: Effect.Effect<A, ReferralError, Database>,
) {
  return Effect.runPromise(operation.pipe(Effect.provideService(Database, db)));
}
async function rejected<A>(
  operation: Effect.Effect<A, ReferralError, Database>,
  code: ReferralError["code"],
) {
  const result = await Effect.runPromise(
    operation.pipe(
      Effect.match({
        onFailure: (error) => ({ ok: false, code: error.code }),
        onSuccess: () => ({ ok: true }),
      }),
      Effect.provideService(Database, db),
    ),
  );
  expect(result).toEqual({ ok: false, code });
}
async function fixture() {
  const key = `capture-${++sequence}`;
  const { workspaceId, projectId, programId, landingPageUrl } =
    await createWorkspaceProject(client, key, secret);
  // The enrolled participant that owns the code.
  const referrer = {
    kind: "individual" as const,
    externalId: `${key}-referrer`,
  };
  const referrerParticipantId = `${key}-referrer`;
  const enrollmentId = `${key}-enrollment`;
  const code = `${key}-code`;
  const principal: Principal = {
    workspaceId,
    kind: "api_key",
    id: "trusted-project-backend",
    environment: "live",
  };
  await db.insert(schema.participant).values({
    id: referrerParticipantId,
    projectId,
    ...referrer,
    provenance: { principal: "system:seed", operation: "capture-test" },
  });
  await db.insert(schema.programEnrollment).values({
    id: enrollmentId,
    projectId,
    participantId: referrerParticipantId,
    programId,
    startsAt: new Date(Date.now() - 60_000),
  });
  await db.insert(schema.referralCode).values({
    projectId,
    code,
    participantId: referrerParticipantId,
    programId,
  });
  return {
    projectId,
    principal,
    landingPageUrl,
    code,
    referrer,
    referrerParticipantId,
    enrollmentId,
    programId,
  };
}
const arrival = (
  f: Awaited<ReturnType<typeof fixture>>,
  sourceKey = "arrival",
) =>
  accepted(
    createTouch(f.principal, {
      projectId: f.projectId,
      refCode: f.code,
      sourceKey,
    }),
  );
type Fixture = Awaited<ReturnType<typeof fixture>>;
const capture = (handoffToken: string, handle?: string) =>
  accepted(captureHandle({ handoffToken, handle }));
const touchRow = async (f: Fixture, touchId: string) => {
  const [row] = await db
    .select()
    .from(schema.touch)
    .where(
      and(
        eq(schema.touch.projectId, f.projectId),
        eq(schema.touch.id, touchId),
      ),
    );
  if (!row) throw new Error("Missing touch");
  return row;
};
const handles = (f: Fixture) =>
  db
    .select()
    .from(schema.handle)
    .where(eq(schema.handle.projectId, f.projectId));
/** The participant of the signup fact. */
const signupParticipant = {
  kind: "group" as const,
  externalId: "referee:one",
};
const identify = (
  f: Fixture,
  handle: string,
  participant = signupParticipant,
) =>
  identifyHandle(f.principal, { projectId: f.projectId, handle, participant });

describe("server-observed arrival and handoff exchange", () => {
  it("retries the original arrival and keeps every click of a browser on its handle", async () => {
    const f = await fixture();
    const first = await arrival(f);
    expect(first).toMatchObject({
      enrollmentId: f.enrollmentId,
      programId: f.programId,
      landingPageUrl: f.landingPageUrl,
    });
    expect(await arrival(f)).toEqual(stored(first));
    const second = await arrival(f, "second-arrival");
    expect(second.touchId).not.toBe(first.touchId);
    // A click is created without a handle.
    expect(await touchRow(f, first.touchId)).toMatchObject({
      kind: "click",
      handleId: null,
      attachedAt: null,
    });
    const { handle } = await capture(first.handoffToken);
    expect(await handles(f)).toEqual([
      expect.objectContaining({
        id: handle,
        kind: "browser",
        replacesHandleId: null,
      }),
    ]);
    // The browser presents its handle with the next click.
    expect(await capture(second.handoffToken, handle)).toEqual({ handle });
    for (const touchId of [first.touchId, second.touchId])
      expect(await touchRow(f, touchId)).toMatchObject({
        handleId: handle,
        attachedAt: expect.any(Date) as unknown,
      });
    // A lost response is recovered with the same handoff, just after the
    // attach.
    expect(await capture(first.handoffToken)).toEqual({ handle });
    expect(await handles(f)).toHaveLength(1);
  });

  it("replaces a closed handle with a new handle that records it", async () => {
    const f = await fixture();
    const first = await arrival(f);
    const { handle: closed } = await capture(first.handoffToken);
    await accepted(identify(f, closed));
    const next = await arrival(f, "after-identification");
    const { handle } = await capture(next.handoffToken, closed);
    expect(handle).not.toBe(closed);
    expect(await handles(f)).toContainEqual(
      expect.objectContaining({ id: handle, replacesHandleId: closed }),
    );
    expect(await touchRow(f, next.touchId)).toMatchObject({ handleId: handle });
    // The closed handle keeps only its own click.
    expect(await touchRow(f, first.touchId)).toMatchObject({
      handleId: closed,
    });
  });

  it("recovers a lost response for the browser whose closed handle the click replaced", async () => {
    const f = await fixture();
    const { handle: closed } = await capture((await arrival(f)).handoffToken);
    await accepted(identify(f, closed));
    const next = await arrival(f, "returning-browser");
    const { handle } = await capture(next.handoffToken, closed);
    expect(handle).not.toBe(closed);
    // The response was lost: the browser still holds the closed handle. The
    // retry gets the replacement after the recovery window too.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 2 * 60_000);
    expect(await capture(next.handoffToken, closed)).toEqual({ handle });
    // Without the closed handle, a replay gets nothing.
    await rejected(
      captureHandle({ handoffToken: next.handoffToken }),
      "invalid",
    );
    expect(await handles(f)).toHaveLength(2);
  });

  it("gives a replayed handoff the click's handle only just after the attach, and only while it is open", async () => {
    const f = await fixture();
    const g = await fixture();
    const first = await arrival(f);
    const { handle } = await capture(first.handoffToken);
    // Another browser's own closed handle is no claim to this click.
    const { handle: foreignClosed } = await capture(
      (await arrival(f, "other-browser")).handoffToken,
    );
    await accepted(
      identify(f, foreignClosed, { kind: "group", externalId: "other" }),
    );
    expect(await capture(first.handoffToken, foreignClosed)).toEqual({
      handle,
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 2 * 60_000);
    for (const held of [undefined, foreignClosed, "hdl_unknown"])
      await rejected(
        captureHandle({ handoffToken: first.handoffToken, handle: held }),
        "invalid",
      );
    vi.useRealTimers();
    // Within the window, a closed handle of the click is not given out.
    const second = await arrival(g);
    const { handle: closed } = await capture(second.handoffToken);
    await accepted(identify(g, closed));
    await rejected(
      captureHandle({ handoffToken: second.handoffToken }),
      "invalid",
    );
    expect(await touchRow(f, first.touchId)).toMatchObject({
      handleId: handle,
    });
  });

  it("leaves an attached click on its handle and returns the handle that another browser holds", async () => {
    const f = await fixture();
    const first = await arrival(f);
    const { handle } = await capture(first.handoffToken);
    const other = await arrival(f, "other-browser");
    const { handle: held } = await capture(other.handoffToken);
    expect(await capture(first.handoffToken, held)).toEqual({ handle: held });
    expect(await touchRow(f, first.touchId)).toMatchObject({
      handleId: handle,
    });
  });

  it("counts an unknown handle or a handle of another Project as absent", async () => {
    const f = await fixture();
    const g = await fixture();
    const foreign = await capture((await arrival(g)).handoffToken);
    for (const [sourceKey, held] of [
      ["unknown-handle", "hdl_unknown"],
      ["foreign-handle", foreign.handle],
    ] as const) {
      const touch = await arrival(f, sourceKey);
      const { handle } = await capture(touch.handoffToken, held);
      expect(handle).not.toBe(held);
      expect(await touchRow(f, touch.touchId)).toMatchObject({
        handleId: handle,
      });
    }
    expect(await handles(g)).toHaveLength(1);
  });

  it("refuses a raw touch ID, a forged or foreign handoff, and an expired handoff", async () => {
    const f = await fixture();
    const g = await fixture();
    const touch = await arrival(f);
    await rejected(captureHandle({ handoffToken: touch.touchId }), "invalid");
    const row = await touchRow(f, touch.touchId);
    // A handoff of the same touch signed with another key.
    const forged = await signHandoff(
      "another-secret-long-enough-for-hs256",
      row,
    );
    await rejected(captureHandle({ handoffToken: forged }), "invalid");
    // The Project of a handoff is the Project of its touch.
    const foreign = await signHandoff(secret, {
      ...row,
      projectId: g.projectId,
    });
    await rejected(captureHandle({ handoffToken: foreign }), "invalid");
    const { handle } = await capture(touch.handoffToken);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 16 * 60_000);
    // Recovery ends with the handoff life; the click stays on its handle.
    await rejected(
      captureHandle({ handoffToken: touch.handoffToken }),
      "invalid",
    );
    expect(await touchRow(f, touch.touchId)).toMatchObject({
      handleId: handle,
    });
  });

  it("attaches a click once when two tabs exchange one handoff at the same time", async () => {
    const f = await fixture();
    const held = (await capture((await arrival(f, "held")).handoffToken))
      .handle;
    const touch = await arrival(f, "two-tabs");
    // One tab presents the browser's handle; the other has none yet.
    const results = await Promise.all([
      capture(touch.handoffToken, held),
      capture(touch.handoffToken),
    ]);
    const row = await touchRow(f, touch.touchId);
    expect(results[0]).toEqual({ handle: held });
    expect(results[1]).toEqual({ handle: row.handleId });
    // A handoff creates at most one handle.
    expect(await handles(f)).toHaveLength(row.handleId === held ? 1 : 2);
  });

  it("makes a capture wait for an identification of the held handle, then start a new handle", async () => {
    const f = await fixture();
    const { handle: held } = await capture(
      (await arrival(f, "before")).handoffToken,
    );
    const touch = await arrival(f, "during-identification");
    const [party] = await db
      .insert(schema.participant)
      .values({
        projectId: f.projectId,
        ...signupParticipant,
        provenance: { principal: "system:seed", operation: "capture-test" },
      })
      .returning();
    if (!party) throw new Error("Missing party");
    const identification = hold(db, async (tx) => {
      const locked = await lockParty(
        tx,
        f.projectId,
        party.id,
        "no key update",
      );
      await identifyParty(tx, f.principal, locked, { handle: held });
    });
    const holder = await identification.pid;
    let captured: Promise<{ handle: string }> | undefined;
    try {
      captured = capture(touch.handoffToken, held);
      await expect
        .poll(async () => (await waitingFor(db, holder)).length, {
          timeout: 3000,
        })
        .toBe(1);
    } finally {
      await identification.release();
    }
    const { handle } = await captured;
    expect(handle).not.toBe(held);
    expect(await handles(f)).toContainEqual(
      expect.objectContaining({ id: handle, replacesHandleId: held }),
    );
  });
});

describe("identification of a handle", () => {
  it("identifies a handle once to the participant that the call names or creates", async () => {
    const f = await fixture();
    const { handle } = await capture((await arrival(f)).handoffToken);
    const first = await accepted(identify(f, handle));
    const [participant] = await db
      .select()
      .from(schema.participant)
      .where(
        and(
          eq(schema.participant.projectId, f.projectId),
          eq(schema.participant.externalId, signupParticipant.externalId),
        ),
      );
    expect(first).toMatchObject({ handle, participantId: participant?.id });
    // The same participant again returns the first identification.
    expect(await accepted(identify(f, handle))).toEqual(first);
    await rejected(
      identify(f, handle, { kind: "group", externalId: "referee:two" }),
      "conflict",
    );
    const [row] = await db
      .select()
      .from(schema.identification)
      .where(eq(schema.identification.handleId, handle));
    expect(row).toMatchObject({
      participantId: participant?.id,
      principal: "api_key:trusted-project-backend",
    });
    // Without observedAt the identity moment is the receipt.
    expect(row?.identifiedAt).toEqual(row?.receivedAt);
  });

  it("takes an observed time at or before the receipt, and a time up to 5 minutes later as the receipt", async () => {
    const f = await fixture();
    const { handle } = await capture((await arrival(f)).handoffToken);
    // More than 5 minutes after the receipt is an error, not a clock that runs
    // ahead.
    await rejected(
      identifyHandle(f.principal, {
        projectId: f.projectId,
        handle,
        participant: signupParticipant,
        observedAt: new Date(Date.now() + 6 * 60_000).toISOString(),
      }),
      "invalid",
    );
    // The caller's clock runs ahead of the database clock.
    const ahead = await accepted(
      identifyHandle(f.principal, {
        projectId: f.projectId,
        handle,
        participant: signupParticipant,
        observedAt: new Date(Date.now() + 60_000).toISOString(),
      }),
    );
    const [row] = await db
      .select()
      .from(schema.identification)
      .where(eq(schema.identification.handleId, handle));
    expect(row?.identifiedAt).toEqual(row?.receivedAt);
    expect(ahead).toMatchObject({
      identifiedAt: row?.receivedAt.toISOString(),
    });
    const earlier = await capture(
      (await arrival(f, "earlier-arrival")).handoffToken,
    );
    const observedAt = new Date(Date.now() - 60_000).toISOString();
    expect(
      await accepted(
        identifyHandle(f.principal, {
          projectId: f.projectId,
          handle: earlier.handle,
          participant: signupParticipant,
          observedAt,
        }),
      ),
    ).toMatchObject({ identifiedAt: observedAt });
  });

  it("finds no unknown handle and no handle of another Project", async () => {
    const f = await fixture();
    const g = await fixture();
    const { handle } = await capture((await arrival(g)).handoffToken);
    await rejected(identify(f, "hdl_unknown"), "not_found");
    await rejected(identify(f, handle), "not_found");
    for (const p of [f, g])
      expect(
        await db.$count(
          schema.identification,
          eq(schema.identification.projectId, p.projectId),
        ),
      ).toBe(0);
  });

  it("identifies inline with an Event, and an inline failure never fails the Event", async () => {
    const f = await fixture();
    const { handle } = await capture((await arrival(f)).handoffToken);
    const occurredAt = new Date().toISOString();
    const signup = (sourceEventId: string, participant = signupParticipant) =>
      intakeEvent(f.principal, {
        type: "signup",
        projectId: f.projectId,
        sourceEventId,
        participant,
        occurredAt,
        identify: { handle },
      });
    expect(await accepted(signup("signup:one"))).toMatchObject({
      identified: true,
    });
    // A retry identifies the same participant again.
    expect(await accepted(signup("signup:one"))).toMatchObject({
      identified: true,
    });
    const other = { kind: "group" as const, externalId: "referee:two" };
    expect(await accepted(signup("signup:two", other))).toMatchObject({
      identified: false,
    });
    const [event] = await db
      .select({ normalizedFacts: schema.event.normalizedFacts })
      .from(schema.event)
      .where(eq(schema.event.sourceEventId, "signup:one"));
    // The handle is not part of the facts.
    expect(event?.normalizedFacts).not.toHaveProperty("identify");
  });

  it("identifies only with a new signup, and a value that is not a handle identifies nothing", async () => {
    const f = await fixture();
    const occurredAt = new Date().toISOString();
    const signup = (handle: string) =>
      intakeEvent(f.principal, {
        type: "signup",
        projectId: f.projectId,
        sourceEventId: "signup:stored",
        participant: signupParticipant,
        occurredAt,
        identify: { handle },
      });
    // A malformed cookie value never fails the signup.
    expect(await accepted(signup("x".repeat(600)))).toMatchObject({
      identified: false,
    });
    // A retry of the stored signup is not the identity moment.
    const { handle } = await capture((await arrival(f)).handoffToken);
    expect(await accepted(signup(handle))).toMatchObject({
      identified: false,
    });
    expect(
      await db.$count(
        schema.identification,
        eq(schema.identification.handleId, handle),
      ),
    ).toBe(0);
    // A sale carries no handle.
    await rejected(
      intakeEvent(f.principal, {
        type: "purchase",
        projectId: f.projectId,
        participant: signupParticipant,
        identify: { handle },
        purchase: {
          resourceType: "invoice",
          externalResourceId: "invoice",
          paidAt: occurredAt,
          currency: "USD",
          currencyExponent: 2,
          paidAmountMinor: "100",
          taxMinor: "0",
          commissionableAmountMinor: "100",
        },
      }),
      "invalid",
    );
  });
});

describe("references of flows that start before the account", () => {
  const toReference = (
    f: Fixture,
    handle: string,
    key: string,
    expiresAt?: string,
  ) =>
    identifyHandle(f.principal, {
      projectId: f.projectId,
      handle,
      reference: { key, ...(expiresAt && { expiresAt }) },
    });
  const resolve = (f: Fixture, key: string, participant = signupParticipant) =>
    identifyHandle(f.principal, {
      projectId: f.projectId,
      reference: { key },
      participant,
    });
  const referenceRow = async (f: Fixture, key: string) => {
    const [row] = await db
      .select()
      .from(schema.reference)
      .where(
        and(
          eq(schema.reference.projectId, f.projectId),
          eq(schema.reference.key, key),
        ),
      );
    return row;
  };
  const other = { kind: "group" as const, externalId: "referee:two" };

  it("identifies a handle to a reference once, then resolves the reference once", async () => {
    const f = await fixture();
    const { handle } = await capture((await arrival(f)).handoffToken);
    const first = await accepted(toReference(f, handle, "magic-link"));
    expect(first).toMatchObject({
      handle,
      reference: { key: "magic-link", resolvedAt: null },
    });
    expect(first).not.toHaveProperty("participantId");
    // The default expiry is 24 hours after the receipt.
    const created = await referenceRow(f, "magic-link");
    const life =
      (created?.expiresAt.getTime() ?? 0) - (created?.createdAt.getTime() ?? 0);
    expect(life).toBeGreaterThanOrEqual(86_400_000);
    expect(life).toBeLessThan(86_460_000);
    // The same reference again returns the first identification; another
    // target is a conflict, also the participant that the key resolves to.
    expect(await accepted(toReference(f, handle, "magic-link"))).toEqual(first);
    await rejected(toReference(f, handle, "other-link"), "conflict");
    await rejected(identify(f, handle), "conflict");
    const resolved = await accepted(resolve(f, "magic-link"));
    const row = await referenceRow(f, "magic-link");
    expect(row?.resolvedAt).toBeInstanceOf(Date);
    expect(resolved).toEqual({
      reference: {
        key: "magic-link",
        expiresAt: created?.expiresAt.toISOString(),
        resolvedAt: row?.resolvedAt?.toISOString(),
      },
      participantId: row?.participantId,
    });
    expect(await accepted(resolve(f, "magic-link"))).toEqual(resolved);
    await rejected(resolve(f, "magic-link", other), "conflict");
    // The handle now belongs to the participant of the reference.
    const [identification] = await db
      .select()
      .from(schema.identification)
      .where(eq(schema.identification.handleId, handle));
    expect(identification).toMatchObject({
      participantId: null,
      referenceId: row?.id,
    });
    expect(first).toMatchObject({ identificationId: identification?.id });
    expect(await accepted(identify(f, handle))).toEqual({
      identificationId: identification?.id,
      handle,
      identifiedAt: identification?.identifiedAt.toISOString(),
      participantId: row?.participantId,
    });
    await rejected(identify(f, handle, other), "conflict");
    expect(await referenceRow(f, "other-link")).toBeUndefined();
  });

  it("resolves a key before a handle names it, and never resolves it again", async () => {
    const f = await fixture();
    await accepted(resolve(f, "hosted-login"));
    const resolvedAt = (await referenceRow(f, "hosted-login"))?.resolvedAt;
    expect(resolvedAt).toBeInstanceOf(Date);
    const { handle } = await capture((await arrival(f)).handoffToken);
    expect(
      await accepted(toReference(f, handle, "hosted-login")),
    ).toMatchObject({
      handle,
      reference: {
        key: "hosted-login",
        resolvedAt: resolvedAt?.toISOString(),
      },
    });
    await rejected(resolve(f, "hosted-login", other), "conflict");
    expect(
      await db.$count(
        schema.reference,
        eq(schema.reference.projectId, f.projectId),
      ),
    ).toBe(1);
  });

  it("takes a chosen expiry within 90 days, and an expired reference takes no handle and no participant", async () => {
    const f = await fixture();
    const { handle } = await capture((await arrival(f)).handoffToken);
    const day = 86_400_000;
    for (const expiresAt of [Date.now() - 1000, Date.now() + 91 * day])
      await rejected(
        toReference(f, handle, "bounded", new Date(expiresAt).toISOString()),
        "invalid",
      );
    const expiresAt = new Date(Date.now() + 2 * day).toISOString();
    expect(
      await accepted(toReference(f, handle, "two-days", expiresAt)),
    ).toMatchObject({ reference: { expiresAt } });
    // A known key keeps its first expiry.
    const later = (await capture((await arrival(f, "later")).handoffToken))
      .handle;
    expect(
      await accepted(
        toReference(
          f,
          later,
          "two-days",
          new Date(Date.now() + 3 * day).toISOString(),
        ),
      ),
    ).toMatchObject({ reference: { expiresAt } });
    // A flow that ended: its reference expired before it resolved.
    await db.insert(schema.reference).values({
      projectId: f.projectId,
      key: "expired",
      createdAt: new Date(Date.now() - 2 * day),
      expiresAt: new Date(Date.now() - day),
    });
    const fresh = (await capture((await arrival(f, "fresh")).handoffToken))
      .handle;
    await rejected(toReference(f, fresh, "expired"), "conflict");
    await rejected(resolve(f, "expired"), "conflict");
    expect(await referenceRow(f, "expired")).toMatchObject({
      participantId: null,
      resolvedAt: null,
    });
    expect(
      await db.$count(
        schema.identification,
        eq(schema.identification.handleId, fresh),
      ),
    ).toBe(0);
  });

  it("keeps the keys of each Project apart", async () => {
    const f = await fixture();
    const g = await fixture();
    const { handle } = await capture((await arrival(g)).handoffToken);
    await accepted(toReference(g, handle, "shared-key"));
    // The same key in another Project is another reference.
    await accepted(resolve(f, "shared-key"));
    expect(await referenceRow(g, "shared-key")).toMatchObject({
      participantId: null,
    });
    await rejected(toReference(f, handle, "shared-key"), "not_found");
  });

  it("runs a resolve and an identification of the reference one after the other", async () => {
    const f = await fixture();
    const { handle } = await capture((await arrival(f)).handoffToken);
    await accepted(toReference(f, handle, "concurrent"));
    const second = (await capture((await arrival(f, "second")).handoffToken))
      .handle;
    const [first, again] = await Promise.all([
      accepted(resolve(f, "concurrent")),
      accepted(resolve(f, "concurrent")),
      accepted(toReference(f, second, "concurrent")),
    ]);
    expect(again).toEqual(first);
    expect(
      await db.$count(
        schema.identification,
        eq(schema.identification.projectId, f.projectId),
      ),
    ).toBe(2);
  });
});

describe("app settings in the capture response", () => {
  const appSettings = (
    f: Fixture,
    settings: Partial<typeof schema.project.$inferInsert>,
  ) =>
    db
      .update(schema.project)
      .set(settings)
      .where(eq(schema.project.id, f.projectId));
  const brand = {
    name: "Acme",
    logoUrl: "https://cdn.acme.test/logo.png",
    logoDarkUrl: null,
    iconUrl: "https://cdn.acme.test/icon.png",
    color: "#112233",
  };

  it("answers with only the handle when no store redirect is on, also with identifiers", async () => {
    const f = await fixture();
    const { handoffToken } = await arrival(f);
    const { handle } = await capture(handoffToken);
    expect(await capture(handoffToken)).toStrictEqual({ handle });
    await appSettings(f, {
      playPackageName: "com.acme.app",
      appStoreId: "1234567890",
    });
    expect(
      await capture((await arrival(f, "switches-off")).handoffToken, handle),
    ).toStrictEqual({ handle });
  });

  it("answers with the app settings, the Project's brand, and the badge", async () => {
    const f = await fixture();
    const settings = {
      playPackageName: "com.acme.app",
      appStoreId: "1234567890",
      androidRedirect: true,
      iosInterstitial: false,
    };
    await appSettings(f, {
      name: brand.name,
      logo: brand.logoUrl,
      icon: brand.iconUrl,
      brandColor: brand.color,
      ...settings,
    });
    const first = await capture((await arrival(f)).handoffToken);
    expect(first).toStrictEqual({
      handle: expect.any(String) as unknown,
      app: { ...settings, brand, showBranding: true },
    });
    // The iOS switch alone is enough; the browser's handle takes the click.
    const appStoreOnly = {
      playPackageName: null,
      androidRedirect: false,
      iosInterstitial: true,
    };
    await appSettings(f, appStoreOnly);
    expect(
      await capture((await arrival(f, "second")).handoffToken, first.handle),
    ).toStrictEqual({
      handle: first.handle,
      app: { ...settings, ...appStoreOnly, brand, showBranding: true },
    });
  });

  it("shows the badge unless the Program of the click turned it off", async () => {
    const f = await fixture();
    await appSettings(f, { appStoreId: "42", iosInterstitial: true });
    const showBadge = (value: boolean) =>
      db
        .update(schema.program)
        .set({
          config: {
            ...programConfig(f.landingPageUrl),
            widgetConfig: { ...defaultWidgetConfig, showBadge: value },
          },
        })
        .where(eq(schema.program.id, f.programId));
    let arrivals = 0;
    const branding = async () =>
      (await capture((await arrival(f, `badge-${++arrivals}`)).handoffToken))
        .app?.showBranding;
    await showBadge(false);
    expect(await branding()).toBe(false);
    await showBadge(true);
    expect(await branding()).toBe(true);
  });
});

describe("arrival rules", () => {
  it("records the next Program's touch with its own code after a re-enrollment and rejects arrivals outside any enrollment", async () => {
    const f = await fixture();
    const first = await arrival(f);
    const touches = () =>
      db
        .select()
        .from(schema.touch)
        .where(eq(schema.touch.projectId, f.projectId));
    await accepted(
      endEnrollment(f.principal, {
        projectId: f.projectId,
        enrollmentId: f.enrollmentId,
      }),
    );
    // An exact retry still returns the original result after the enrollment
    // ends.
    expect(await arrival(f)).toEqual(stored(first));
    await rejected(
      createTouch(f.principal, {
        projectId: f.projectId,
        refCode: f.code,
        sourceKey: "no-enrollment",
      }),
      "invalid",
    );
    expect(await touches()).toHaveLength(1);
    const nextProgramId = `${f.programId}-next`;
    await db.insert(schema.program).values({
      id: nextProgramId,
      projectId: f.projectId,
      name: "Next Program",
      status: "active",
      config: programConfig("https://example.test/next"),
    });
    const next = await accepted(
      enrollParticipant(f.principal, {
        projectId: f.projectId,
        participant: f.referrer,
        programId: nextProgramId,
      }),
    );
    // The code of the ended Program still records no touch.
    await rejected(
      createTouch(f.principal, {
        projectId: f.projectId,
        refCode: f.code,
        sourceKey: "old-code",
      }),
      "invalid",
    );
    const nextCode = await accepted(
      createReferralCode(f.principal, {
        projectId: f.projectId,
        participant: f.referrer,
        programId: nextProgramId,
      }),
    );
    const moved = await accepted(
      createTouch(f.principal, {
        projectId: f.projectId,
        refCode: nextCode.code,
        sourceKey: "next-enrollment",
      }),
    );
    expect(moved).toMatchObject({
      enrollmentId: next.enrollmentId,
      programId: nextProgramId,
      landingPageUrl: "https://example.test/next",
    });
    const rows = await touches();
    // The new code records the touch with the new enrollment and Program.
    expect(rows.find((touch) => touch.id === moved.touchId)).toMatchObject({
      refCodeId: nextCode.refCodeId,
      enrollmentId: next.enrollmentId,
      participantId: f.referrerParticipantId,
      programId: nextProgramId,
    });
    expect(await arrival(f)).toEqual(stored(first));
  });

  it("resolves a bare code from the referral enrollment, not a loyalty one", async () => {
    const f = await fixture();
    await createLoyaltyProgram(db, f.projectId, [f.referrerParticipantId]);
    expect(await arrival(f, "with-loyalty")).toMatchObject({
      enrollmentId: f.enrollmentId,
      programId: f.programId,
    });
    // With the referral enrollment ended, the loyalty enrollment records no
    // touch.
    await accepted(
      endEnrollment(f.principal, {
        projectId: f.projectId,
        enrollmentId: f.enrollmentId,
      }),
    );
    await rejected(
      createTouch(f.principal, {
        projectId: f.projectId,
        refCode: f.code,
        sourceKey: "loyalty-only",
      }),
      "invalid",
    );
  });

  const programDay = 86_400_000;
  const rejectedPrograms: {
    label: string;
    change: Partial<typeof schema.program.$inferInsert>;
  }[] = [
    { label: "no landing page", change: { config: programConfig() } },
    {
      label: "a non-HTTP(S) landing page",
      change: { config: programConfig("ftp://example.test/landing") },
    },
    { label: "a paused Program", change: { status: "paused" } },
    {
      label: "a Program that has not started",
      change: { startDate: new Date(Date.now() + programDay) },
    },
    {
      label: "a Program that has ended",
      change: { endDate: new Date(Date.now() - programDay) },
    },
  ];
  it.each(rejectedPrograms)(
    "rejects an arrival with $label and records no touch",
    async ({ change }) => {
      const f = await fixture();
      await db
        .update(schema.program)
        .set(change)
        .where(eq(schema.program.id, f.programId));
      await rejected(
        createTouch(f.principal, { projectId: f.projectId, refCode: f.code }),
        "invalid",
      );
      expect(
        await db
          .select()
          .from(schema.touch)
          .where(eq(schema.touch.projectId, f.projectId)),
      ).toEqual([]);
    },
  );

  it("serializes arrival retries without creating or refreshing touches", async () => {
    const f = await fixture();
    const arrivals = await Promise.all([arrival(f), arrival(f), arrival(f)]);
    // One call records the arrival; the others retry it.
    expect(arrivals.filter((a) => a.landingPageUrl)).toHaveLength(1);
    expect(arrivals.map(stored)).toEqual(Array(3).fill(stored(arrivals[0])));
  });
});

// Lock order rule R3 (README): a capture locks its code owner FOR KEY SHARE.
describe("code-owner lock of a capture", () => {
  const touches = (f: Awaited<ReturnType<typeof fixture>>) =>
    db
      .select()
      .from(schema.touch)
      .where(eq(schema.touch.projectId, f.projectId));

  it("makes an enrollment end wait for a capture that holds the code-owner lock", async () => {
    const f = await fixture();
    // The capture reads the Program FOR SHARE after its code-owner lock.
    const program = hold(db, (tx) =>
      tx
        .select({ id: schema.program.id })
        .from(schema.program)
        .where(eq(schema.program.id, f.programId))
        .for("update"),
    );
    const holder = await program.pid;
    const capture = arrival(f, "held-arrival");
    let ended: Promise<{ endsAt: string | null }> | undefined;
    try {
      await expect
        .poll(async () => (await waitingFor(db, holder)).length, {
          timeout: 3000,
        })
        .toBe(1);
      const [capturing] = await waitingFor(db, holder);
      if (capturing === undefined) throw new Error("Missing capture PID");
      ended = accepted(
        endEnrollment(f.principal, {
          projectId: f.projectId,
          enrollmentId: f.enrollmentId,
        }),
      );
      // The Program write lock waits for the key-share lock of the capture.
      await expect
        .poll(async () => (await waitingFor(db, capturing)).length, {
          timeout: 3000,
        })
        .toBe(1);
    } finally {
      await program.release();
    }
    const touch = await capture;
    expect(touch.enrollmentId).toBe(f.enrollmentId);
    const { endsAt } = await ended;
    expect(Date.parse(endsAt!)).toBeGreaterThan(Date.parse(touch.occurredAt));
  });

  it("makes a capture wait for an enrollment end, then refuse the arrival", async () => {
    const f = await fixture();
    // A Program write that ends the enrollment of the code owner.
    const end = hold(db, async (tx) => {
      await lockProgramParticipant(tx, f.projectId, f.referrerParticipantId);
      const endsAt = await serverNow(tx);
      await tx
        .update(schema.programEnrollment)
        .set({ endsAt, updatedAt: endsAt })
        .where(
          and(
            eq(schema.programEnrollment.projectId, f.projectId),
            eq(schema.programEnrollment.id, f.enrollmentId),
          ),
        );
    });
    const holder = await end.pid;
    let refused: Promise<void> | undefined;
    try {
      refused = rejected(
        createTouch(f.principal, {
          projectId: f.projectId,
          refCode: f.code,
          sourceKey: "after-end",
        }),
        "invalid",
      );
      await expect
        .poll(async () => (await waitingFor(db, holder)).length, {
          timeout: 3000,
        })
        .toBe(1);
    } finally {
      await end.release();
    }
    await refused;
    expect(await touches(f)).toEqual([]);
  });

  it("does not wait for the party lock of its code owner or for another capture", async () => {
    const f = await fixture();
    // The intake or attribution pass of the code owner, and another capture.
    const party = hold(db, (tx) =>
      lockParty(tx, f.projectId, f.referrerParticipantId, "no key update"),
    );
    const capture = hold(db, (tx) =>
      lockCodeOwners(tx, f.projectId, [f.referrerParticipantId]),
    );
    try {
      await Promise.all([party.pid, capture.pid]);
      const touch = await Promise.race([
        arrival(f, "beside-locks"),
        sleep(3000, "waited"),
      ]);
      expect(touch).toMatchObject({ enrollmentId: f.enrollmentId });
    } finally {
      await party.release();
      await capture.release();
    }
  });
});

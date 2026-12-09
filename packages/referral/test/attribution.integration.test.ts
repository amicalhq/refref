import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import type { ParticipantRef } from "@refref/api-contracts/v1";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  onTestFinished,
} from "vitest";
import {
  clockSkew,
  startPostgres,
} from "../../coredb/test/disposable-postgres.js";
import {
  createWorkspaceProject,
  migratedDatabase,
} from "../../coredb/test/tenant-world.js";
import { intakeEvent } from "../src/events.js";
import { submitPaidHistory } from "../src/evidence.js";
import { identifyHandle, identifyParty } from "../src/identify.js";
import { lockCodeOwners, lockParty } from "../src/participants.js";
import { endEnrollment, serverNow } from "../src/programs.js";
import { processAttributionBatch } from "../src/processing.js";
import { voidReferral } from "../src/referral-void.js";
import {
  apiSourceKey,
  principalRef,
  retryAt,
  type Principal,
  type ReferralError,
} from "../src/service.js";
import { intakeSubscriptionFact } from "../src/subscriptions.js";
import { hold, lockWaiters, waitingFor } from "./helpers.js";
import { processed } from "./tenant-facts.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let client: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
let sequence = 0;
const secret = "attribution-integration-project-signing-secret";
const day = 86_400_000;
const baseline = Date.now() - 400 * day;
const at = (days: number) => new Date(baseline + days * day);
const ms = (date: Date, offset: number) => new Date(date.getTime() + offset);

beforeAll(async () => {
  cluster = await startPostgres();
  client = await migratedDatabase(cluster, "attribution");
  db = drizzle(client, { schema });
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

async function fixture(refereeMustBeNew = false) {
  const { workspaceId, projectId, programId } = await createWorkspaceProject(
    client,
    `attribution-${++sequence}`,
    secret,
  );
  const principal: Principal = {
    workspaceId,
    kind: "api_key",
    id: "trusted-attribution-backend",
    environment: "live",
  };
  // Historical fixtures represent records legitimately created at their
  // original server times. Ordinary policy/enrollment/capture APIs cannot
  // backdate them. The API source exists from the first policy, so its signups
  // can bind.
  //
  const [source] = await db
    .insert(schema.sourceNamespace)
    .values({
      projectId,
      ...apiSourceKey,
      createdAt: at(0),
    })
    .returning();
  if (!source) throw new Error("Missing source");
  await db.insert(schema.attributionPolicyVersion).values({
    projectId,
    version: 1,
    publishedAt: at(0),
    effectiveAt: at(0),
    windowDays: 90,
    selectionMode: "last_touch",
    preservationMode: "preserve_recorded_lead",
    author: principalRef(principal),
    changeNote: "Historical fixture policy",
    refereeMustBeNew,
  });
  return {
    principal,
    projectId,
    programId,
    sourceNamespaceId: source.id,
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
/** The group participant of the facts of a fixture, unless a test names another. */
const referee: ParticipantRef = { kind: "group", externalId: "referee" };
const individual = (externalId: string): ParticipantRef => ({
  kind: "individual",
  externalId,
});
/** A participant row, as intake or the Widget would create it. */
async function historicalParticipant(
  f: Fixture,
  ref: ParticipantRef = individual(randomUUID()),
) {
  const id = randomUUID();
  await db.insert(schema.participant).values({
    id,
    projectId: f.projectId,
    ...ref,
    provenance: { principal: "system:seed", operation: "attribution-test" },
  });
  return id;
}
/** A participant and the one code that it owns. */
type Owner = { participantId: string; refCodeId: string };
/**
 * A new code owner, or the code of the participant that `ref` names, in
 * `programId` (one code per participant and Program).
 */
async function historicalCodeOwner(
  f: Fixture,
  ref?: ParticipantRef,
  programId = f.programId,
): Promise<Owner> {
  const participantId = await historicalParticipant(f, ref);
  const refCodeId = randomUUID();
  await db.insert(schema.referralCode).values({
    id: refCodeId,
    projectId: f.projectId,
    participantId,
    programId,
    code: refCodeId,
  });
  return { participantId, refCodeId };
}
type Enrollment = { enrollmentId: string; programId: string };
async function historicalEnrollment(
  f: Fixture,
  participantId: string,
  {
    startsAt = at(0),
    endsAt,
    programId = f.programId,
  }: { startsAt?: Date; endsAt?: Date; programId?: string } = {},
): Promise<Enrollment> {
  const enrollmentId = randomUUID();
  await db.insert(schema.programEnrollment).values({
    id: enrollmentId,
    projectId: f.projectId,
    participantId,
    programId,
    startsAt,
    endsAt,
  });
  return { enrollmentId, programId };
}
type TouchOptions = {
  startsAt?: Date;
  endsAt?: Date;
  touchId?: string;
  /** Reuses a code owner and its code; the default is a new code owner. */
  owner?: Owner;
  /** Reuses an enrollment of `owner`; the default is a new enrollment. */
  enrollment?: Enrollment;
};
async function historicalTouch(
  f: Fixture,
  occurredAt: Date,
  {
    startsAt = at(0),
    endsAt,
    touchId = randomUUID(),
    owner,
    enrollment,
  }: TouchOptions = {},
) {
  const { participantId, refCodeId } = owner ?? (await historicalCodeOwner(f));
  const { enrollmentId, programId } =
    enrollment ??
    (await historicalEnrollment(f, participantId, { startsAt, endsAt }));
  // A click, which a handoff exchange attaches to a handle.
  await db.insert(schema.touch).values({
    id: touchId,
    projectId: f.projectId,
    kind: "click",
    refCodeId,
    enrollmentId,
    participantId,
    programId,
    occurredAt,
    receivedAt: occurredAt,
    sourceKey: touchId,
    handoffDigest: touchId,
  });
  return { touchId, enrollmentId, participantId, refCodeId, programId };
}
/**
 * The browser of `touchIds` identified to `participant` at `identifiedAt`:
 * a new handle takes the clicks that no handle holds yet,
 * and the identification closes it. The historical clicks have no live
 * handoff, so the fixture attaches them directly. No clicks, no handle.
 */
async function identified(
  f: Fixture,
  participant: ParticipantRef,
  touchIds: string[] | undefined,
  identifiedAt: Date,
) {
  if (!touchIds?.length) return undefined;
  const handleId = randomUUID();
  await db
    .insert(schema.handle)
    .values({ id: handleId, projectId: f.projectId, kind: "browser" });
  await db
    .update(schema.touch)
    .set({ handleId, attachedAt: sql`${schema.touch.occurredAt}` })
    .where(
      and(inArray(schema.touch.id, touchIds), isNull(schema.touch.handleId)),
    );
  await accepted(
    identifyHandle(f.principal, {
      projectId: f.projectId,
      handle: handleId,
      participant,
      observedAt: identifiedAt.toISOString(),
    }),
  );
  return handleId;
}
async function signup(
  f: Fixture,
  sourceEventId: string,
  occurredAt: Date,
  touchIds?: string[],
  participant = referee,
  actor?: ParticipantRef,
) {
  // The account is created, and its browser identified, at the signup.
  await identified(f, participant, touchIds, occurredAt);
  return accepted(
    intakeEvent(f.principal, {
      type: "signup",
      projectId: f.projectId,
      sourceEventId,
      participant,
      actor,
      occurredAt: occurredAt.toISOString(),
    }),
  );
}
/**
 * The browser of `touchIds` identified at `identifiedAt` to the reference
 * `key` of a flow that started there.
 */
async function identifiedToReference(
  f: Fixture,
  key: string,
  touchIds: string[],
  identifiedAt: Date,
) {
  const handleId = randomUUID();
  await db
    .insert(schema.handle)
    .values({ id: handleId, projectId: f.projectId, kind: "browser" });
  await db
    .update(schema.touch)
    .set({ handleId, attachedAt: sql`${schema.touch.occurredAt}` })
    .where(inArray(schema.touch.id, touchIds));
  await accepted(
    identifyHandle(f.principal, {
      projectId: f.projectId,
      handle: handleId,
      reference: { key },
      observedAt: identifiedAt.toISOString(),
    }),
  );
  return handleId;
}
/** The account of the flow exists: its reference resolves to `participant`. */
const resolveReference = (f: Fixture, key: string, participant = referee) =>
  accepted(
    identifyHandle(f.principal, {
      projectId: f.projectId,
      reference: { key },
      participant,
    }),
  );
/** A signup with the referral code that the referee entered. */
function codeSignup(
  f: Fixture,
  sourceEventId: string,
  occurredAt: Date,
  refCode: string,
  participant = referee,
) {
  return accepted(
    intakeEvent(f.principal, {
      type: "signup",
      projectId: f.projectId,
      sourceEventId,
      participant,
      occurredAt: occurredAt.toISOString(),
      refCode,
    }),
  );
}
/** The code touches of an Event. */
const codeTouches = (eventId: string) =>
  db.select().from(schema.touch).where(eq(schema.touch.eventId, eventId));
/** A one-time purchase; its browser is identified at the purchase. */
async function purchase(
  f: Fixture,
  invoice: string,
  occurredAt: Date,
  touchIds?: string[],
  participant = referee,
) {
  await identified(f, participant, touchIds, occurredAt);
  return accepted(
    intakeEvent(f.principal, {
      type: "purchase",
      projectId: f.projectId,
      participant,
      purchase: {
        resourceType: "invoice",
        externalResourceId: invoice,
        paidAt: occurredAt.toISOString(),
        currency: "USD",
        currencyExponent: 2,
        paidAmountMinor: "10000",
        taxMinor: "0",
        commissionableAmountMinor: "10000",
      },
    }),
  );
}
/** `sourceFactId` is undefined for a commencement, whose key the server derives. */
async function subscriptionFact(
  f: Fixture,
  sourceFactId: string | undefined,
  occurredAt: Date,
  fields: Record<string, unknown>,
) {
  return accepted(
    intakeSubscriptionFact(f.principal, {
      projectId: f.projectId,
      ...(sourceFactId === undefined ? {} : { sourceFactId }),
      participant: referee,
      externalSubscriptionId: "contract",
      occurredAt: occurredAt.toISOString(),
      ...fields,
    }),
  );
}
async function start(
  f: Fixture,
  occurredAt: Date,
  touchIds: string[],
  subscription = "contract",
) {
  await identified(f, referee, touchIds, occurredAt);
  return subscriptionFact(f, undefined, occurredAt, {
    kind: "subscription.started",
    commencementPhase: "active",
    externalSubscriptionId: subscription,
  });
}
/** The Referral of the referee `participantId`. */
async function referrals(participantId: string) {
  return db
    .select()
    .from(schema.referral)
    .where(eq(schema.referral.refereeParticipantId, participantId));
}
/** The code of the participant of the facts, so that its touch is a self touch. */
const selfOwner = (f: Fixture) => historicalCodeOwner(f, referee);
async function renewal(
  f: Fixture,
  occurredAt: Date,
  {
    invoice = "invoice-renewal",
    subscription = "contract",
    providerSubscriptionId,
  }: {
    invoice?: string;
    subscription?: string;
    providerSubscriptionId?: string;
  } = {},
) {
  return accepted(
    intakeEvent(f.principal, {
      type: "purchase",
      projectId: f.projectId,
      participant: referee,
      purchase: {
        resourceType: "invoice",
        externalResourceId: invoice,
        externalSubscriptionId: subscription,
        externalProviderSubscriptionId: providerSubscriptionId,
        paidAt: occurredAt.toISOString(),
        currency: "USD",
        currencyExponent: 2,
        paidAmountMinor: "10000",
        taxMinor: "0",
        commissionableAmountMinor: "10000",
      },
    }),
  );
}
const batch = (f: Fixture) =>
  processAttributionBatch(f.principal, {
    projectId: f.projectId,
    limit: 100,
    now: new Date(Date.now() + day),
  });
const process = (f: Fixture) => processed(db, batch(f));
async function decision(eventId: string) {
  return (
    await db
      .select()
      .from(schema.conversionAttribution)
      .where(eq(schema.conversionAttribution.eventId, eventId))
  )[0];
}
async function event(eventId: string) {
  return (
    await db.select().from(schema.event).where(eq(schema.event.id, eventId))
  )[0];
}
async function subscription(subscriptionId: string) {
  return (
    await db
      .select()
      .from(schema.subscription)
      .where(eq(schema.subscription.id, subscriptionId))
  )[0];
}

describe("canonical attribution processing", () => {
  // Every row identifies the browser at its signup at at(100), where the
  // window ends. Enrollment defaults to [at(0), open).
  it.each<{ label: string; touchAt: Date; eligible: boolean } & TouchOptions>([
    {
      label: "one millisecond inside 90 days",
      touchAt: ms(at(10), 1),
      eligible: true,
    },
    // "At most 90 days" includes the 90th day.
    { label: "exactly 90 days", touchAt: at(10), eligible: true },
    {
      label: "90 days plus one millisecond",
      touchAt: ms(at(10), -1),
      eligible: false,
    },
    { label: "a touch at the fact instant", touchAt: at(100), eligible: true },
    {
      label: "a touch one millisecond after the fact",
      touchAt: ms(at(100), 1),
      eligible: false,
    },
    {
      label: "touch after the binding fact",
      touchAt: at(101),
      eligible: false,
    },
    {
      label: "a touch at enrollment start",
      touchAt: at(50),
      startsAt: at(50),
      eligible: true,
    },
    {
      label: "a touch one millisecond before enrollment start",
      touchAt: ms(at(50), -1),
      startsAt: at(50),
      eligible: false,
    },
    // A touch at or after the end also puts the later fact after the end.
    {
      label: "a touch at enrollment end",
      touchAt: at(95),
      endsAt: at(95),
      eligible: false,
    },
    {
      label: "a fact one millisecond before enrollment end",
      touchAt: at(95),
      endsAt: ms(at(100), 1),
      eligible: true,
    },
    {
      label: "a fact at enrollment end",
      touchAt: at(95),
      endsAt: at(100),
      eligible: false,
    },
  ])(
    "applies the window and enrollment to $label",
    async ({ touchAt, eligible, ...options }) => {
      const f = await fixture();
      const touch = await historicalTouch(f, touchAt, options);
      const conversion = await signup(f, "conversion", at(100), [
        touch.touchId,
      ]);
      await process(f);
      expect(await decision(conversion.eventId)).toMatchObject({
        outcome: eligible ? "attributed" : "unattributed",
        referrerParticipantId: eligible ? touch.participantId : null,
        method: "last_touch",
        reason: eligible ? "latest_eligible_touch" : "no_eligible_touch",
        inputs: {
          candidateTouchIds: [touch.touchId],
          eligibleTouchIds: eligible ? [touch.touchId] : [],
          occurredAt: at(100).toISOString(),
          windowDays: 90,
        },
      });
      expect(await referrals(conversion.participantId)).toMatchObject(
        eligible ? [{ touchId: touch.touchId }] : [],
      );
      expect(await event(conversion.eventId)).toMatchObject({
        processingState: "pending",
        processingReason: "reward_evaluation_pending",
      });
    },
  );

  it("breaks an equal-time tie by the greatest touch ID, not by attach order", async () => {
    const f = await fixture();
    const prefix = randomUUID();
    const a = await historicalTouch(f, at(90), { touchId: `${prefix}-a` });
    const b = await historicalTouch(f, at(90), { touchId: `${prefix}-b` });
    const c = await historicalTouch(f, at(90), { touchId: `${prefix}-c` });
    const conversion = await signup(f, "conversion", at(100), [
      a.touchId,
      c.touchId,
      b.touchId,
    ]);
    await process(f);
    expect(await decision(conversion.eventId)).toMatchObject({
      outcome: "attributed",
      referrerParticipantId: c.participantId,
      reason: "latest_eligible_touch",
      inputs: {
        candidateTouchIds: [a.touchId, b.touchId, c.touchId],
        eligibleTouchIds: [c.touchId, b.touchId, a.touchId],
      },
    });
    expect(await referrals(conversion.participantId)).toMatchObject([
      { touchId: c.touchId },
    ]);
  });

  it("takes no new referral for a paused or an ended Program", async () => {
    for (const change of [
      { status: "paused" as const },
      { status: "ended" as const, endDate: at(95) },
    ]) {
      const f = await fixture();
      const click = await historicalTouch(f, at(90));
      await db
        .update(schema.program)
        .set(change)
        .where(eq(schema.program.id, f.programId));
      const conversion = await signup(f, "conversion", at(100), [
        click.touchId,
      ]);
      await process(f);
      expect(await decision(conversion.eventId)).toMatchObject({
        outcome: "unattributed",
        inputs: { candidateTouchIds: [click.touchId], eligibleTouchIds: [] },
      });
      expect(await referrals(conversion.participantId)).toEqual([]);
    }
  });

  it("filters a newer ended enrollment before selecting the older eligible touch", async () => {
    const f = await fixture();
    const older = await historicalTouch(f, at(20));
    const newer = await historicalTouch(f, at(30), { endsAt: at(40) });
    const conversion = await signup(f, "conversion", at(50), [
      older.touchId,
      newer.touchId,
    ]);
    await process(f);
    expect(await decision(conversion.eventId)).toMatchObject({
      outcome: "attributed",
      referrerParticipantId: older.participantId,
    });
    expect(await referrals(conversion.participantId)).toMatchObject([
      { touchId: older.touchId },
    ]);
  });

  it("keeps one code across enrollments and credits only the touch's own enrollment", async () => {
    const f = await fixture();
    const owner = await historicalCodeOwner(f);
    const programB = randomUUID();
    await db.insert(schema.program).values({
      id: programB,
      projectId: f.projectId,
      name: "Program B",
      status: "active",
    });
    const a = await historicalEnrollment(f, owner.participantId, {
      endsAt: at(40),
    });
    const b = await historicalEnrollment(f, owner.participantId, {
      startsAt: at(40),
      programId: programB,
    });
    const touchA = await historicalTouch(f, at(30), { owner, enrollment: a });
    // The code of the owner in Program B (one code per Program).
    const ownerB = {
      participantId: owner.participantId,
      refCodeId: randomUUID(),
    };
    await db.insert(schema.referralCode).values({
      id: ownerB.refCodeId,
      projectId: f.projectId,
      participantId: owner.participantId,
      programId: programB,
      code: ownerB.refCodeId,
    });
    const touchB = await historicalTouch(f, at(60), {
      owner: ownerB,
      enrollment: b,
    });
    const crossing = await signup(
      f,
      "crossing",
      at(50),
      [touchA.touchId],
      individual("crossing-referee"),
    );
    const inside = await signup(
      f,
      "inside",
      at(70),
      [touchB.touchId],
      individual("inside-referee"),
    );
    await process(f);
    expect(await decision(crossing.eventId)).toMatchObject({
      outcome: "unattributed",
      reason: "no_eligible_touch",
    });
    expect(await decision(inside.eventId)).toMatchObject({
      outcome: "attributed",
      referrerParticipantId: owner.participantId,
      enrollmentId: b.enrollmentId,
      programId: programB,
    });
    expect(await referrals(inside.participantId)).toMatchObject([
      {
        touchId: touchB.touchId,
        enrollmentId: b.enrollmentId,
        programId: programB,
      },
    ]);
  });

  it("does not let a newer self touch hide another code owner's older touch", async () => {
    const f = await fixture();
    const genuine = await historicalTouch(f, at(20));
    const self = await historicalTouch(f, at(30), {
      owner: await selfOwner(f),
    });
    const conversion = await signup(f, "conversion", at(40), [
      genuine.touchId,
      self.touchId,
    ]);
    await process(f);
    expect(conversion.participantId).toBe(self.participantId);
    expect(await decision(conversion.eventId)).toMatchObject({
      outcome: "attributed",
      referrerParticipantId: genuine.participantId,
      reason: "latest_eligible_touch",
      inputs: {
        eligibleTouchIds: [genuine.touchId],
        selfExcludedTouchIds: [self.touchId],
      },
    });
  });

  it("leaves an Event with only self touches unattributed, so a later genuine touch can bind", async () => {
    const f = await fixture();
    const self = await historicalTouch(f, at(20), {
      owner: await selfOwner(f),
    });
    const first = await signup(f, "self-only", at(30), [self.touchId]);
    await process(f);
    expect(await decision(first.eventId)).toMatchObject({
      outcome: "unattributed",
      method: "last_touch",
      reason: "self_touch_excluded",
      inputs: { eligibleTouchIds: [], selfExcludedTouchIds: [self.touchId] },
    });
    expect(await referrals(first.participantId)).toEqual([]);
    const genuine = await historicalTouch(f, at(40));
    const later = await purchase(f, "genuine", at(50), [genuine.touchId]);
    await process(f);
    expect(await decision(later.eventId)).toMatchObject({
      outcome: "attributed",
      referrerParticipantId: genuine.participantId,
      reason: "latest_eligible_touch",
    });
    expect(await referrals(first.participantId)).toMatchObject([
      { touchId: genuine.touchId },
    ]);
  });

  it("gives a commencement with only self touches an unattributed origin that its renewal inherits", async () => {
    const f = await fixture();
    const self = await historicalTouch(f, at(5), { owner: await selfOwner(f) });
    const commenced = await start(f, at(10), [self.touchId]);
    await process(f);
    expect(
      await db
        .select()
        .from(schema.subscription)
        .where(eq(schema.subscription.id, commenced.subscriptionId)),
    ).toMatchObject([
      {
        originState: "unattributed",
        originReferralId: null,
        originReason: "self_touch_excluded",
        originInputs: { selfExcludedTouchIds: [self.touchId] },
      },
    ]);
    const paid = await renewal(f, at(200));
    await process(f);
    expect(await decision(paid.eventId)).toMatchObject({
      outcome: "unattributed",
      method: "subscription_origin",
      subscriptionId: commenced.subscriptionId,
    });
  });

  // Only the participant of the fact makes a self touch.
  it.each([
    {
      label: "the actor of the fact is the code owner",
      owner: individual("alice"),
      actor: individual("alice"),
    },
    {
      label: "the code owner is a person of the referee group",
      owner: individual("alice"),
      actor: individual("carol"),
    },
    {
      label:
        "the code owner has the external ID of the referee with another kind",
      owner: individual("referee"),
      actor: undefined,
    },
  ])("excludes no touch when $label", async ({ owner: ownerRef, actor }) => {
    const f = await fixture();
    const owner = await historicalCodeOwner(f, ownerRef);
    const touch = await historicalTouch(f, at(20), { owner });
    const conversion = await signup(
      f,
      "conversion",
      at(30),
      [touch.touchId],
      referee,
      actor,
    );
    await process(f);
    expect(await decision(conversion.eventId)).toMatchObject({
      outcome: "attributed",
      referrerParticipantId: owner.participantId,
      reason: "latest_eligible_touch",
      inputs: { selfExcludedTouchIds: [] },
    });
    expect(await referrals(conversion.participantId)).toMatchObject([
      {
        referrerParticipantId: owner.participantId,
        refereeParticipantId: conversion.participantId,
      },
    ]);
  });

  it("excludes an individual referee's touch of its own code", async () => {
    const f = await fixture();
    const person = individual("person");
    const self = await historicalTouch(f, at(20), {
      owner: await historicalCodeOwner(f, person),
    });
    const conversion = await signup(
      f,
      "conversion",
      at(30),
      [self.touchId],
      person,
      person,
    );
    await process(f);
    expect(await decision(conversion.eventId)).toMatchObject({
      outcome: "unattributed",
      reason: "self_touch_excluded",
      inputs: { eligibleTouchIds: [], selfExcludedTouchIds: [self.touchId] },
    });
    expect(await referrals(conversion.participantId)).toEqual([]);
  });

  // A self touch that fails the window or enrollment check is not a self
  // exclusion: the result says that no referral activity was eligible.
  it.each([
    { label: "outside the window", touchAt: at(5), endsAt: undefined },
    { label: "in an ended enrollment", touchAt: at(20), endsAt: at(25) },
  ])(
    "keeps no_eligible_touch for a self touch $label",
    async ({ touchAt, endsAt }) => {
      const f = await fixture();
      const self = await historicalTouch(f, touchAt, {
        endsAt,
        owner: await selfOwner(f),
      });
      const conversion = await signup(f, "conversion", at(100), [self.touchId]);
      await process(f);
      expect(await decision(conversion.eventId)).toMatchObject({
        outcome: "unattributed",
        reason: "no_eligible_touch",
        inputs: { eligibleTouchIds: [], selfExcludedTouchIds: [] },
      });
    },
  );

  it("ends the window at the identification, not at the fact", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, at(10));
    await identified(f, referee, [touch.touchId], at(50));
    // The signup comes long after the 90 days of the click.
    const conversion = await signup(f, "verified-later", at(200));
    await process(f);
    expect(await decision(conversion.eventId)).toMatchObject({
      outcome: "attributed",
      referrerParticipantId: touch.participantId,
      inputs: {
        candidateTouchIds: [touch.touchId],
        eligibleTouchIds: [touch.touchId],
      },
    });
  });

  it("decides a fact with the identifications received by its arrival, and never waits for one", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, at(20));
    // The signup arrives before the browser is identified.
    const early = await signup(f, "early", at(30));
    await identified(f, referee, [touch.touchId], at(30));
    const later = await purchase(f, "later", at(40));
    await process(f);
    expect(await decision(early.eventId)).toMatchObject({
      outcome: "unattributed",
      reason: "no_eligible_touch",
      inputs: { identificationIds: [], candidateTouchIds: [] },
    });
    const [lead] = await referrals(early.participantId);
    expect(lead).toMatchObject({
      touchId: touch.touchId,
      touchKind: "click",
      bindingEventId: later.eventId,
    });
    expect(await decision(later.eventId)).toMatchObject({
      outcome: "attributed",
      referralId: lead?.id,
      reason: "latest_eligible_touch",
    });
  });

  it("counts an identification sent with its signup in one transaction", async () => {
    const f = await fixture();
    // A recent click on a handle that the browser holds.
    const touch = await historicalTouch(f, new Date(Date.now() - 60_000));
    const handleId = randomUUID();
    await db
      .insert(schema.handle)
      .values({ id: handleId, projectId: f.projectId, kind: "browser" });
    await db
      .update(schema.touch)
      .set({ handleId, attachedAt: sql`${schema.touch.occurredAt}` })
      .where(eq(schema.touch.id, touch.touchId));
    const conversion = await accepted(
      intakeEvent(f.principal, {
        type: "signup",
        projectId: f.projectId,
        sourceEventId: "inline",
        participant: referee,
        occurredAt: (await serverNow(db)).toISOString(),
        identify: { handle: handleId },
      }),
    );
    expect(conversion).toMatchObject({ identified: true });
    const [row] = await db
      .select()
      .from(schema.identification)
      .where(eq(schema.identification.handleId, handleId));
    // Each receipt is the time of its insert: the identification is
    // received before the Event of its transaction.
    const [order] = await db.execute<{ before: boolean }>(sql`
      SELECT i.received_at < e.received_at AS before
      FROM identification i, event e
      WHERE i.handle_id = ${handleId} AND e.id = ${conversion.eventId}`);
    expect(order?.before).toBe(true);
    expect(row?.identifiedAt).toEqual(row?.receivedAt);
    await process(f);
    expect(await decision(conversion.eventId)).toMatchObject({
      outcome: "attributed",
      referrerParticipantId: touch.participantId,
      inputs: { identificationIds: [row?.id], handleIds: [handleId] },
    });
  });

  it("makes the referral of a signup without a key or a time, whose time is the receipt", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, new Date(Date.now() - 60_000));
    const handleId = randomUUID();
    await db
      .insert(schema.handle)
      .values({ id: handleId, projectId: f.projectId, kind: "browser" });
    await db
      .update(schema.touch)
      .set({ handleId, attachedAt: sql`${schema.touch.occurredAt}` })
      .where(eq(schema.touch.id, touch.touchId));
    const conversion = await accepted(
      intakeEvent(f.principal, {
        type: "signup",
        projectId: f.projectId,
        participant: referee,
        identify: { handle: handleId },
      }),
    );
    await process(f);
    // The referral pins its binding Event by its time, which RefRef keeps in
    // milliseconds like every fact time.
    const [referral] = await db
      .select()
      .from(schema.referral)
      .where(eq(schema.referral.bindingEventId, conversion.eventId));
    expect(referral).toMatchObject({
      referrerParticipantId: touch.participantId,
      touchId: touch.touchId,
    });
  });

  it("does not count an identification that a fact of the participant preceded", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, new Date(Date.now() - day));
    const handleId = randomUUID();
    await db
      .insert(schema.handle)
      .values({ id: handleId, projectId: f.projectId, kind: "browser" });
    await db
      .update(schema.touch)
      .set({ handleId, attachedAt: sql`${schema.touch.occurredAt}` })
      .where(eq(schema.touch.id, touch.touchId));
    const partyId = await historicalParticipant(f, referee);
    // The identification starts its transaction first, but a purchase takes
    // the party lock and commits before it.
    const started = Promise.withResolvers<void>();
    const proceed = Promise.withResolvers<void>();
    const identification = db.transaction(async (tx) => {
      await tx.execute(sql`SELECT now()`);
      started.resolve();
      await proceed.promise;
      const party = await lockParty(tx, f.projectId, partyId, "no key update");
      return identifyParty(tx, f.principal, party, { handle: handleId });
    });
    await started.promise;
    const sale = await purchase(
      f,
      "before-identification",
      await serverNow(db),
    );
    proceed.resolve();
    await identification;
    const [order] = await db.execute<{ after: boolean }>(sql`
      SELECT i.received_at > e.received_at AS after
      FROM identification i, event e
      WHERE i.handle_id = ${handleId} AND e.id = ${sale.eventId}`);
    expect(order?.after).toBe(true);
    await process(f);
    expect(await decision(sale.eventId)).toMatchObject({
      outcome: "unattributed",
      reason: "no_eligible_touch",
      inputs: { identificationIds: [] },
    });
  });

  it("does not let a future fact that arrived before the binding fact use the referral", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, new Date(Date.now() - day));
    // A purchase that will be paid shortly arrives before any identification.
    const paidAt = new Date((await serverNow(db)).getTime() + 1500);
    const early = await purchase(f, "paid-soon", paidAt);
    const lead = await signup(f, "lead", await serverNow(db), [touch.touchId]);
    await process(f);
    const [referral] = await referrals(lead.participantId);
    expect(referral).toMatchObject({ bindingEventId: lead.eventId });
    expect(await decision(early.eventId)).toBeUndefined();
    await sleep(
      Math.max(0, paidAt.getTime() - (await serverNow(db)).getTime()) + 50,
    );
    await process(f);
    expect(await decision(early.eventId)).toMatchObject({
      outcome: "unattributed",
      referralId: null,
      method: "preserved_referral",
      reason: "predates_recorded_lead",
      inputs: { referralId: referral?.id, receivedBeforeBinding: true },
    });
  });

  it("does not let a signup older than its source qualify, but decides a purchase", async () => {
    const f = await fixture();
    // The API source of this Project starts later than the facts below.
    await db
      .update(schema.sourceNamespace)
      .set({ createdAt: at(50) })
      .where(eq(schema.sourceNamespace.projectId, f.projectId));
    const touch = await historicalTouch(f, at(20));
    await identified(f, referee, [touch.touchId], at(30));
    const fact = (body: Record<string, unknown>) =>
      accepted(
        intakeEvent(f.principal, {
          projectId: f.projectId,
          participant: referee,
          ...body,
        }),
      );
    const imported = await fact({
      type: "signup",
      sourceEventId: "imported",
      occurredAt: at(40).toISOString(),
    });
    await process(f);
    expect(await decision(imported.eventId)).toMatchObject({
      outcome: "unattributed",
      method: "customer_eligibility",
      reason: "predates_source_namespace",
      inputs: {
        occurredAt: at(40).toISOString(),
        sourceNamespaceCreatedAt: at(50).toISOString(),
      },
    });
    const paid = await fact({
      type: "purchase",
      purchase: {
        resourceType: "invoice",
        externalResourceId: "imported-invoice",
        paidAt: at(45).toISOString(),
        currency: "USD",
        currencyExponent: 2,
        paidAmountMinor: "100",
        taxMinor: "0",
        commissionableAmountMinor: "100",
      },
    });
    await process(f);
    expect(await decision(paid.eventId)).toMatchObject({
      outcome: "attributed",
      referrerParticipantId: touch.participantId,
    });
  });

  it("does not identify the handle of a signup older than its source, so a later purchase finds no click", async () => {
    const f = await fixture();
    // The API source of this Project starts later than the facts below.
    await db
      .update(schema.sourceNamespace)
      .set({ createdAt: at(50) })
      .where(eq(schema.sourceNamespace.projectId, f.projectId));
    // An existing user's browser holds a click on a friend's link.
    const touch = await historicalTouch(f, at(20));
    const handleId = randomUUID();
    await db
      .insert(schema.handle)
      .values({ id: handleId, projectId: f.projectId, kind: "browser" });
    await db
      .update(schema.touch)
      .set({ handleId, attachedAt: sql`${schema.touch.occurredAt}` })
      .where(eq(schema.touch.id, touch.touchId));
    const fact = (body: Record<string, unknown>) =>
      accepted(
        intakeEvent(f.principal, {
          projectId: f.projectId,
          participant: referee,
          ...body,
        }),
      );
    // The account is older than the source: its signup is not an identity
    // moment, so it identifies nothing.
    const signup = await fact({
      type: "signup",
      occurredAt: at(40).toISOString(),
      identify: { handle: handleId },
    });
    expect(signup).toMatchObject({ identified: false });
    expect(
      await db
        .select()
        .from(schema.identification)
        .where(eq(schema.identification.handleId, handleId)),
    ).toEqual([]);
    const paid = await fact({
      type: "purchase",
      purchase: {
        resourceType: "invoice",
        externalResourceId: "existing-user-invoice",
        paidAt: (await serverNow(db)).toISOString(),
        currency: "USD",
        currencyExponent: 2,
        paidAmountMinor: "100",
        taxMinor: "0",
        commissionableAmountMinor: "100",
      },
    });
    await process(f);
    expect(await decision(paid.eventId)).toMatchObject({
      outcome: "unattributed",
    });
  });

  it("finalizes facts before the first effective policy as unattributed with no policy version", async () => {
    const f = await fixture();
    const beforePolicy = ms(at(0), -1);
    const signed = await signup(f, "before-policy", beforePolicy, []);
    const commenced = await start(f, beforePolicy, []);
    // After the first policy, but it inherits an origin with no policy version.
    const renewed = await renewal(f, at(10));
    await process(f);
    const result = {
      policyVersionId: null,
      method: "policy_lookup",
      reason: "predates_attribution_policy",
      inputs: { occurredAt: beforePolicy.toISOString() },
    };
    expect(await decision(signed.eventId)).toMatchObject({
      outcome: "unattributed",
      referralId: null,
      ...result,
    });
    expect(await event(signed.eventId)).toMatchObject({
      processingReason: "reward_evaluation_pending",
    });
    expect(
      await db
        .select()
        .from(schema.subscriptionFact)
        .where(eq(schema.subscriptionFact.id, commenced.subscriptionFactId)),
    ).toMatchObject([{ processingState: "complete", processingReason: null }]);
    expect(await subscription(commenced.subscriptionId)).toMatchObject({
      originState: "unattributed",
      commencedAt: beforePolicy,
      originReferralId: null,
      originPolicyVersionId: null,
      originReason: result.reason,
      originInputs: result.inputs,
    });
    expect(await decision(renewed.eventId)).toMatchObject({
      outcome: "unattributed",
      referralId: null,
      subscriptionId: commenced.subscriptionId,
      policyVersionId: null,
      method: "subscription_origin",
      reason: "subscription_origin_preserved",
    });
  });

  it("preserves a selected lead after enrollment ends without fresh browser proof", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, at(20));
    const first = await signup(f, "first", at(30), [touch.touchId]);
    await process(f);
    const original = await decision(first.eventId);
    expect(original?.outcome).toBe("attributed");
    await accepted(
      endEnrollment(f.principal, {
        projectId: f.projectId,
        enrollmentId: touch.enrollmentId,
      }),
    );
    const later = await purchase(f, "later", await serverNow(db));
    await process(f);
    expect(await decision(later.eventId)).toMatchObject({
      outcome: "attributed",
      referralId: original!.referralId,
    });
  });

  it("inherits the same Subscription origin after 90 days without fresh proof", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, at(5));
    const commenced = await start(f, at(10), [touch.touchId]);
    await process(f);
    const [origin] = await db
      .select()
      .from(schema.subscription)
      .where(eq(schema.subscription.id, commenced.subscriptionId));
    expect(origin).toMatchObject({ originState: "attributed" });
    const paid = await renewal(f, at(200));
    await process(f);
    expect(await decision(paid.eventId)).toMatchObject({
      outcome: "attributed",
      referralId: origin!.originReferralId,
      policyVersionId: origin!.originPolicyVersionId,
      subscriptionId: commenced.subscriptionId,
    });
  });

  it("keeps an explicitly unattributed Subscription after its participant later receives a lead", async () => {
    const f = await fixture();
    const commenced = await start(f, at(10), []);
    await process(f);
    const touch = await historicalTouch(f, at(20));
    const lead = await signup(f, "lead", at(30), [touch.touchId]);
    await process(f);
    expect(await decision(lead.eventId)).toMatchObject({
      outcome: "attributed",
    });
    const paid = await renewal(f, at(200));
    await process(f);
    expect(await decision(paid.eventId)).toMatchObject({
      outcome: "unattributed",
      referralId: null,
      subscriptionId: commenced.subscriptionId,
    });
    expect(
      await db
        .select()
        .from(schema.subscription)
        .where(eq(schema.subscription.id, commenced.subscriptionId)),
    ).toMatchObject([{ originState: "unattributed", originReferralId: null }]);
  });

  it("keeps the recorded lead and Subscription origin through lifecycle facts and a final invoice", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, at(5));
    const commenced = await start(f, at(10), [touch.touchId]);
    await process(f);
    const originOf = async () =>
      (
        await db
          .select({
            id: schema.subscription.id,
            originState: schema.subscription.originState,
            originReferralId: schema.subscription.originReferralId,
            originPolicyVersionId: schema.subscription.originPolicyVersionId,
            originReason: schema.subscription.originReason,
            originInputs: schema.subscription.originInputs,
            startFactId: schema.subscription.startFactId,
            commencedAt: schema.subscription.commencedAt,
          })
          .from(schema.subscription)
          .where(eq(schema.subscription.id, commenced.subscriptionId))
      )[0];
    const origin = await originOf();
    expect(origin).toMatchObject({
      originState: "attributed",
      startFactId: commenced.subscriptionFactId,
      commencedAt: at(10),
    });
    await subscriptionFact(f, "activated:contract", at(15), {
      kind: "subscription.activated",
      externalProviderSubscriptionId: "provider-a",
    });
    await subscriptionFact(f, "paused:contract", at(40), {
      kind: "subscription.paused",
    });
    await subscriptionFact(f, "resumed:contract", at(60), {
      kind: "subscription.resumed",
    });
    await subscriptionFact(f, "resource-mapped:contract", at(70), {
      kind: "subscription.resource_mapped",
      externalProviderSubscriptionId: "provider-b",
      predecessorExternalProviderSubscriptionId: "provider-a",
      continuityEvidence: { migration: "provider-account-move" },
    });
    const mapped = await renewal(f, at(80), {
      invoice: "invoice-mapped",
      providerSubscriptionId: "provider-b",
    });
    await subscriptionFact(f, "cancelled:contract", at(100), {
      kind: "subscription.cancelled",
    });
    const final = await renewal(f, at(200), { invoice: "invoice-final" });
    await process(f);
    expect(
      await db
        .select({
          kind: schema.subscriptionFact.kind,
          processingState: schema.subscriptionFact.processingState,
        })
        .from(schema.subscriptionFact)
        .where(eq(schema.subscriptionFact.subscriptionId, origin!.id))
        .orderBy(schema.subscriptionFact.occurredAt),
    ).toEqual(
      [
        "subscription.started",
        "subscription.activated",
        "subscription.paused",
        "subscription.resumed",
        "subscription.resource_mapped",
        "subscription.cancelled",
      ].map((kind) => ({ kind, processingState: "complete" })),
    );
    expect(await originOf()).toEqual(origin);
    expect(await referrals(commenced.participantId)).toMatchObject([
      { id: origin!.originReferralId },
    ]);
    for (const invoice of [mapped, final])
      expect(await decision(invoice.eventId)).toMatchObject({
        outcome: "attributed",
        referralId: origin!.originReferralId,
        referrerParticipantId: touch.participantId,
        subscriptionId: commenced.subscriptionId,
        method: "subscription_origin",
        reason: "subscription_origin_preserved",
      });
  });

  it("gives a renewal no referral after the origin's referral is voided", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, at(5));
    const commenced = await start(f, at(10), [touch.touchId]);
    await process(f);
    const [origin] = await db
      .select({ referralId: schema.subscription.originReferralId })
      .from(schema.subscription)
      .where(eq(schema.subscription.id, commenced.subscriptionId));
    await accepted(
      voidReferral(f.principal, {
        projectId: f.projectId,
        referralId: origin!.referralId!,
        operationKey: "void-origin",
        reasonCode: "fraud",
        reason: "Fake account",
      }),
    );
    const renewed = await renewal(f, at(40));
    await process(f);
    expect(await decision(renewed.eventId)).toMatchObject({
      outcome: "unattributed",
      referralId: null,
      subscriptionId: commenced.subscriptionId,
      method: "subscription_origin",
      reason: "referral_voided",
      inputs: { referralId: origin!.referralId },
    });
  });

  it("gives a returning participant's new Subscription the recorded lead, not a newer touch", async () => {
    const f = await fixture();
    const original = await historicalTouch(f, at(5));
    const first = await start(f, at(10), [original.touchId]);
    await subscriptionFact(f, "cancelled:contract", at(30), {
      kind: "subscription.cancelled",
    });
    await process(f);
    const newer = await historicalTouch(f, at(150));
    const returned = await start(f, at(160), [newer.touchId], "contract-2");
    expect(returned.subscriptionId).not.toBe(first.subscriptionId);
    const paid = await renewal(f, at(300), {
      invoice: "invoice-contract-2",
      subscription: "contract-2",
    });
    await process(f);
    const leads = await referrals(first.participantId);
    expect(leads).toMatchObject([
      {
        touchId: original.touchId,
        referrerParticipantId: original.participantId,
      },
    ]);
    const lead = leads[0]!;
    expect(
      await db
        .select()
        .from(schema.subscription)
        .where(eq(schema.subscription.id, returned.subscriptionId)),
    ).toMatchObject([
      {
        originState: "attributed",
        originReferralId: lead.id,
        originReason: "recorded_lead_preserved",
        commencedAt: at(160),
      },
    ]);
    expect(await decision(paid.eventId)).toMatchObject({
      outcome: "attributed",
      referralId: lead.id,
      referrerParticipantId: original.participantId,
      subscriptionId: returned.subscriptionId,
      method: "subscription_origin",
    });
  });

  it("keeps Acquisition on the first accepted Event even while its attribution is unresolved", async () => {
    const f = await fixture();
    // A renewal waits for its Subscription origin.
    const first = await renewal(f, at(60));
    const second = await signup(f, "occurred-earlier", at(30), []);
    await process(f);
    expect(await decision(first.eventId)).toBeUndefined();
    expect(await decision(second.eventId)).toMatchObject({
      outcome: "unattributed",
    });
    expect(
      await db
        .select()
        .from(schema.acquisition)
        .where(eq(schema.acquisition.participantId, first.participantId)),
    ).toMatchObject([
      { eventId: first.eventId, conversionAttributionId: null },
    ]);
  });

  it("serializes competing workers and retries into one lead and one decision", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, at(20));
    const conversion = await signup(f, "one", at(30), [touch.touchId]);
    await Promise.all([process(f), process(f)]);
    await process(f);
    expect(await referrals(conversion.participantId)).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.conversionAttribution)
        .where(eq(schema.conversionAttribution.eventId, conversion.eventId)),
    ).toHaveLength(1);
    const attribution = await decision(conversion.eventId);
    expect(
      await db
        .select()
        .from(schema.acquisition)
        .where(eq(schema.acquisition.participantId, conversion.participantId)),
    ).toMatchObject([{ conversionAttributionId: attribution!.id }]);
  });

  it("serializes distinct competing conversion sources into one lead", async () => {
    const f = await fixture();
    const firstTouch = await historicalTouch(f, at(20));
    const secondTouch = await historicalTouch(f, at(21));
    const [first, second] = await Promise.all([
      signup(f, "competing-first", at(30), [firstTouch.touchId]),
      purchase(f, "competing-second", at(30), [secondTouch.touchId]),
    ]);
    expect(first.participantId).toBe(second.participantId);
    await Promise.all([process(f), process(f)]);
    const leads = await referrals(first.participantId);
    expect(leads).toHaveLength(1);
    expect([firstTouch.participantId, secondTouch.participantId]).toContain(
      leads[0]!.referrerParticipantId,
    );
    for (const conversion of [first, second]) {
      expect(await decision(conversion.eventId)).toMatchObject({
        outcome: "attributed",
        referralId: leads[0]!.id,
        referrerParticipantId: leads[0]!.referrerParticipantId,
      });
    }
    await process(f);
    expect(
      await db
        .select()
        .from(schema.conversionAttribution)
        .where(
          eq(schema.conversionAttribution.participantId, first.participantId),
        ),
    ).toHaveLength(2);
  });

  it("preserves a legitimate historical initial binding when ordinary enrollment end races it", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, at(20));
    const conversion = await signup(f, "end-race", at(30), [touch.touchId]);
    const [, ended] = await Promise.all([
      process(f),
      accepted(
        endEnrollment(f.principal, {
          projectId: f.projectId,
          enrollmentId: touch.enrollmentId,
        }),
      ),
    ]);
    expect(Date.parse(ended.endsAt!)).toBeGreaterThan(at(30).getTime());
    expect(await decision(conversion.eventId)).toMatchObject({
      outcome: "attributed",
      referrerParticipantId: touch.participantId,
    });
    const [referral] = await referrals(conversion.participantId);
    expect(referral!.bindingOccurredAt).toEqual(at(30));
    expect(referral!.enrollmentId).toBe(touch.enrollmentId);
  });

  it("wakes an earlier-arriving renewal after its commencement resolves the Subscription origin", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, at(5));
    const paid = await renewal(f, at(200));
    await process(f);
    expect(await decision(paid.eventId)).toBeUndefined();
    expect(await event(paid.eventId)).toMatchObject({
      processingState: "pending",
      processingReason: "subscription_origin_unresolved",
    });
    const commencement = await start(f, at(10), [touch.touchId]);
    // The renewal arrived first, so the pass decides it before the
    // commencement resolves the origin; the origin wakes it.
    await processed(
      db,
      processAttributionBatch(f.principal, { projectId: f.projectId }),
    );
    expect(await decision(paid.eventId)).toBeUndefined();
    expect(
      (await event(paid.eventId))!.nextAttemptAt.getTime(),
    ).toBeLessThanOrEqual(Date.now() + clockSkew);
    await processed(
      db,
      processAttributionBatch(f.principal, { projectId: f.projectId }),
    );
    expect(await decision(paid.eventId)).toMatchObject({
      outcome: "attributed",
      subscriptionId: commencement.subscriptionId,
      referrerParticipantId: touch.participantId,
    });
    const [fact] = await db
      .select()
      .from(schema.subscriptionFact)
      .where(eq(schema.subscriptionFact.id, commencement.subscriptionFactId));
    expect(fact).toMatchObject({ processingState: "complete" });
  });

  it("finalizes a historical Event before a later lead as unattributed", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, at(40));
    const lead = await signup(f, "later-lead", at(50), [touch.touchId]);
    await process(f);
    const historical = await purchase(f, "historical", at(30));
    await process(f);
    const [referral] = await referrals(lead.participantId);
    expect(await decision(historical.eventId)).toMatchObject({
      outcome: "unattributed",
      referralId: null,
      policyVersionId: referral!.policyVersionId,
      method: "preserved_referral",
      reason: "predates_recorded_lead",
      inputs: {
        referralId: referral!.id,
        bindingOccurredAt: at(50).toISOString(),
        occurredAt: at(30).toISOString(),
      },
    });
    expect(await event(historical.eventId)).toMatchObject({
      processingReason: "reward_evaluation_pending",
    });
  });

  it("binds from the first fact to arrive; an earlier fact that arrives later does not replace it", async () => {
    const f = await fixture();
    const signupTouch = await historicalTouch(f, at(20));
    const startTouch = await historicalTouch(f, at(25));
    // Arrival order is the reverse of occurrence order.
    const commenced = await start(f, at(40), [startTouch.touchId]);
    const signed = await signup(f, "signup", at(30), [signupTouch.touchId]);
    await process(f);
    const leads = await referrals(signed.participantId);
    expect(leads).toMatchObject([
      {
        touchId: startTouch.touchId,
        bindingSubscriptionFactId: commenced.subscriptionFactId,
        bindingOccurredAt: at(40),
      },
    ]);
    expect(await subscription(commenced.subscriptionId)).toMatchObject({
      originState: "attributed",
      originReferralId: leads[0]!.id,
      originReason: "latest_eligible_touch",
    });
    expect(await decision(signed.eventId)).toMatchObject({
      outcome: "unattributed",
      reason: "predates_recorded_lead",
    });
  });

  it("gives a commencement before the recorded lead an unattributed origin that its renewal inherits", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, at(40));
    const lead = await signup(f, "lead", at(50), [touch.touchId]);
    await process(f);
    const [referral] = await referrals(lead.participantId);
    const commenced = await start(f, at(30), []);
    const paid = await renewal(f, at(200));
    await process(f);
    expect(await subscription(commenced.subscriptionId)).toMatchObject({
      originState: "unattributed",
      commencedAt: at(30),
      originReferralId: null,
      originPolicyVersionId: referral!.policyVersionId,
      originReason: "predates_recorded_lead",
      originInputs: {
        referralId: referral!.id,
        bindingOccurredAt: at(50).toISOString(),
      },
    });
    expect(await decision(paid.eventId)).toMatchObject({
      outcome: "unattributed",
      referralId: null,
      subscriptionId: commenced.subscriptionId,
      method: "subscription_origin",
      reason: "subscription_origin_preserved",
    });
  });

  it("finalizes a subscription purchase before commencement as unattributed", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, at(5));
    const commenced = await start(f, at(10), [touch.touchId]);
    await process(f);
    const origin = await subscription(commenced.subscriptionId);
    expect(origin).toMatchObject({ originState: "attributed" });
    const early = await renewal(f, at(8));
    await process(f);
    expect(await decision(early.eventId)).toMatchObject({
      outcome: "unattributed",
      referralId: null,
      subscriptionId: commenced.subscriptionId,
      policyVersionId: origin!.originPolicyVersionId,
      method: "subscription_origin",
      reason: "predates_subscription_commencement",
      inputs: {
        startFactId: commenced.subscriptionFactId,
        occurredAt: at(8).toISOString(),
        commencedAt: at(10).toISOString(),
      },
    });
  });

  it("wakes the participant's other pending Events when a decision finalizes", async () => {
    const f = await fixture();
    // A renewal waits for its Subscription origin.
    const waiting = await renewal(f, at(20));
    const decided = await signup(f, "decided", at(30), []);
    await process(f);
    expect(await decision(decided.eventId)).toMatchObject({
      outcome: "unattributed",
    });
    const woken = await event(waiting.eventId);
    expect(woken).toMatchObject({
      processingState: "pending",
      processingReason: "subscription_origin_unresolved",
      attemptCount: 1,
    });
    // The decision replaces the earlier Event's retry backoff with its own
    // time.
    expect(woken!.nextAttemptAt).toEqual(
      (await event(decided.eventId))!.nextAttemptAt,
    );
  });

  it("wakes the participant's waiting items on new paid history, but not a wait for its time or a retry", async () => {
    const f = await fixture();
    const waiting = await renewal(f, at(30), { invoice: "waiting" });
    const failed = await renewal(f, at(31), { invoice: "failed" });
    const occurredAt = new Date(Date.now() + day);
    const future = await signup(f, "future", occurredAt, []);
    await process(f);
    // The renewal waits an hour; the failed one waits for its retry.
    const hour = new Date(Date.now() + 3_600_000);
    await db
      .update(schema.event)
      .set({ nextAttemptAt: hour })
      .where(eq(schema.event.id, waiting.eventId));
    await db
      .update(schema.event)
      .set({ processingReason: "processing_error", nextAttemptAt: hour })
      .where(eq(schema.event.id, failed.eventId));

    const before = Date.now();
    await accepted(
      submitPaidHistory(f.principal, {
        projectId: f.projectId,
        sourceEvidenceId: "history",
        participant: referee,
        coverage: {
          from: at(0).toISOString(),
          through: new Date(before).toISOString(),
          complete: true,
          purchaseKeys: [],
        },
        sourceSnapshot: { reference: "history" },
      }),
    );
    const after = Date.now();
    const woken = await event(waiting.eventId);
    expect(woken!.processingReason).toBe("subscription_origin_unresolved");
    expect(woken!.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(
      before - clockSkew,
    );
    expect(woken!.nextAttemptAt.getTime()).toBeLessThanOrEqual(
      after + clockSkew,
    );
    expect(await event(failed.eventId)).toMatchObject({
      processingReason: "processing_error",
      nextAttemptAt: hour,
    });
    expect(await event(future.eventId)).toMatchObject({
      processingReason: "fact_in_future",
      nextAttemptAt: occurredAt,
    });
  });

  it("keeps a future-dated fact pending until it occurs, even when the worker scheduling cutoff is later", async () => {
    const f = await fixture();
    const occurredAt = new Date(Date.now() + day);
    const future = await signup(f, "future", occurredAt, []);
    const commenced = await start(f, occurredAt, []);
    const earlier = await purchase(f, "earlier", at(30), []);
    await process(f);
    expect(await decision(earlier.eventId)).toMatchObject({
      outcome: "unattributed",
    });
    expect(await decision(future.eventId)).toBeUndefined();
    const waiting = {
      processingState: "pending",
      processingReason: "fact_in_future",
      nextAttemptAt: occurredAt,
    };
    expect(await event(future.eventId)).toMatchObject(waiting);
    expect(
      await db
        .select()
        .from(schema.subscriptionFact)
        .where(eq(schema.subscriptionFact.id, commenced.subscriptionFactId)),
    ).toMatchObject([waiting]);
  });

  it("limits a batch by due participants and ignores a participant whose Events are all decided", async () => {
    const f = await fixture();
    // This Event waits only for reward evaluation, with the earliest
    // nextAttemptAt.
    await signup(f, "decided", at(30), [], individual("decided-referee"));
    await process(f);
    const first = await signup(
      f,
      "first",
      at(30),
      [],
      individual("two-events"),
    );
    const second = await purchase(
      f,
      "second",
      at(31),
      [],
      individual("two-events"),
    );
    const later = await signup(
      f,
      "later",
      at(30),
      [],
      individual("later-referee"),
    );
    expect(
      await accepted(
        processAttributionBatch(f.principal, {
          projectId: f.projectId,
          limit: 1,
          now: new Date(Date.now() + day),
        }),
      ),
    ).toEqual({ finalized: 2, pending: 0, failures: [] });
    expect(await decision(first.eventId)).toBeDefined();
    expect(await decision(second.eventId)).toBeDefined();
    expect(await decision(later.eventId)).toBeUndefined();
  });

  it("skips a participant that a concurrent batch processed after both selected it", async () => {
    const f = await fixture();
    const missing = await signup(f, "decided", at(30));
    // Hold the party lock while two batches with the default cutoff select it.
    const party = hold(db, (tx) =>
      lockParty(tx, f.projectId, missing.participantId, "no key update"),
    );
    await party.pid;
    const batch = () =>
      accepted(
        processAttributionBatch(f.principal, { projectId: f.projectId }),
      );
    const batches = Promise.all([batch(), batch()]);
    try {
      // The second batch queues behind the first for the row lock.
      await expect.poll(() => lockWaiters(db), { timeout: 10_000 }).toBe(2);
    } finally {
      await party.release();
    }
    // The first batch decides the Event; the second finds nothing due.
    expect(await batches).toEqual(
      expect.arrayContaining([
        { finalized: 1, pending: 0, failures: [] },
        { finalized: 0, pending: 0, failures: [] },
      ]),
    );
    expect(await event(missing.eventId)).toMatchObject({
      processingReason: "reward_evaluation_pending",
      attemptCount: 1,
    });
  });

  it("only processes the authenticated Project", async () => {
    const f = await fixture();
    const other = await fixture();
    const first = await signup(f, "first", at(30), []);
    const second = await signup(other, "second", at(30), []);
    expect(
      await run(
        processAttributionBatch(other.principal, { projectId: f.projectId }),
      ),
    ).toMatchObject({ ok: false, error: { code: "not_found" } });
    await process(f);
    expect(await decision(first.eventId)).toMatchObject({
      outcome: "unattributed",
    });
    expect(await decision(second.eventId)).toBeUndefined();
  });

  it("keeps draining other participants after one participant's item throws", async () => {
    const f = await fixture();
    const blocked = await historicalParticipant(f, {
      kind: "group",
      externalId: "blocked",
    });
    // A purchase Event without its Purchase makes processEvent throw. Its old
    // nextAttemptAt puts its participant first in the batch.
    const orphan = randomUUID();
    await db.execute(sql`INSERT INTO event
      (id, project_id, participant_id, type, source_namespace_id, source_event_id,
        occurred_at, normalized_facts, facts_hash, processing_reason,
        next_attempt_at, qualifying)
      VALUES (${orphan}, ${f.projectId}, ${blocked}, 'purchase',
        ${f.sourceNamespaceId}, 'invoice-paid:orphan', ${at(20).toISOString()},
        '{}', 'orphan', 'awaiting_attribution', ${at(0).toISOString()}, false)`);
    const healthy = await signup(f, "healthy", at(30), []);
    expect(healthy.participantId).not.toBe(blocked);

    const failure = {
      id: orphan,
      cause: expect.stringContaining(
        "Purchase Event has no Purchase.",
      ) as unknown,
    };

    // The batch reports the failure instead of rejecting, and the other
    // participant's Event still finalizes.
    expect(await accepted(batch(f))).toEqual({
      finalized: 1,
      pending: 0,
      failures: [failure],
    });
    expect(await decision(healthy.eventId)).toMatchObject({
      outcome: "unattributed",
    });
    expect(await event(orphan)).toMatchObject({
      processingState: "pending",
      processingReason: "processing_error",
      attemptCount: 1,
    });

    // Each later batch retries it with the retry backoff.
    const retry = Date.now();
    expect(await accepted(batch(f))).toEqual({
      finalized: 0,
      pending: 0,
      failures: [failure],
    });
    const retried = await event(orphan);
    expect(retried).toMatchObject({ attemptCount: 2 });
    const secondRetry = retried?.nextAttemptAt.getTime();
    expect(secondRetry).toBeGreaterThanOrEqual(
      retryAt(new Date(retry), 1).getTime() - clockSkew,
    );
    expect(secondRetry).toBeLessThanOrEqual(
      retryAt(new Date(), 1).getTime() + clockSkew,
    );
  });

  it("stops a participant's pass at a failed fact until that fact succeeds", async () => {
    const f = await fixture();
    const earlierTouch = await historicalTouch(f, at(20));
    const laterTouch = await historicalTouch(f, at(35));
    const earlier = await signup(f, "earlier", at(30), [earlierTouch.touchId]);
    const later = await purchase(f, "later", at(40), [laterTouch.touchId]);
    // A later item in the other table is held too.
    const commenced = await start(f, at(45), []);
    const commencement = async () =>
      (
        await db
          .select()
          .from(schema.subscriptionFact)
          .where(eq(schema.subscriptionFact.id, commenced.subscriptionFactId))
      )[0];
    // Each processing write of the earlier signup fails; its failure record
    // does not. Dropping the trigger removes the cause.
    await db.execute(sql`CREATE OR REPLACE FUNCTION attribution_test_failure()
      RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'Test failure while writing %', NEW.processing_reason;
      END $$`);
    const removeCause = async () => {
      await db.execute(
        sql`DROP TRIGGER IF EXISTS attribution_test_failure ON event`,
      );
    };
    onTestFinished(removeCause);
    await db.execute(sql`CREATE TRIGGER attribution_test_failure
      BEFORE UPDATE ON event FOR EACH ROW
      WHEN (NEW.id = ${sql.raw(`'${earlier.eventId}'`)}
        AND NEW.processing_reason IS DISTINCT FROM 'processing_error')
      EXECUTE FUNCTION attribution_test_failure()`);
    const failure = {
      id: earlier.eventId,
      cause: expect.stringContaining("Test failure while writing") as unknown,
    };
    const stopped = async (attemptCount: number) => {
      const failed = await event(earlier.eventId);
      expect(failed).toMatchObject({
        processingReason: "processing_error",
        attemptCount,
      });
      expect(await decision(later.eventId)).toBeUndefined();
      expect(await referrals(later.participantId)).toEqual([]);
      // The later items are not attempted, and wait for the failed retry.
      expect(await event(later.eventId)).toMatchObject({
        processingState: "pending",
        processingReason: "awaiting_attribution",
        attemptCount: 0,
        nextAttemptAt: failed!.nextAttemptAt,
      });
      expect(await commencement()).toMatchObject({
        processingState: "pending",
        attemptCount: 0,
        nextAttemptAt: failed!.nextAttemptAt,
      });
      expect(await subscription(commenced.subscriptionId)).toMatchObject({
        originState: "unresolved",
      });
    };

    // The earlier signup fails, so the later signup cannot bind first.
    expect(await accepted(batch(f))).toEqual({
      finalized: 0,
      pending: 0,
      failures: [failure],
    });
    await stopped(1);

    // New input wakes the later signup while the failed signup is in its
    // backoff. At this cutoff only the later signup is due; the pass retries
    // the failed signup first and stops again.
    await db
      .update(schema.event)
      .set({ nextAttemptAt: at(0) })
      .where(eq(schema.event.id, later.eventId));
    expect(
      await accepted(
        processAttributionBatch(f.principal, {
          projectId: f.projectId,
          now: at(1),
        }),
      ),
    ).toEqual({ finalized: 0, pending: 0, failures: [failure] });
    await stopped(2);

    // Without the cause, all three finalize in arrival order.
    await removeCause();
    expect(await accepted(batch(f))).toEqual({
      finalized: 3,
      pending: 0,
      failures: [],
    });
    const leads = await referrals(earlier.participantId);
    expect(leads).toMatchObject([
      {
        touchId: earlierTouch.touchId,
        bindingEventId: earlier.eventId,
        bindingOccurredAt: at(30),
      },
    ]);
    expect(await decision(earlier.eventId)).toMatchObject({
      outcome: "attributed",
      referralId: leads[0]!.id,
      reason: "latest_eligible_touch",
    });
    expect(await decision(later.eventId)).toMatchObject({
      outcome: "attributed",
      referralId: leads[0]!.id,
      reason: "recorded_lead_preserved",
    });
    expect(await subscription(commenced.subscriptionId)).toMatchObject({
      originState: "attributed",
      originReferralId: leads[0]!.id,
      originReason: "recorded_lead_preserved",
    });
  });
});

/**
 * Lock order (README): one strong participant lock first, then the code
 * owners `FOR KEY SHARE`, then the other locks.
 */
describe("references of cross-device flows", () => {
  it("credits a click through a reference that resolved to the participant before its fact", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, at(10));
    const handleId = await identifiedToReference(
      f,
      "magic-link",
      [touch.touchId],
      at(20),
    );
    await resolveReference(f, "magic-link");
    const { eventId } = await signup(f, "signup", at(30));
    await process(f);
    expect(await decision(eventId)).toMatchObject({
      outcome: "attributed",
      reason: "latest_eligible_touch",
      referrerParticipantId: touch.participantId,
      inputs: { handleIds: [handleId], candidateTouchIds: [touch.touchId] },
    });
  });

  it("ends the window at the identification in the flow's browser, not at the resolve", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, at(10));
    await identifiedToReference(f, "late-flow", [touch.touchId], at(101));
    await resolveReference(f, "late-flow");
    const { eventId } = await signup(f, "signup", at(102));
    await process(f);
    expect(await decision(eventId)).toMatchObject({
      outcome: "unattributed",
      reason: "no_eligible_touch",
    });
  });

  it("does not let a fact received before the resolve use the reference", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, at(10));
    await identifiedToReference(f, "slow-flow", [touch.touchId], at(20));
    const early = await signup(f, "signup", at(30));
    await resolveReference(f, "slow-flow");
    const later = await purchase(f, "invoice", at(31));
    await process(f);
    expect(await decision(early.eventId)).toMatchObject({
      outcome: "unattributed",
      reason: "no_eligible_touch",
    });
    expect(await decision(later.eventId)).toMatchObject({
      outcome: "attributed",
      referrerParticipantId: touch.participantId,
    });
  });

  it("never credits an unresolved reference", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, at(10));
    await identifiedToReference(f, "abandoned", [touch.touchId], at(20));
    const { eventId } = await signup(f, "signup", at(30));
    await process(f);
    expect(await decision(eventId)).toMatchObject({
      outcome: "unattributed",
      reason: "no_eligible_touch",
      inputs: { handleIds: [] },
    });
  });
});

/** Sets the event types that can create a referral in the fixture's Project. */
const qualify = (f: Fixture, qualifyingEventTypes: string[]) =>
  db
    .update(schema.project)
    .set({ qualifyingEventTypes })
    .where(eq(schema.project.id, f.projectId));
/**
 * An Event of a tenant-defined type, with the referral code that the referee
 * entered; the type must be known to intake.
 */
function custom(
  f: Fixture,
  type: string,
  sourceEventId: string,
  occurredAt: Date,
  participant = referee,
  refCode?: string,
) {
  return accepted(
    intakeEvent(f.principal, {
      type,
      projectId: f.projectId,
      sourceEventId,
      participant,
      occurredAt: occurredAt.toISOString(),
      refCode,
    }),
  );
}
/** The acquisitions of a participant. */
const acquisitions = (participantId: string) =>
  db
    .select()
    .from(schema.acquisition)
    .where(eq(schema.acquisition.participantId, participantId));

describe("qualifying event types", () => {
  it("creates the referral at the first fact of a qualifying type, and decides the others", async () => {
    const f = await fixture();
    await qualify(f, ["custom_demo_booked"]);
    const touch = await historicalTouch(f, at(90));
    // The signup identifies the browser, but signup does not qualify.
    const first = await signup(f, "signup", at(100), [touch.touchId]);
    // A qualifying custom type needs no benefit rule to be accepted.
    const demo = await custom(f, "custom_demo_booked", "demo", at(101));
    expect(demo.processingReason).toBe("awaiting_attribution");
    const sale = await purchase(f, "invoice-after-demo", at(102));
    await process(f);
    expect(await decision(first.eventId)).toMatchObject({
      outcome: "unattributed",
      method: "qualifying_type",
      reason: "not_qualifying_type",
      inputs: { type: "signup", occurredAt: at(100).toISOString() },
    });
    // The window still ends at the identification of the signup.
    expect(await decision(demo.eventId)).toMatchObject({
      outcome: "attributed",
      referrerParticipantId: touch.participantId,
      reason: "latest_eligible_touch",
    });
    expect(await referrals(demo.participantId)).toMatchObject([
      { touchId: touch.touchId, bindingEventId: demo.eventId },
    ]);
    expect(await decision(sale.eventId)).toMatchObject({
      outcome: "attributed",
      reason: "recorded_lead_preserved",
    });
    // The acquisition is the first Event of a type that qualified at intake.
    expect(await acquisitions(demo.participantId)).toMatchObject([
      { eventId: demo.eventId },
    ]);
    for (const { eventId } of [first, demo, sale])
      expect(await event(eventId)).toMatchObject({
        processingState: "pending",
        processingReason: "reward_evaluation_pending",
      });
  });

  it("gives a tenant-defined Event that does not qualify the participant's referral", async () => {
    const f = await fixture();
    // Intake accepts the type because a referrer rule names it.
    await db.insert(schema.benefitRule).values({
      projectId: f.projectId,
      programId: f.programId,
      programKind: "referral",
      eventType: "custom_review",
      beneficiaryRole: "referrer",
      purpose: "primary",
      name: "Review bonus",
      initialEffectiveAt: at(0),
    });
    const touch = await historicalTouch(f, at(90));
    const lead = await signup(f, "signup", at(100), [touch.touchId]);
    const review = await custom(f, "custom_review", "review", at(101));
    // Another participant has no referral.
    const other = individual("no-referral");
    const lone = await custom(f, "custom_review", "lone", at(101), other);
    await process(f);
    expect(await decision(review.eventId)).toMatchObject({
      outcome: "attributed",
      referralId: (await decision(lead.eventId))?.referralId,
      referrerParticipantId: touch.participantId,
      method: "preserved_referral",
      reason: "recorded_lead_preserved",
    });
    expect(await decision(lone.eventId)).toMatchObject({
      outcome: "unattributed",
      reason: "not_qualifying_type",
    });
    // A type that does not qualify is never the acquisition.
    expect(await acquisitions(lone.participantId)).toEqual([]);
    expect(await acquisitions(lead.participantId)).toMatchObject([
      { eventId: lead.eventId },
    ]);
  });

  it("decides a fact with the list of its arrival, not of its decision", async () => {
    const f = await fixture();
    const touch = await historicalTouch(f, at(90));
    // The signup arrives while signup qualifies.
    const first = await signup(f, "signup", at(100), [touch.touchId]);
    expect(await event(first.eventId)).toMatchObject({ qualifying: true });
    // Before the worker decides it, an admin keeps only purchase.
    await qualify(f, ["purchase"]);
    const sale = await purchase(f, "invoice", at(101));
    await process(f);
    expect(await decision(first.eventId)).toMatchObject({
      outcome: "attributed",
      referrerParticipantId: touch.participantId,
      reason: "latest_eligible_touch",
    });
    expect(await decision(sale.eventId)).toMatchObject({
      outcome: "attributed",
      reason: "recorded_lead_preserved",
    });
    // The acquisition and the decision use the same list.
    expect(await acquisitions(first.participantId)).toMatchObject([
      { eventId: first.eventId },
    ]);
  });

  it("does not let a later change of the list qualify a fact that arrived before it", async () => {
    const f = await fixture();
    await qualify(f, ["purchase"]);
    const touch = await historicalTouch(f, at(90));
    const first = await signup(f, "signup", at(100), [touch.touchId]);
    expect(await event(first.eventId)).toMatchObject({ qualifying: false });
    await qualify(f, ["signup", "purchase"]);
    await process(f);
    expect(await decision(first.eventId)).toMatchObject({
      outcome: "unattributed",
      reason: "not_qualifying_type",
    });
    expect(await acquisitions(first.participantId)).toEqual([]);
  });

  it("lets a code on a tenant-defined qualifying Event create the referral", async () => {
    const f = await fixture();
    await qualify(f, ["custom_demo_booked"]);
    const owner = await historicalCodeOwner(f);
    await historicalEnrollment(f, owner.participantId);
    // The signup has no code and does not qualify.
    const first = await signup(f, "signup", at(100));
    // The referee enters the code when it books the demo.
    const demo = await custom(
      f,
      "custom_demo_booked",
      "demo",
      at(101),
      referee,
      owner.refCodeId,
    );
    const [code] = await codeTouches(demo.eventId);
    expect(code).toMatchObject({
      kind: "code",
      eventId: demo.eventId,
      participantId: owner.participantId,
      occurredAt: at(101),
    });
    await process(f);
    expect(await decision(first.eventId)).toMatchObject({
      reason: "not_qualifying_type",
    });
    expect(await decision(demo.eventId)).toMatchObject({
      outcome: "attributed",
      reason: "referral_code_on_fact",
      referrerParticipantId: owner.participantId,
      inputs: { refCode: owner.refCodeId, eligibleTouchIds: [code?.id] },
    });
    expect(await referrals(demo.participantId)).toEqual([
      expect.objectContaining({
        touchId: code?.id,
        touchKind: "code",
        bindingEventId: demo.eventId,
      }),
    ]);
  });

  it("lets a commencement create a referral only when purchase qualifies at its arrival", async () => {
    const f = await fixture();
    await qualify(f, ["signup"]);
    const touch = await historicalTouch(f, at(90));
    const started = await start(f, at(100), [touch.touchId]);
    await qualify(f, ["signup", "purchase"]);
    await process(f);
    expect(await subscription(started.subscriptionId)).toMatchObject({
      originState: "unattributed",
      originReason: "not_qualifying_type",
      originReferralId: null,
    });
    expect(await referrals(started.participantId)).toEqual([]);
    // A commencement that arrived while purchase qualified keeps it.
    const g = await fixture();
    const click = await historicalTouch(g, at(90));
    const kept = await start(g, at(100), [click.touchId]);
    await qualify(g, ["signup"]);
    await process(g);
    expect(await subscription(kept.subscriptionId)).toMatchObject({
      originState: "attributed",
      originReason: "latest_eligible_touch",
    });
  });
});

describe("referral codes on facts", () => {
  it("records one code touch for refCode and lets it win over a newer eligible click", async () => {
    const f = await fixture();
    const owner = await historicalCodeOwner(f);
    const enrollment = await historicalEnrollment(f, owner.participantId);
    // A signup of day 30, sent after a click of day 31 in a browser that is
    // identified to the referee: the latest click would win without the code.
    const click = await historicalTouch(f, at(31));
    await identified(f, referee, [click.touchId], at(31));
    const { eventId, participantId } = await codeSignup(
      f,
      "signup",
      at(30),
      owner.refCodeId,
    );
    const touches = await codeTouches(eventId);
    expect(touches).toEqual([
      expect.objectContaining({
        kind: "code",
        refCodeId: owner.refCodeId,
        participantId: owner.participantId,
        enrollmentId: enrollment.enrollmentId,
        occurredAt: at(30),
        handleId: null,
      }),
    ]);
    const [code] = touches;
    await process(f);
    expect(await decision(eventId)).toMatchObject({
      outcome: "attributed",
      reason: "referral_code_on_fact",
      referrerParticipantId: owner.participantId,
      inputs: {
        refCode: owner.refCodeId,
        eligibleTouchIds: [code?.id, click.touchId],
      },
    });
    expect(await referrals(participantId)).toEqual([
      expect.objectContaining({ touchId: code?.id, touchKind: "code" }),
    ]);
  });

  it("records no touch for an unknown code or a code without an enrollment at the fact", async () => {
    const f = await fixture();
    const ended = await historicalCodeOwner(f);
    await historicalEnrollment(f, ended.participantId, { endsAt: at(20) });
    for (const [name, refCode] of [
      ["unknown", "unknown-code"],
      ["ended", ended.refCodeId],
    ] as const) {
      const { eventId } = await codeSignup(
        f,
        name,
        at(30),
        refCode,
        individual(name),
      );
      expect(await codeTouches(eventId)).toEqual([]);
      await process(f);
      expect(await decision(eventId)).toMatchObject({
        outcome: "unattributed",
        reason: "no_eligible_touch",
        inputs: { refCode, candidateTouchIds: [] },
      });
    }
  });

  it("leaves a fact with only its participant's own code unattributed", async () => {
    const f = await fixture();
    const self = await selfOwner(f);
    await historicalEnrollment(f, self.participantId);
    const { eventId } = await codeSignup(f, "signup", at(30), self.refCodeId);
    await process(f);
    expect(await decision(eventId)).toMatchObject({
      outcome: "unattributed",
      reason: "self_touch_excluded",
    });
  });

  it("ignores a code of another Project and of an inactive Program", async () => {
    const f = await fixture();
    const g = await fixture();
    const foreign = await historicalCodeOwner(g);
    await historicalEnrollment(g, foreign.participantId);
    const inactive = await historicalCodeOwner(f);
    await historicalEnrollment(f, inactive.participantId);
    await db
      .update(schema.program)
      .set({ status: "paused" })
      .where(eq(schema.program.id, f.programId));
    for (const owner of [foreign, inactive]) {
      const { eventId } = await codeSignup(
        f,
        owner.refCodeId,
        at(30),
        owner.refCodeId,
        individual(owner.refCodeId),
      );
      expect(await codeTouches(eventId)).toEqual([]);
    }
  });

  it("records the code of a future-dated fact at its receipt, so the code owner's enrollment can still end", async () => {
    const f = await fixture();
    const owner = await historicalCodeOwner(f);
    const enrollment = await historicalEnrollment(f, owner.participantId);
    // A tenant clock or date that is a year ahead.
    const future = new Date(Date.now() + 365 * day);
    const { eventId } = await codeSignup(f, "signup", future, owner.refCodeId);
    const stored = await event(eventId);
    expect(stored?.occurredAt).toEqual(future);
    const [code] = await codeTouches(eventId);
    expect(code).toMatchObject({
      kind: "code",
      occurredAt: stored?.receivedAt,
      receivedAt: stored?.receivedAt,
    });
    const ended = await accepted(
      endEnrollment(f.principal, {
        projectId: f.projectId,
        enrollmentId: enrollment.enrollmentId,
      }),
    );
    expect(ended.endsAt).not.toBeNull();
  });

  it("does not let a code bind a fact of a participant that already has a referral", async () => {
    const f = await fixture();
    const click = await historicalTouch(f, at(20));
    await signup(f, "signup", at(30), [click.touchId]);
    const owner = await historicalCodeOwner(f);
    await historicalEnrollment(f, owner.participantId);
    await process(f);
    const later = await accepted(
      intakeEvent(f.principal, {
        type: "purchase",
        projectId: f.projectId,
        participant: referee,
        refCode: owner.refCodeId,
        purchase: {
          resourceType: "invoice",
          externalResourceId: "with-code",
          paidAt: at(40).toISOString(),
          currency: "USD",
          currencyExponent: 2,
          paidAmountMinor: "10000",
          taxMinor: "0",
          commissionableAmountMinor: "10000",
        },
      }),
    );
    await process(f);
    expect(await decision(later.eventId)).toMatchObject({
      outcome: "attributed",
      reason: "recorded_lead_preserved",
      referrerParticipantId: click.participantId,
    });
  });
});

describe("participant lock order", () => {
  /** Resolves when `parties` callers wait on it. */
  function barrier(parties: number) {
    let waiting = 0;
    const all = Promise.withResolvers<void>();
    return () => {
      if (++waiting === parties) all.resolve();
      return all.promise;
    };
  }
  /** Holds the Project row `FOR UPDATE`, which the binding policy lookup waits for. */
  const holdProject = (f: Fixture) =>
    hold(db, (tx) =>
      tx
        .select({ id: schema.project.id })
        .from(schema.project)
        .where(eq(schema.project.id, f.projectId))
        .for("update"),
    );
  async function dueAt(eventId: string, nextAttemptAt: Date) {
    await db
      .update(schema.event)
      .set({ nextAttemptAt })
      .where(eq(schema.event.id, eventId));
  }

  it("lets two party locks each hold a key-share lock on the other party", async () => {
    const f = await fixture();
    const a = await historicalParticipant(f);
    const b = await historicalParticipant(f);
    const parties = barrier(2);
    const pass = (party: string, owner: string) =>
      db.transaction(async (tx) => {
        await lockParty(tx, f.projectId, party, "no key update");
        await parties();
        await lockCodeOwners(tx, f.projectId, [owner]);
      });
    await expect(Promise.all([pass(a, b), pass(b, a)])).resolves.toEqual([
      undefined,
      undefined,
    ]);
  });

  it("runs two passes that bind each other's code owner at the same time", async () => {
    const f = await fixture();
    const orgA = { kind: "group" as const, externalId: "org-a" };
    const orgB = { kind: "group" as const, externalId: "org-b" };
    const ownerA = await historicalCodeOwner(f, orgA);
    const ownerB = await historicalCodeOwner(f, orgB);
    const touchOfA = await historicalTouch(f, at(20), { owner: ownerA });
    const touchOfB = await historicalTouch(f, at(20), { owner: ownerB });
    // Each group signs up through the other group's code.
    const a = await signup(f, "signup:org-a", at(30), [touchOfB.touchId], orgA);
    const b = await signup(f, "signup:org-b", at(30), [touchOfA.touchId], orgB);
    const now = Date.now();
    await dueAt(a.eventId, new Date(now - 60_000));
    await dueAt(b.eventId, new Date(now + 3_600_000));
    const project = holdProject(f);
    const holder = await project.pid;
    const one = (p: Fixture) =>
      accepted(
        processAttributionBatch(p.principal, {
          projectId: p.projectId,
          limit: 1,
        }),
      );
    // The pass of A takes its party lock and B's key-share lock, then waits
    // for the Project lock.
    const passA = one(f);
    let passB: ReturnType<typeof one> | undefined;
    try {
      await expect
        .poll(async () => (await waitingFor(db, holder)).length, {
          timeout: 3000,
        })
        .toBe(1);
      // Now B is the earliest due participant. Its pass takes its party lock
      // and A's key-share lock beside the pass of A, and waits for the Project.
      await dueAt(b.eventId, new Date(now - 120_000));
      passB = one(f);
      await expect
        .poll(async () => (await waitingFor(db, holder)).length, {
          timeout: 3000,
        })
        .toBe(2);
    } finally {
      await project.release();
    }
    for (const counts of await Promise.all([passA, passB]))
      expect(counts).toEqual({ finalized: 1, pending: 0, failures: [] });
    expect(await referrals(a.participantId)).toMatchObject([
      { referrerParticipantId: ownerB.participantId },
    ]);
    expect(await referrals(b.participantId)).toMatchObject([
      { referrerParticipantId: ownerA.participantId },
    ]);
  });

  it.each(["click", "reference", "code"] as const)(
    "makes an enrollment end wait for a binding that holds the code-owner lock of a %s",
    async (candidate) => {
      const f = await fixture();
      const touch = await historicalTouch(f, at(20));
      if (candidate === "reference") {
        await identifiedToReference(f, "lock", [touch.touchId], at(30));
        await resolveReference(f, "lock");
      }
      const conversion =
        candidate === "click"
          ? await signup(f, "conversion", at(30), [touch.touchId])
          : candidate === "code"
            ? await codeSignup(f, "conversion", at(30), touch.refCodeId)
            : await signup(f, "conversion", at(30));
      const project = holdProject(f);
      const holder = await project.pid;
      const pass = process(f);
      let ended: Promise<{ endsAt: string | null }> | undefined;
      try {
        await expect
          .poll(async () => (await waitingFor(db, holder)).length, {
            timeout: 3000,
          })
          .toBe(1);
        const [binding] = await waitingFor(db, holder);
        if (binding === undefined) throw new Error("Missing binding PID");
        ended = accepted(
          endEnrollment(f.principal, {
            projectId: f.projectId,
            enrollmentId: touch.enrollmentId,
          }),
        );
        // The Program write lock waits for the key-share lock of the binding.
        await expect
          .poll(async () => (await waitingFor(db, binding)).length, {
            timeout: 3000,
          })
          .toBe(1);
      } finally {
        await project.release();
      }
      await pass;
      const [referral] = await referrals(conversion.participantId);
      expect(referral).toMatchObject({
        referrerParticipantId: touch.participantId,
        enrollmentId: touch.enrollmentId,
      });
      const { endsAt } = await ended;
      expect(Date.parse(endsAt!)).toBeGreaterThan(Date.now() - 60_000);
    },
  );
});

async function orderPurchase(
  f: Fixture,
  order: string,
  sourceOrderIndex: number | undefined,
  touchIds: string[],
  occurredAt = at(100),
  refCode?: string,
) {
  await identified(f, referee, touchIds, occurredAt);
  return accepted(
    intakeEvent(f.principal, {
      type: "purchase",
      projectId: f.projectId,
      participant: referee,
      refCode,
      purchase: {
        resourceType: "order",
        externalResourceId: order,
        paidAt: occurredAt.toISOString(),
        currency: "USD",
        currencyExponent: 2,
        paidAmountMinor: "10000",
        taxMinor: "0",
        commissionableAmountMinor: "10000",
        sourceOrderIndex,
      },
    }),
  );
}

describe("source-attested new-customer policy", () => {
  it.each([
    { index: 1, outcome: "attributed", reason: "latest_eligible_touch" },
    { index: 2, outcome: "unattributed", reason: "existing_customer_excluded" },
    {
      index: undefined,
      outcome: "unattributed",
      reason: "existing_customer_excluded",
    },
  ])(
    "decides an order with source index $index",
    async ({ index, outcome, reason }) => {
      const f = await fixture(true);
      const touch = await historicalTouch(f, at(99));
      const event = await orderPurchase(f, "first", index, [touch.touchId]);
      await process(f);
      expect(await decision(event.eventId)).toMatchObject({ outcome, reason });
    },
  );
  it.each([
    { index: 1, outcome: "attributed", reason: "referral_code_on_fact" },
    { index: 2, outcome: "unattributed", reason: "existing_customer_excluded" },
  ])(
    "applies the policy to a code on an order with source index $index",
    async ({ index, outcome, reason }) => {
      const f = await fixture(true);
      const owner = await historicalCodeOwner(f);
      await historicalEnrollment(f, owner.participantId);
      const event = await orderPurchase(
        f,
        "coded",
        index,
        [],
        at(100),
        owner.refCodeId,
      );
      await process(f);
      expect(await decision(event.eventId)).toMatchObject({ outcome, reason });
    },
  );
  it("keeps the general Project default and isolates an enabled Project", async () => {
    const general = await fixture();
    const restricted = await fixture(true);
    const generalTouch = await historicalTouch(general, at(99));
    const restrictedTouch = await historicalTouch(restricted, at(99));
    const generalOrder = await orderPurchase(general, "order", 2, [
      generalTouch.touchId,
    ]);
    const restrictedOrder = await orderPurchase(restricted, "order", 2, [
      restrictedTouch.touchId,
    ]);
    await process(general);
    await process(restricted);
    expect(await decision(generalOrder.eventId)).toMatchObject({
      outcome: "attributed",
    });
    expect(await decision(restrictedOrder.eventId)).toMatchObject({
      outcome: "unattributed",
      reason: "existing_customer_excluded",
    });
  });
  it("preserves the Referral on later orders and does not restrict signup", async () => {
    const f = await fixture(true);
    const touch = await historicalTouch(f, at(99));
    const registered = await signup(f, "signup", at(100), [touch.touchId]);
    await process(f);
    const initial = await decision(registered.eventId);
    expect(initial).toMatchObject({ outcome: "attributed" });
    const later = await orderPurchase(f, "later", 5, [], at(101));
    await process(f);
    expect(await decision(later.eventId)).toMatchObject({
      outcome: "attributed",
      reason: "recorded_lead_preserved",
      referralId: initial?.referralId,
    });
  });
});

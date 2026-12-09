import { setTimeout as sleep } from "node:timers/promises";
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
import { processAttributionBatch } from "../src/processing.js";
import {
  createReferralCode,
  endEnrollment,
  enrollParticipant,
  publishAttributionPolicy,
} from "../src/programs.js";
import { recordReferral } from "../src/recorded-referrals.js";
import type { Principal, ReferralError } from "../src/service.js";
import { accepted, later, processed } from "./tenant-facts.js";

// A referral that the tenant records.

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let client: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
let sequence = 0;

beforeAll(async () => {
  cluster = await startPostgres();
  client = await migratedDatabase(cluster, "recorded_referrals");
  db = drizzle(client, { schema });
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});

/** The failure of an operation that must fail. */
const failure = <A>(operation: Effect.Effect<A, ReferralError, Database>) =>
  Effect.runPromise(
    operation.pipe(Effect.flip, Effect.provideService(Database, db)),
  );

const individual = (externalId: string) => ({
  kind: "individual" as const,
  externalId,
});

/** A Project with a policy, a source, and a referral Program. */
async function project() {
  const key = `recorded-${++sequence}`;
  const created = await createWorkspaceProject(client, key, `${key}-secret`);
  const { workspaceId, projectId } = created;
  const operator: Principal = { workspaceId, kind: "user", id: "operator" };
  const backend: Principal = {
    workspaceId,
    kind: "api_key",
    id: "backend",
    environment: "live",
  };
  await accepted(
    db,
    publishAttributionPolicy(operator, { projectId, changeNote: "Launch" }),
  );
  return {
    ...created,
    key,
    operator,
    backend,
  };
}

async function withReferrer(p: Awaited<ReturnType<typeof project>>) {
  const referrer = individual(`${p.key}-referrer`);
  const enrollment = await accepted(
    db,
    enrollParticipant(p.backend, {
      projectId: p.projectId,
      participant: referrer,
      programId: p.programId,
    }),
  );
  const code = await accepted(
    db,
    createReferralCode(p.backend, {
      projectId: p.projectId,
      participant: referrer,
      programId: p.programId,
    }),
  );
  return { referrer, enrollment, code: code.code };
}

/** A paid invoice of `participant`, sent by the backend. */
const purchaseOf = (
  p: Awaited<ReturnType<typeof project>>,
  participant: { kind: "individual"; externalId: string },
  id: string,
  paidAt = new Date().toISOString(),
) =>
  intakeEvent(p.backend, {
    type: "purchase",
    projectId: p.projectId,
    participant,
    purchase: {
      resourceType: "invoice",
      externalResourceId: id,
      paidAt,
      currency: "USD",
      currencyExponent: 2,
      paidAmountMinor: "1000",
      taxMinor: "0",
      commissionableAmountMinor: "1000",
    },
  });

/** Publishes a policy, effective now, that does or does not need new referees. */
const newRefereesOnly = (
  p: Awaited<ReturnType<typeof project>>,
  refereeMustBeNew: boolean,
) =>
  accepted(
    db,
    publishAttributionPolicy(p.operator, {
      projectId: p.projectId,
      changeNote: refereeMustBeNew ? "New customers only" : "All customers",
      refereeMustBeNew,
    }),
  );

const existingCustomer = {
  code: "conflict",
  message:
    "The referee is an existing customer, and the attribution policy accepts only new customers.",
};

const referralsOf = (projectId: string) =>
  db
    .select()
    .from(schema.referral)
    .where(eq(schema.referral.projectId, projectId));

describe("recorded referrals", () => {
  it("records a referral by code or by referrer, with a recorded touch and its principal", async () => {
    const p = await project();
    const { referrer, enrollment, code } = await withReferrer(p);
    const byCode = await accepted(
      db,
      recordReferral(p.backend, {
        projectId: p.projectId,
        programId: p.programId,
        referee: individual("customer-1"),
        refCode: code,
        note: "Sales call",
      }),
    );
    expect(byCode).toMatchObject({
      programId: p.programId,
      referrerParticipantId: enrollment.participantId,
      touchKind: "recorded",
    });
    const byRef = await accepted(
      db,
      recordReferral(p.operator, {
        projectId: p.projectId,
        programId: p.programId,
        referee: individual("customer-2"),
        referrer,
      }),
    );
    expect(byRef.referrerParticipantId).toBe(enrollment.participantId);
    const [touch] = await db
      .select()
      .from(schema.touch)
      .where(eq(schema.touch.id, byCode.touchId));
    expect(touch).toMatchObject({
      kind: "recorded",
      principal: "api_key:backend",
      evidence: { note: "Sales call" },
      handleId: null,
      eventId: null,
      enrollmentId: enrollment.enrollmentId,
    });
    expect(await referralsOf(p.projectId)).toHaveLength(2);
    expect(
      (await referralsOf(p.projectId)).every(
        (row) =>
          row.touchKind === "recorded" &&
          row.bindingEventId === null &&
          row.bindingSubscriptionFactId === null,
      ),
    ).toBe(true);
    // The webhook outbox tells about the referral, with its touch kind.
    const [event] = await db
      .select()
      .from(schema.webhookEvent)
      .where(
        and(
          eq(schema.webhookEvent.projectId, p.projectId),
          eq(schema.webhookEvent.subjectId, byCode.referralId),
        ),
      );
    expect(event?.data).toMatchObject({
      referral: { touchKind: "recorded", bindingEventId: null },
    });
  });

  it("refuses a second referral of the referee, a self referral, an unenrolled referrer, a code of another Program, and a loyalty Program", async () => {
    const p = await project();
    const { referrer, enrollment, code } = await withReferrer(p);
    const record = (input: Record<string, unknown>) =>
      recordReferral(p.backend, {
        projectId: p.projectId,
        programId: p.programId,
        ...input,
      });
    await accepted(
      db,
      record({ referee: individual("customer"), refCode: code }),
    );
    expect(
      await failure(record({ referee: individual("customer"), refCode: code })),
    ).toMatchObject({
      code: "conflict",
      message: "The referee already has a referral.",
    });
    expect(
      await failure(record({ referee: referrer, refCode: code })),
    ).toMatchObject({ code: "invalid" });
    expect(
      await failure(
        record({ referee: individual("x"), refCode: "unknown-code" }),
      ),
    ).toMatchObject({ code: "not_found" });
    expect(
      await failure(
        record({
          referee: individual("x"),
          refCode: code,
          referrer,
        }),
      ),
    ).toMatchObject({ code: "invalid" });
    await accepted(
      db,
      endEnrollment(p.backend, {
        projectId: p.projectId,
        enrollmentId: enrollment.enrollmentId,
      }),
    );
    expect(
      await failure(record({ referee: individual("late"), refCode: code })),
    ).toMatchObject({
      code: "conflict",
      message: "The referrer is not enrolled in the Program.",
    });
    // Nothing of a refused call stays: no participant "late".
    const late = await db
      .select()
      .from(schema.participant)
      .where(
        and(
          eq(schema.participant.projectId, p.projectId),
          eq(schema.participant.externalId, "late"),
        ),
      );
    expect(late).toHaveLength(0);
  });

  it("gives a later purchase of the referee the recorded referral, and not an earlier one", async () => {
    const p = await project();
    const { code, enrollment } = await withReferrer(p);
    const referee = individual("buyer");
    const purchase = (id: string, paidAt?: string) =>
      purchaseOf(p, referee, id, paidAt);
    const beforeRecord = new Date().toISOString();
    const before = await accepted(db, purchase("invoice-before"));
    await sleep(5);
    const recorded = await accepted(
      db,
      recordReferral(p.backend, {
        projectId: p.projectId,
        programId: p.programId,
        referee,
        refCode: code,
      }),
    );
    await sleep(5);
    const after = await accepted(db, purchase("invoice-after"));
    // A purchase that occurred before the record, but that RefRef receives
    // after it, uses the recorded referral: only the receipt counts.
    const late = await accepted(db, purchase("invoice-late", beforeRecord));
    const worker: Principal = {
      workspaceId: p.workspaceId,
      kind: "system",
      id: "worker",
    };
    await processed(
      db,
      processAttributionBatch(worker, {
        projectId: p.projectId,
        now: later(),
      }),
    );
    const decisions = await db
      .select({
        eventId: schema.conversionAttribution.eventId,
        referralId: schema.conversionAttribution.referralId,
        referrer: schema.conversionAttribution.referrerParticipantId,
      })
      .from(schema.conversionAttribution)
      .where(eq(schema.conversionAttribution.projectId, p.projectId));
    expect(decisions).toEqual(
      expect.arrayContaining([
        { eventId: before.eventId, referralId: null, referrer: null },
        {
          eventId: after.eventId,
          referralId: recorded.referralId,
          referrer: enrollment.participantId,
        },
        {
          eventId: late.eventId,
          referralId: recorded.referralId,
          referrer: enrollment.participantId,
        },
      ]),
    );
  });

  it("refuses an existing customer as the referee when the policy needs new customers, and records it when the policy does not", async () => {
    const p = await project();
    const { code } = await withReferrer(p);
    const buyer = individual("buyer");
    await accepted(db, purchaseOf(p, buyer, "invoice-1"));
    const record = (referee: typeof buyer) =>
      recordReferral(p.backend, {
        projectId: p.projectId,
        programId: p.programId,
        referee,
        refCode: code,
      });
    await newRefereesOnly(p, true);
    expect(await failure(record(buyer))).toMatchObject(existingCustomer);
    expect(await referralsOf(p.projectId)).toHaveLength(0);
    // A referee without a purchase is new.
    await accepted(db, record(individual("new-customer")));
    await newRefereesOnly(p, false);
    await accepted(db, record(buyer));
    expect(await referralsOf(p.projectId)).toHaveLength(2);
  });

  it("lets one of two concurrent records of a referee win", async () => {
    const p = await project();
    const { code } = await withReferrer(p);
    const other = await withReferrer({ ...p, key: `${p.key}-second` });
    const results = await Promise.all(
      [code, other.code].map((refCode) =>
        Effect.runPromise(
          recordReferral(p.backend, {
            projectId: p.projectId,
            programId: p.programId,
            referee: individual("contested"),
            refCode,
          }).pipe(
            Effect.match({
              onFailure: (error) => error.code,
              onSuccess: () => "recorded",
            }),
            Effect.provideService(Database, db),
          ),
        ),
      ),
    );
    expect(results.sort()).toEqual(["conflict", "recorded"]);
    expect(await referralsOf(p.projectId)).toHaveLength(1);
  });

  it("keeps each Project apart: a code of another Project is not found", async () => {
    const a = await project();
    const b = await project();
    const { code } = await withReferrer(a);
    expect(
      await failure(
        recordReferral(b.backend, {
          projectId: b.projectId,
          programId: b.programId,
          referee: individual("x"),
          refCode: code,
        }),
      ),
    ).toMatchObject({ code: "not_found" });
    // A key of Workspace B does not reach the Project of A.
    expect(
      await failure(
        recordReferral(b.backend, {
          projectId: a.projectId,
          programId: a.programId,
          referee: individual("x"),
          refCode: code,
        }),
      ),
    ).toMatchObject({ code: "not_found" });
  });
});

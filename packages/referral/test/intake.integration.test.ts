import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import type { ParticipantRef } from "@refref/api-contracts/v1";
import {
  commencementSourceFactId,
  participantSignupEventId,
  purchaseSourceEventId,
} from "@refref/types";
import { and, eq, sql as drizzleSql } from "drizzle-orm";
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
  createReferralCode,
  enrollParticipant,
  initializeWidget,
  intakeEvent,
  intakePurchaseAdjustment,
  intakeSubscriptionFact,
  processAttributionBatch,
  submitPaidHistory,
} from "../src/index.js";
import { lockProgramParticipant } from "../src/participants.js";
import {
  apiSource,
  principalRef,
  type Principal,
  type ReferralError,
} from "../src/service.js";
import {
  hold,
  noUnwrittenColumns,
  unwrittenColumns,
  waitingFor,
} from "./helpers.js";
import { later, processed, refundInput } from "./tenant-facts.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;

function startedCluster() {
  if (!cluster) throw new Error("PostgreSQL test cluster did not start.");
  return cluster;
}
let sql: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
let sequence = 0;
const instant = "2026-09-22T10:00:00Z";
const earlier = "2026-09-01T00:00:00Z";
const signingSecret = "intake-test-project-secret-long-enough-for-hs256";

beforeAll(async () => {
  cluster = await startPostgres();
  sql = await migratedDatabase(cluster, "intake");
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
  const outcome = await run(operation);
  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}

async function rejected<A>(
  operation: Effect.Effect<A, ReferralError, Database>,
  code: ReferralError["code"],
) {
  expect(await run(operation)).toMatchObject({ ok: false, error: { code } });
}

async function fixture() {
  const key = `intake-${++sequence}`;
  const { workspaceId, projectId, programId } = await createWorkspaceProject(
    sql,
    key,
    signingSecret,
  );
  const principal = {
    workspaceId,
    kind: "api_key",
    id: `service-${key}`,
    environment: "live",
  } satisfies Principal;
  return { principal, projectId, programId };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
/** The API sources of the Project; the first intake creates one. */
const apiSources = (f: Fixture) =>
  db
    .select()
    .from(schema.sourceNamespace)
    .where(
      and(
        eq(schema.sourceNamespace.projectId, f.projectId),
        eq(schema.sourceNamespace.provider, "api"),
      ),
    );
/** The ID of the API source, which the first intake created. */
async function apiSourceId(f: Fixture) {
  const [row] = await apiSources(f);
  if (!row) throw new Error("Missing API source");
  return row.id;
}
/** A group participant, as the tenant names it. */
const group = (externalId: string): ParticipantRef => ({
  kind: "group",
  externalId,
});
const individual = (externalId: string) => ({
  kind: "individual" as const,
  externalId,
});
function signup(
  f: Fixture,
  sourceEventId = "signup:account-a",
  externalId = "account-a",
) {
  return {
    type: "signup" as const,
    projectId: f.projectId,
    sourceEventId,
    participant: group(externalId),
    occurredAt: instant,
  };
}
/** The server derives the Event key and time from the resource. */
function purchase(
  f: Fixture,
  externalResourceId = "invoice-a",
  externalId = "account-a",
) {
  return {
    type: "purchase" as const,
    projectId: f.projectId,
    participant: group(externalId),
    purchase: {
      resourceType: "invoice" as const,
      externalResourceId,
      paidAt: instant,
      currency: "USD",
      currencyExponent: 2,
      paidAmountMinor: "12000",
      taxMinor: "2000",
      commissionableAmountMinor: "10000",
    },
  };
}
function commencement(f: Fixture, externalId = "account-a") {
  return {
    projectId: f.projectId,
    participant: group(externalId),
    occurredAt: instant,
    externalSubscriptionId: "contract-a",
    externalProviderSubscriptionId: "provider-sub-a",
    kind: "subscription.started" as const,
    commencementPhase: "trial" as const,
  };
}
async function eventId(f: Fixture, sourceEventId: string) {
  const [row] = await sql<
    { id: string }[]
  >`SELECT id FROM event WHERE project_id = ${f.projectId} AND source_namespace_id = ${await apiSourceId(f)} AND source_event_id = ${sourceEventId}`;
  if (!row) throw new Error("Accepted conversion was not persisted");
  return row.id;
}
/** The participants of the Project, in binary `(kind, externalId)` order. */
function participants(f: Fixture) {
  return sql<
    {
      id: string;
      kind: string;
      external_id: string;
      provenance: { principal: string; operation: string };
    }[]
  >`SELECT id, kind, external_id, provenance FROM participant
    WHERE project_id = ${f.projectId}
    ORDER BY kind COLLATE "C", external_id COLLATE "C"`;
}
function history(f: Fixture, sourceEvidenceId = "history-a") {
  return {
    projectId: f.projectId,
    sourceEvidenceId,
    participant: group("account-a"),
    coverage: {
      from: earlier,
      through: instant,
      complete: true,
      purchaseKeys: [
        {
          resourceType: "invoice",
          externalResourceId: "invoice-a",
        },
      ],
    },
    sourceSnapshot: {
      reference: "retained-snapshot",
      invoiceIds: ["invoice-a"],
      verifiedBy: "backend",
    },
  };
}

describe("participants of facts", () => {
  it("checks Workspace ownership before creating participants", async () => {
    const own = await fixture();
    const other = await fixture();
    await rejected(intakeEvent(other.principal, signup(own)), "not_found");
    expect(await participants(own)).toHaveLength(0);
  });

  it("creates the participant with its first fact and reuses it for later facts", async () => {
    const f = await fixture();
    const first = await accepted(intakeEvent(f.principal, signup(f)));
    const [created] = await participants(f);
    expect(created).toMatchObject({
      id: first.participantId,
      kind: "group",
      external_id: "account-a",
      provenance: {
        principal: principalRef(f.principal),
        operation: "intakeEvent",
      },
    });
    const later = await accepted(intakeEvent(f.principal, purchase(f)));
    const fact = await accepted(
      intakeSubscriptionFact(f.principal, commencement(f)),
    );
    expect(later.participantId).toBe(first.participantId);
    expect(fact.participantId).toBe(first.participantId);
    expect(await participants(f)).toHaveLength(1);
    expect(await unwrittenColumns(db, f.projectId)).toEqual([
      noUnwrittenColumns,
    ]);
  });

  it("requires the kind, and gives (individual, x) and (group, x) two participants", async () => {
    const f = await fixture();
    await rejected(
      intakeEvent(f.principal, {
        ...signup(f),
        participant: { externalId: "account-a" },
      }),
      "invalid",
    );
    const asGroup = await accepted(intakeEvent(f.principal, signup(f)));
    const asIndividual = await accepted(
      intakeEvent(f.principal, {
        ...signup(f, "signup:individual"),
        participant: individual("account-a"),
      }),
    );
    expect(asIndividual.participantId).not.toBe(asGroup.participantId);
    expect(
      (await participants(f)).map(({ kind, external_id }) => [
        kind,
        external_id,
      ]),
    ).toEqual([
      ["group", "account-a"],
      ["individual", "account-a"],
    ]);
  });

  it("creates individual actors apart from the participant: two users of one group, and one user of two groups", async () => {
    const f = await fixture();
    const alice = individual("alice");
    const first = await accepted(
      intakeEvent(f.principal, { ...signup(f, "signup-a"), actor: alice }),
    );
    await accepted(
      intakeEvent(f.principal, {
        ...purchase(f),
        actor: individual("bob"),
      }),
    );
    await accepted(
      intakeEvent(f.principal, {
        ...signup(f, "signup-b", "account-b"),
        actor: alice,
      }),
    );
    // A person who acts for itself is the participant and the actor.
    const self = await accepted(
      intakeEvent(f.principal, {
        ...signup(f, "signup-self"),
        participant: alice,
        actor: alice,
      }),
    );
    const rows = await participants(f);
    expect(
      rows.map(({ kind, external_id, provenance }) => [
        kind,
        external_id,
        provenance.operation,
      ]),
    ).toEqual([
      ["group", "account-a", "intakeEvent"],
      ["group", "account-b", "intakeEvent"],
      ["individual", "alice", "intakeEvent"],
      ["individual", "bob", "intakeEvent"],
    ]);
    const id = (externalId: string) =>
      rows.find((row) => row.external_id === externalId)?.id;
    const events = await sql<
      { source_event_id: string; participant_id: string; actor: string }[]
    >`SELECT source_event_id, participant_id, actor_participant_id AS actor
      FROM event WHERE project_id = ${f.projectId}
      ORDER BY source_event_id COLLATE "C"`;
    expect(events).toEqual([
      {
        source_event_id: "invoice-paid:invoice-a",
        participant_id: id("account-a"),
        actor: id("bob"),
      },
      {
        source_event_id: "signup-a",
        participant_id: first.participantId,
        actor: id("alice"),
      },
      {
        source_event_id: "signup-b",
        participant_id: id("account-b"),
        actor: id("alice"),
      },
      {
        source_event_id: "signup-self",
        participant_id: self.participantId,
        actor: self.participantId,
      },
    ]);
    expect(
      await sql`SELECT id FROM program_enrollment WHERE project_id = ${f.projectId}`,
    ).toHaveLength(0);
  });

  it("creates the actor of a Subscription fact and keeps it in the fact identity", async () => {
    const f = await fixture();
    const input = {
      ...commencement(f, "account-c"),
      actor: individual("dana"),
    };
    const fact = await accepted(intakeSubscriptionFact(f.principal, input));
    const rows = await participants(f);
    expect(
      rows.map(({ kind, external_id, provenance }) => [
        kind,
        external_id,
        provenance.operation,
      ]),
    ).toEqual([
      ["group", "account-c", "intakeSubscriptionFact"],
      ["individual", "dana", "intakeSubscriptionFact"],
    ]);
    expect(
      await sql`SELECT participant_id, actor_participant_id FROM subscription_fact WHERE project_id = ${f.projectId}`,
    ).toEqual([
      {
        participant_id: fact.participantId,
        actor_participant_id: rows.find((row) => row.external_id === "dana")
          ?.id,
      },
    ]);
    // A retry with another actor changes the facts, and creates no participant.
    await rejected(
      intakeSubscriptionFact(f.principal, {
        ...input,
        actor: individual("erin"),
      }),
      "facts_conflict",
    );
    expect(await participants(f)).toHaveLength(2);
  });

  it("creates a participant of one Project only", async () => {
    const own = await fixture();
    const other = await fixture();
    const theirs = await accepted(
      intakeEvent(other.principal, {
        ...signup(other),
        participant: individual("alice"),
      }),
    );
    const ours = await accepted(
      intakeEvent(own.principal, {
        ...signup(own),
        participant: individual("alice"),
      }),
    );
    expect(ours.participantId).not.toBe(theirs.participantId);
    expect(await participants(own)).toMatchObject([{ id: ours.participantId }]);
    expect(await participants(other)).toMatchObject([
      { id: theirs.participantId },
    ]);
  });

  it("only resolves the participant for paid history", async () => {
    const f = await fixture();
    await accepted(intakeEvent(f.principal, signup(f)));
    const unknown = group("unknown-account");
    expect(
      await run(
        submitPaidHistory(f.principal, { ...history(f), participant: unknown }),
      ),
    ).toMatchObject({
      ok: false,
      error: { code: "not_found", message: "Participant not found." },
    });
    expect(await participants(f)).toHaveLength(1);
    expect(
      await sql`SELECT id FROM paid_history_evidence WHERE project_id = ${f.projectId}`,
    ).toHaveLength(0);
  });

  it("creates one participant for concurrent first facts", async () => {
    const f = await fixture();
    const outcomes = await Promise.all(
      Array.from({ length: 4 }, (_, index) =>
        accepted(
          intakeEvent(f.principal, {
            ...purchase(f, `invoice-${index}`),
            actor: individual("alice"),
          }),
        ),
      ),
    );
    expect(new Set(outcomes.map((outcome) => outcome.participantId)).size).toBe(
      1,
    );
    expect(await participants(f)).toHaveLength(2);
  });

  it("creates one participant when different operations name it at the same time", async () => {
    const f = await fixture();
    // The principal of the Widget init route.
    const widget: Principal = {
      workspaceId: f.principal.workspaceId,
      kind: "system",
      id: "widget",
    };
    const operations = [
      "initializeWidget",
      "enrollParticipant",
      "createReferralCode",
      "intakeEvent",
    ];
    for (const round of [1, 2, 3]) {
      const participant = individual(`everyone-${round}`);
      const results = await Promise.all([
        accepted(
          initializeWidget(widget, {
            projectId: f.projectId,
            programId: f.programId,
            participant,
          }),
        ),
        accepted(
          enrollParticipant(f.principal, {
            projectId: f.projectId,
            participant,
            programId: f.programId,
          }),
        ),
        accepted(
          createReferralCode(f.principal, {
            programId: f.programId,
            projectId: f.projectId,
            participant,
          }),
        ),
        accepted(
          intakeEvent(f.principal, {
            ...signup(f, `signup:${participant.externalId}`),
            participant,
            actor: participant,
          }),
        ),
      ]);
      const rows = (await participants(f)).filter(
        (row) => row.external_id === participant.externalId,
      );
      expect(rows).toHaveLength(1);
      expect(results.map((result) => result.participantId)).toEqual(
        results.map(() => rows[0]?.id),
      );
      // The provenance of the call that created it.
      expect(operations).toContain(rows[0]?.provenance.operation);
    }
  });

  it("creates two participants for concurrent calls that name one external ID with two kinds", async () => {
    const f = await fixture();
    const results = await Promise.all(
      [individual("42"), group("42")].flatMap((participant) => [
        accepted(
          intakeEvent(f.principal, {
            ...signup(f, `signup:${participant.kind}`),
            participant,
          }),
        ),
        accepted(
          enrollParticipant(f.principal, {
            projectId: f.projectId,
            participant,
            programId: f.programId,
          }),
        ),
      ]),
    );
    const rows = await participants(f);
    expect(rows.map(({ kind, external_id }) => [kind, external_id])).toEqual([
      ["group", "42"],
      ["individual", "42"],
    ]);
    expect(results.map((result) => result.participantId)).toEqual([
      rows[1]?.id,
      rows[1]?.id,
      rows[0]?.id,
      rows[0]?.id,
    ]);
  });

  it("makes a fact wait for a Program write on its actor, then commits it", async () => {
    const f = await fixture();
    const actor = individual("program-writer");
    const { participantId } = await accepted(
      enrollParticipant(f.principal, {
        projectId: f.projectId,
        participant: actor,
        programId: f.programId,
      }),
    );
    // A Program write (rule R2) holds the actor FOR UPDATE.
    const writer = hold(db, (tx) =>
      lockProgramParticipant(tx, f.projectId, participantId),
    );
    const pid = await writer.pid;
    const fact = run(
      intakeEvent(f.principal, { ...signup(f, "signup:acted"), actor }),
    );
    try {
      // The foreign-key check of the actor waits for the Program write.
      await expect
        .poll(async () => (await waitingFor(db, pid)).length, {
          timeout: 10_000,
        })
        .toBe(1);
    } finally {
      await writer.release();
    }
    expect(await fact).toMatchObject({ ok: true });
    expect(
      await sql`SELECT actor_participant_id FROM event WHERE project_id = ${f.projectId} AND source_event_id = 'signup:acted'`,
    ).toEqual([{ actor_participant_id: participantId }]);
  });

  it("commits concurrent facts whose actors are each other's participants", async () => {
    const f = await fixture();
    // Each pair creates both participants, in opposite roles.
    const facts = Array.from({ length: 5 }, (_, index) => {
      const left = individual(`left-${index}`);
      const right = individual(`right-${index}`);
      return [
        { participant: left, actor: right },
        { participant: right, actor: left },
      ];
    }).flat();
    const outcomes = await Promise.all(
      facts.map(({ participant, actor }) =>
        run(
          intakeEvent(f.principal, {
            ...signup(f, `signup:${participant.externalId}`),
            participant,
            actor,
          }),
        ),
      ),
    );
    expect(outcomes.filter((outcome) => !outcome.ok)).toEqual([]);
    expect(await participants(f)).toHaveLength(10);
  });
});

describe("open event types", () => {
  it("refuses a type that no benefit rule or qualifying type of the Project names, before any write", async () => {
    const f = await fixture();
    const review = {
      ...signup(f, "review:1"),
      type: "custom_review",
      sourceDeliveryId: "delivery-review",
    };
    await rejected(intakeEvent(f.principal, review), "unknown_event_type");
    expect(await participants(f)).toHaveLength(0);
    expect(
      await sql`SELECT id FROM intake_receipt WHERE project_id = ${f.projectId}`,
    ).toHaveLength(0);
    // A rule of another Project does not name it.
    const other = await fixture();
    const reviewRule = async (p: Fixture) =>
      sql`INSERT INTO benefit_rule (id,project_id,program_id,program_kind,event_type,beneficiary_role,purpose,name,initial_effective_at)
        VALUES (${`${p.projectId}-review-rule`},${p.projectId},${await createLoyaltyProgram(db, p.projectId, [])},'loyalty','custom_review','subject','primary','Review reward',now())`;
    await reviewRule(other);
    await rejected(intakeEvent(f.principal, review), "unknown_event_type");
    await reviewRule(f);
    const accepted1 = await accepted(intakeEvent(f.principal, review));
    // A tenant-defined type waits for its decision like every other fact,
    // becomes no acquisition when it does not qualify, and
    // converges on retry.
    expect(accepted1.processingReason).toBe("awaiting_attribution");
    expect(await accepted(intakeEvent(f.principal, review))).toEqual(accepted1);
    expect(
      await sql`SELECT id FROM acquisition WHERE project_id = ${f.projectId}`,
    ).toHaveLength(0);
    // The type is part of the fact identity.
    await rejected(
      intakeEvent(f.principal, { ...review, type: "signup" }),
      "facts_conflict",
    );
    // A derived purchase key is refused by the contract.
    await rejected(
      intakeEvent(f.principal, { ...review, sourceEventId: "order-paid:1" }),
      "invalid",
    );
  });

  it("accepts a qualifying type without a benefit rule and makes it the acquisition", async () => {
    const f = await fixture();
    const demo = { ...signup(f, "demo:1"), type: "custom_demo_booked" };
    await rejected(intakeEvent(f.principal, demo), "unknown_event_type");
    await sql`UPDATE project SET qualifying_event_types = ARRAY['custom_demo_booked'] WHERE id = ${f.projectId}`;
    const booked = await accepted(intakeEvent(f.principal, demo));
    expect(booked.processingReason).toBe("awaiting_attribution");
    // A built-in type stays known when it does not qualify, and is no
    // acquisition then.
    await accepted(
      intakeEvent(f.principal, signup(f, "signup:account-b", "account-b")),
    );
    expect(
      await sql`SELECT event_id FROM acquisition WHERE project_id = ${f.projectId}`,
    ).toEqual([{ event_id: booked.eventId }]);
  });
});

describe("canonical conversion intake", () => {
  it("converges simultaneous identical signups and preserves one Acquisition", async () => {
    const f = await fixture();
    const input = { ...signup(f), sourceDeliveryId: "delivery-a" };
    const outcomes = await Promise.all([
      accepted(intakeEvent(f.principal, input)),
      accepted(intakeEvent(f.principal, input)),
    ]);
    expect(outcomes[0]).toEqual(outcomes[1]);
    expect(
      await sql`SELECT id FROM event WHERE project_id = ${f.projectId}`,
    ).toHaveLength(1);
    expect(
      await sql`SELECT id FROM intake_receipt WHERE project_id = ${f.projectId}`,
    ).toHaveLength(1);
    expect(
      await sql`SELECT id FROM acquisition WHERE project_id = ${f.projectId}`,
    ).toHaveLength(1);
  });

  it("conflicts on changed accepted facts or a delivery key retargeted to another Event", async () => {
    const f = await fixture();
    const input = { ...signup(f), sourceDeliveryId: "delivery-a" };
    await accepted(intakeEvent(f.principal, input));
    await rejected(
      intakeEvent(f.principal, { ...input, occurredAt: earlier }),
      "facts_conflict",
    );
    await rejected(
      intakeEvent(f.principal, { ...input, participant: group("account-b") }),
      "facts_conflict",
    );
    // A delivery key that names another Event is not a changed-facts retry.
    await rejected(
      intakeEvent(f.principal, { ...input, sourceEventId: "another-signup" }),
      "conflict",
    );
    expect(
      await sql`SELECT id FROM event WHERE project_id = ${f.projectId}`,
    ).toHaveLength(1);
    // The rejected retry created no participant.
    expect(await participants(f)).toHaveLength(1);
  });

  it("accepts only one of two concurrent facts claiming the same delivery key", async () => {
    const f = await fixture();
    const outcomes = await Promise.all([
      run(
        intakeEvent(f.principal, {
          ...signup(f, "first-candidate"),
          sourceDeliveryId: "shared-delivery",
        }),
      ),
      run(
        intakeEvent(f.principal, {
          ...signup(f, "second-candidate"),
          sourceDeliveryId: "shared-delivery",
        }),
      ),
    ]);
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
    expect(outcomes.find((outcome) => !outcome.ok)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(
      await sql`SELECT id FROM event WHERE project_id = ${f.projectId}`,
    ).toHaveLength(1);
    expect(
      await sql`SELECT id FROM intake_receipt WHERE project_id = ${f.projectId}`,
    ).toHaveLength(1);
  });

  it("stores one economic Purchase for concurrent receipts of one invoice and exact bigint units", async () => {
    const f = await fixture();
    const input = purchase(f);
    await Promise.all([
      accepted(
        intakeEvent(f.principal, {
          ...input,
          sourceDeliveryId: "delivery-a",
        }),
      ),
      accepted(
        intakeEvent(f.principal, {
          ...input,
          sourceDeliveryId: "delivery-b",
        }),
      ),
    ]);
    const rows =
      await sql`SELECT paid_amount_minor::text AS paid, commissionable_amount_minor::text AS base FROM purchase WHERE project_id = ${f.projectId}`;
    expect(rows).toEqual([{ paid: "12000", base: "10000" }]);
    expect(
      await sql`SELECT id FROM intake_receipt WHERE project_id = ${f.projectId}`,
    ).toHaveLength(2);
    await rejected(
      intakeEvent(f.principal, {
        ...input,
        purchase: { ...input.purchase, currency: "EUR" },
      }),
      "facts_conflict",
    );
  });

  it.each(["sequential", "concurrent"])(
    "rejects competing purchase claims for an unmapped provider alias (%s)",
    async (mode) => {
      const f = await fixture();
      const inputs = [0, 1].map((i) => {
        const input = purchase(f, `invoice-${i}`, `account-${i}`);
        return {
          ...input,
          purchase: {
            ...input.purchase,
            externalSubscriptionId: `contract-${i}`,
            externalProviderSubscriptionId: "unmapped-provider-sub",
          },
        };
      });
      const [first, second] = inputs;
      if (!first || !second) throw new Error("Missing test inputs");
      const outcomes =
        mode === "concurrent"
          ? await Promise.all(
              inputs.map((input) => run(intakeEvent(f.principal, input))),
            )
          : [
              await run(intakeEvent(f.principal, first)),
              await run(intakeEvent(f.principal, second)),
            ];
      expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
      expect(outcomes.find((outcome) => !outcome.ok)).toMatchObject({
        error: { code: "conflict" },
      });
      expect(
        await sql`SELECT id FROM purchase WHERE project_id = ${f.projectId}`,
      ).toHaveLength(1);
      expect(
        await sql`SELECT id FROM subscription_resource WHERE project_id = ${f.projectId}`,
      ).toHaveLength(0);
      const winner = inputs[outcomes.findIndex((outcome) => outcome.ok)];
      if (!winner) throw new Error("Missing winner");
      await accepted(
        intakeSubscriptionFact(f.principal, {
          ...commencement(f, winner.participant.externalId),
          externalSubscriptionId: winner.purchase.externalSubscriptionId,
          externalProviderSubscriptionId: "unmapped-provider-sub",
        }),
      );
      expect(
        await sql`SELECT id FROM subscription_resource WHERE project_id = ${f.projectId}`,
      ).toHaveLength(1);
    },
  );

  it("rejects alternate purchase keys, partial allocations, negative amounts, and mismatched paid time before acceptance", async () => {
    const f = await fixture();
    const input = purchase(f);
    for (const invalid of [
      { ...input, sourceEventId: "notification-a" },
      { ...input, occurredAt: earlier },
      { ...input, paymentStatus: "partially_paid" },
      { ...input, purchase: { ...input.purchase, paidAmountMinor: "6000" } },
      { ...input, purchase: { ...input.purchase, paidAmountMinor: "-1" } },
      {
        ...input,
        purchase: { ...input.purchase, paidAmountMinor: "9223372036854775808" },
      },
    ])
      await rejected(intakeEvent(f.principal, invalid), "invalid");
    expect(
      await sql`SELECT id FROM event WHERE project_id = ${f.projectId}`,
    ).toHaveLength(0);
    expect(await participants(f)).toHaveLength(0);
  });

  it("rejects a Purchase row targeting a signup at the database boundary", async () => {
    const f = await fixture();
    // The contract keeps the derived purchase keys for purchases.
    await rejected(
      intakeEvent(f.principal, signup(f, "invoice-paid:invalid-invoice")),
      "invalid",
    );
    await accepted(intakeEvent(f.principal, signup(f, "signup:invalid")));
    const id = await eventId(f, "signup:invalid");
    // The canonical-key guard (a BEFORE trigger) refuses it before the foreign
    // key does.
    await expect(sql`INSERT INTO purchase
      (id, project_id, event_id, participant_id, source_namespace_id, resource_type, external_resource_id,
       paid_at, currency, currency_exponent, paid_amount_minor, tax_minor, commissionable_amount_minor)
      SELECT 'invalid-purchase', project_id, id, participant_id, source_namespace_id, 'invoice', 'invalid-invoice',
        occurred_at, 'USD', 2, 100, 0, 100
      FROM event WHERE id = ${id}`).rejects.toMatchObject({
      code: "23514",
      message: expect.stringContaining("canonical") as unknown,
    });
    expect(
      await sql`SELECT id FROM purchase WHERE project_id = ${f.projectId}`,
    ).toHaveLength(0);
  });

  it("retains the first accepted Acquisition even when an earlier business occurrence arrives later", async () => {
    const f = await fixture();
    await accepted(intakeEvent(f.principal, purchase(f)));
    const firstId = await eventId(f, "invoice-paid:invoice-a");
    await accepted(
      intakeEvent(f.principal, { ...signup(f), occurredAt: earlier }),
    );
    const [row] =
      await sql`SELECT event_id FROM acquisition WHERE project_id = ${f.projectId}`;
    expect(row?.event_id).toBe(firstId);
    const events =
      await sql`SELECT processing_state, processing_reason FROM event WHERE project_id = ${f.projectId}`;
    expect(events).toHaveLength(2);
    for (const event of events) expect(event.processing_state).toBe("pending");
  });

  it("persists pending work independently of the caller and permits only processing updates", async () => {
    const f = await fixture();
    await accepted(intakeEvent(f.principal, purchase(f)));
    const id = await eventId(f, "invoice-paid:invoice-a");
    await expect(
      sql`UPDATE event SET source_event_id = 'rewritten' WHERE id = ${id}`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      sql`UPDATE purchase SET paid_amount_minor = 13000 WHERE event_id = ${id}`,
    ).rejects.toMatchObject({ code: "23514" });
    await sql`UPDATE event SET attempt_count = attempt_count + 1, processing_reason = 'subscription_origin_unresolved', next_attempt_at = now() WHERE id = ${id}`;
    const fresh = startedCluster().connect("intake");
    const [pending] =
      await fresh`SELECT id, attempt_count, processing_state FROM event WHERE id = ${id} AND processing_state = 'pending' AND next_attempt_at <= now()`;
    expect(pending).toMatchObject({
      id,
      attempt_count: 1,
      processing_state: "pending",
    });
  });
});

describe("subscription lifecycle", () => {
  it("keeps purchases pending when Subscription origin is missing and rejects provider alias ownership changes", async () => {
    const f = await fixture();
    const input = purchase(f);
    await accepted(
      intakeEvent(f.principal, {
        ...input,
        purchase: {
          ...input.purchase,
          externalSubscriptionId: "contract-a",
          externalProviderSubscriptionId: "provider-sub-a",
        },
      }),
    );
    const [sub] =
      await sql`SELECT origin_state FROM subscription WHERE project_id = ${f.projectId}`;
    expect(sub?.origin_state).toBe("unresolved");
    const [event] =
      await sql`SELECT processing_state FROM event WHERE project_id = ${f.projectId}`;
    expect(event?.processing_state).toBe("pending");
    const start = commencement(f);
    await accepted(intakeSubscriptionFact(f.principal, start));
    await rejected(
      intakeSubscriptionFact(f.principal, {
        ...start,
        participant: group("account-b"),
        externalSubscriptionId: "contract-b",
      }),
      "conflict",
    );
    expect(
      await sql`SELECT id FROM subscription_resource WHERE project_id = ${f.projectId}`,
    ).toHaveLength(1);
  });

  it("accepts a purchase with a maximum-length resource ID", async () => {
    const f = await fixture();
    const input = purchase(f, "i".repeat(512));
    const sourceEventId = purchaseSourceEventId(input.purchase);
    await accepted(intakeEvent(f.principal, input));
    expect(await eventId(f, sourceEventId)).toBeTruthy();
  });

  it("accepts a commencement with a maximum-length Subscription ID", async () => {
    const f = await fixture();
    const input = {
      ...commencement(f),
      externalSubscriptionId: "s".repeat(512),
    };
    const accepted1 = await accepted(
      intakeSubscriptionFact(f.principal, input),
    );
    const [stored] =
      await sql`SELECT source_fact_id FROM subscription_fact WHERE id = ${accepted1.subscriptionFactId}`;
    expect(stored?.source_fact_id).toBe(
      commencementSourceFactId(input.externalSubscriptionId),
    );
  });
});

describe("authenticated paid-history manifests", () => {
  it("retains exact keys, namespace coverage and the first snapshot; retries cannot change the manifest", async () => {
    const f = await fixture();
    await accepted(intakeEvent(f.principal, purchase(f)));
    const input = history(f);
    const first = await accepted(submitPaidHistory(f.principal, input));
    await accepted(submitPaidHistory(f.principal, input));
    // The snapshot is audit data outside the proof identity.
    expect(
      await accepted(
        submitPaidHistory(f.principal, {
          ...input,
          sourceSnapshot: { reference: "changed" },
        }),
      ),
    ).toEqual(first);
    const [row] =
      await sql`SELECT purchase_keys, source_snapshot FROM paid_history_evidence WHERE project_id = ${f.projectId}`;
    expect(row?.purchase_keys).toEqual(input.coverage.purchaseKeys);
    expect(row?.source_snapshot).toEqual({
      supplied: input.sourceSnapshot,
      authenticatedSubject: principalRef(f.principal),
      workspaceId: f.principal.workspaceId,
    });
    // The tenant's proof covers the API source of the Project.
    expect(
      await sql`SELECT source_namespace_id FROM paid_history_namespace WHERE project_id = ${f.projectId}`,
    ).toEqual([{ source_namespace_id: await apiSourceId(f) }]);
    await rejected(
      submitPaidHistory(f.principal, {
        ...input,
        coverage: { ...input.coverage, purchaseKeys: [] },
      }),
      "facts_conflict",
    );
    await expect(
      sql`UPDATE paid_history_evidence SET complete = false WHERE project_id = ${f.projectId}`,
    ).rejects.toMatchObject({ code: "23514" });
    expect(
      await sql`SELECT id FROM paid_history_evidence WHERE project_id = ${f.projectId}`,
    ).toHaveLength(1);
  });

  it("rejects participant changes and superseded proofs of another participant", async () => {
    const own = await fixture();
    await accepted(intakeEvent(own.principal, purchase(own)));
    await accepted(
      intakeEvent(own.principal, signup(own, "signup-b", "account-b")),
    );
    const input = history(own);
    await accepted(submitPaidHistory(own.principal, input));
    await rejected(
      submitPaidHistory(own.principal, {
        ...input,
        participant: group("account-b"),
      }),
      "facts_conflict",
    );
    const [proof] = await sql<
      { id: string }[]
    >`SELECT id FROM paid_history_evidence WHERE project_id = ${own.projectId}`;
    if (!proof) throw new Error("Missing paid-history evidence");
    await rejected(
      submitPaidHistory(own.principal, {
        ...input,
        sourceEvidenceId: "history-b",
        participant: group("account-b"),
        supersedesEvidenceId: proof.id,
        coverage: { ...input.coverage, purchaseKeys: [] },
      }),
      "not_found",
    );
  });

  it("accepts an immutable missing-fact manifest while keeping conversion processing pending", async () => {
    const f = await fixture();
    await accepted(intakeEvent(f.principal, purchase(f)));
    const input = history(f);
    await accepted(
      submitPaidHistory(f.principal, {
        ...input,
        coverage: {
          ...input.coverage,
          purchaseKeys: [
            ...input.coverage.purchaseKeys,
            {
              resourceType: "invoice",
              externalResourceId: "not-yet-delivered",
            },
          ],
        },
      }),
    );
    const [row] =
      await sql`SELECT processing_state, next_attempt_at FROM event WHERE project_id = ${f.projectId}`;
    expect(row?.processing_state).toBe("pending");
    expect(row?.next_attempt_at).not.toBeNull();
    expect(
      await sql`SELECT id FROM purchase WHERE project_id = ${f.projectId}`,
    ).toHaveLength(1);
  });
});

describe("participant provenance", () => {
  it("keeps the principal and operation that created the participant", async () => {
    const f = await fixture();
    const input = { ...signup(f), sourceDeliveryId: "delivery-a" };
    const first = await accepted(intakeEvent(f.principal, input));
    const rotated = { ...f.principal, id: "rotated-service-account" };
    // An exact retry and a later fact of another principal change nothing.
    expect(await accepted(intakeEvent(rotated, input))).toEqual(first);
    await accepted(intakeEvent(rotated, purchase(f)));
    expect(await participants(f)).toMatchObject([
      {
        id: first.participantId,
        provenance: {
          principal: principalRef(f.principal),
          operation: "intakeEvent",
        },
      },
    ]);
  });

  it("rejects a blank principal id before any write", async () => {
    const f = await fixture();
    await rejected(
      intakeEvent({ ...f.principal, id: "" }, signup(f)),
      "not_found",
    );
    expect(await participants(f)).toHaveLength(0);
  });
});

describe("semantic fact identity", () => {
  it("converges an Event retry with or without a handle, which is not part of the facts", async () => {
    const f = await fixture();
    const input = { ...signup(f), sourceDeliveryId: "delivery-a" };
    const first = await accepted(intakeEvent(f.principal, input));
    // A handle that the Project does not have identifies nothing.
    expect(
      await accepted(
        intakeEvent(f.principal, { ...input, identify: { handle: "hdl_x" } }),
      ),
    ).toEqual({ ...first, identified: false });
    const [stored] = await sql<
      {
        facts_hash: string;
        normalized_facts: Record<string, unknown>;
        payload_hash: string;
      }[]
    >`
      SELECT e.facts_hash, e.normalized_facts, r.payload_hash
      FROM event e
      JOIN intake_receipt r ON r.event_id = e.id
      WHERE e.id = ${first.eventId}`;
    expect(stored?.payload_hash).toBe(stored?.facts_hash);
    expect(stored?.normalized_facts).not.toHaveProperty("identify");
    // Changed business facts are a different fact.
    await rejected(
      intakeEvent(f.principal, { ...input, actor: individual("someone-else") }),
      "facts_conflict",
    );
    // The rejected actor was not created.
    expect(await participants(f)).toHaveLength(1);
  });

  it("accepts one signup for each participant", async () => {
    const f = await fixture();
    const first = await accepted(intakeEvent(f.principal, signup(f)));
    expect(await accepted(intakeEvent(f.principal, signup(f)))).toEqual(first);
    await rejected(
      intakeEvent(f.principal, signup(f, "signup:second")),
      "conflict",
    );
    // Another participant has its own signup.
    await accepted(
      intakeEvent(f.principal, signup(f, "signup:second", "account-b")),
    );
    expect(
      await sql`SELECT id FROM event WHERE project_id = ${f.projectId} AND type = 'signup'`,
    ).toHaveLength(2);
  });

  it("accepts a signup without a key or a time: the key names the participant and the time is the receipt", async () => {
    const f = await fixture();
    const { sourceEventId: _key, occurredAt: _time, ...keyless } = signup(f);
    const first = await accepted(intakeEvent(f.principal, keyless));
    const stored = (id: string) =>
      db
        .select()
        .from(schema.event)
        .where(eq(schema.event.id, id))
        .then(([row]) => row);
    const row = await stored(first.eventId);
    expect(row?.sourceEventId).toBe(
      participantSignupEventId(first.participantId),
    );
    expect(row?.occurredAt).toEqual(row?.receivedAt);
    // The facts keep the request shape, so a retry has the same facts.
    expect(row?.normalizedFacts).not.toHaveProperty("sourceEventId");
    expect(row?.normalizedFacts).not.toHaveProperty("occurredAt");
    expect(await accepted(intakeEvent(f.principal, keyless))).toEqual(first);
    await rejected(
      intakeEvent(f.principal, { ...keyless, actor: individual("other") }),
      "facts_conflict",
    );
    // A participant has one signup, with or without a key.
    await rejected(intakeEvent(f.principal, signup(f)), "conflict");
    const keyed = await accepted(
      intakeEvent(f.principal, signup(f, "signup:b", "account-b")),
    );
    await rejected(
      intakeEvent(f.principal, { ...keyless, participant: group("account-b") }),
      "conflict",
    );
    // A time without a key keeps the time.
    const timed = await accepted(
      intakeEvent(f.principal, {
        ...keyless,
        participant: group("account-c"),
        occurredAt: earlier,
      }),
    );
    expect((await stored(timed.eventId))?.occurredAt).toEqual(
      new Date(earlier),
    );
    expect(keyed.eventId).not.toBe(first.eventId);
  });

  it("keeps the referral code of a fact in its facts", async () => {
    const f = await fixture();
    const input = { ...signup(f), refCode: "code-a" };
    const first = await accepted(intakeEvent(f.principal, input));
    expect(await accepted(intakeEvent(f.principal, input))).toEqual(first);
    // A retry with another code or without the code changes the facts.
    for (const changed of [{ ...input, refCode: "code-b" }, signup(f)])
      await rejected(intakeEvent(f.principal, changed), "facts_conflict");
    // An unknown code records no touch.
    expect(
      await sql`SELECT id FROM touch WHERE event_id = ${first.eventId}`,
    ).toHaveLength(0);
  });

  it("derives the purchase key and time, which pass the canonical-key guard", async () => {
    const f = await fixture();
    const input = purchase(f, "invoice-derived");
    const first = await accepted(intakeEvent(f.principal, input));
    const [row] = await sql`
      SELECT e.source_event_id, e.occurred_at, p.paid_at
      FROM event e JOIN purchase p ON p.event_id = e.id
      WHERE e.id = ${first.eventId}`;
    expect(row?.source_event_id).toBe("invoice-paid:invoice-derived");
    expect(row?.occurred_at).toEqual(row?.paid_at);
    expect(await accepted(intakeEvent(f.principal, input))).toEqual(first);
    await rejected(
      intakeEvent(f.principal, {
        ...input,
        purchase: { ...input.purchase, taxMinor: "1000" },
      }),
      "facts_conflict",
    );
  });

  it("derives the commencement key and converges a Subscription fact retry", async () => {
    const f = await fixture();
    const input = { ...commencement(f), sourceDeliveryId: "delivery-c" };
    const first = await accepted(intakeSubscriptionFact(f.principal, input));
    expect(await accepted(intakeSubscriptionFact(f.principal, input))).toEqual(
      first,
    );
    const [row] = await sql<
      { source_fact_id: string; key_hash: string; payload_hash: string }[]
    >`
      SELECT s.source_fact_id, k.facts_hash AS key_hash, r.payload_hash
      FROM subscription_fact s
      JOIN subscription_fact_key k ON k.subscription_fact_id = s.id
      JOIN intake_receipt r ON r.subscription_fact_id = s.id
      WHERE s.id = ${first.subscriptionFactId}`;
    expect(row).toMatchObject({
      source_fact_id: "commencement:contract-a",
      payload_hash: row?.key_hash,
    });
    await rejected(
      intakeSubscriptionFact(f.principal, {
        ...input,
        commencementPhase: "active",
      }),
      "facts_conflict",
    );
  });

  it("keeps the first continuity evidence of a resource mapping", async () => {
    const f = await fixture();
    await accepted(intakeSubscriptionFact(f.principal, commencement(f)));
    const mapped = {
      projectId: f.projectId,
      participant: group("account-a"),
      occurredAt: instant,
      sourceFactId: "mapped:provider-sub-b",
      externalSubscriptionId: "contract-a",
      externalProviderSubscriptionId: "provider-sub-b",
      kind: "subscription.resource_mapped" as const,
      predecessorExternalProviderSubscriptionId: "provider-sub-a",
      continuityEvidence: { migration: "plan-change-1" },
    };
    const first = await accepted(intakeSubscriptionFact(f.principal, mapped));
    expect(
      await accepted(
        intakeSubscriptionFact(f.principal, {
          ...mapped,
          continuityEvidence: { migration: "reworded" },
        }),
      ),
    ).toEqual(first);
    const [row] = await sql<
      { normalized_facts: { continuityEvidence: unknown } }[]
    >`SELECT normalized_facts FROM subscription_fact WHERE id = ${first.subscriptionFactId}`;
    expect(row?.normalized_facts.continuityEvidence).toEqual(
      mapped.continuityEvidence,
    );
    await rejected(
      intakeSubscriptionFact(f.principal, {
        ...mapped,
        occurredAt: earlier,
      }),
      "facts_conflict",
    );
  });

  it("returns each contract issue in details, with an empty path for the whole body", async () => {
    const f = await fixture();
    const input = purchase(f);
    expect(
      await run(
        intakeEvent(f.principal, {
          ...input,
          sourceEventId: "invoice-paid:invoice-a",
          purchase: { ...input.purchase, taxMinor: "-1" },
        }),
      ),
    ).toMatchObject({
      ok: false,
      error: {
        code: "invalid",
        details: [
          { path: "purchase.taxMinor", message: expect.any(String) as unknown },
          {
            path: "purchase.taxMinor",
            message: "Amount must fit a non-negative PostgreSQL bigint",
          },
          { path: "", message: 'Unrecognized key: "sourceEventId"' },
        ],
      },
    });
  });
});

describe("the API source", () => {
  const refund = (f: Fixture, externalOperationId = "refund-a") =>
    refundInput(f, {
      externalOperationId,
      externalResourceId: "invoice-a",
      occurredAt: instant,
      reason: "Customer refund",
    });
  /**
   * The creation time of the Project. `project.created_at` has no time zone,
   * so the database reads it in the time zone of the session.
   */
  async function projectCreatedAt(f: Fixture) {
    const [project] = await db
      .select({
        createdAt: drizzleSql`${schema.project.createdAt}::timestamptz`.mapWith(
          schema.sourceNamespace.createdAt,
        ),
      })
      .from(schema.project)
      .where(eq(schema.project.id, f.projectId));
    if (!project) throw new Error("Missing Project");
    return project.createdAt;
  }

  it("creates the API source at the first intake, dated at the Project, and keeps each later fact in it", async () => {
    const f = await fixture();
    expect(await apiSources(f)).toEqual([]);
    await accepted(intakeEvent(f.principal, signup(f)));
    const sources = await db
      .select()
      .from(schema.sourceNamespace)
      .where(eq(schema.sourceNamespace.projectId, f.projectId));
    expect(sources).toMatchObject([
      {
        provider: "api",
        accountKey: "default",
        createdAt: await projectCreatedAt(f),
      },
    ]);
    // Each later intake of each kind uses the same source.
    await accepted(intakeEvent(f.principal, purchase(f)));
    await accepted(intakeSubscriptionFact(f.principal, commencement(f)));
    await accepted(intakePurchaseAdjustment(f.principal, refund(f)));
    await accepted(submitPaidHistory(f.principal, history(f)));
    expect(
      await sql`SELECT id FROM source_namespace WHERE project_id = ${f.projectId}`,
    ).toEqual([{ id: sources[0]?.id }]);
    for (const table of [
      "event",
      "purchase",
      "subscription",
      "subscription_fact",
      "purchase_adjustment",
      "paid_history_evidence",
      "paid_history_namespace",
    ])
      expect(
        await sql`SELECT DISTINCT source_namespace_id FROM ${sql(table)} WHERE project_id = ${f.projectId}`,
        table,
      ).toEqual([{ source_namespace_id: sources[0]?.id }]);
  });

  it.each([1, 2, 3])(
    "creates one API source for concurrent first intakes (round %i)",
    async () => {
      const f = await fixture();
      const outcomes = await Promise.all([
        run(intakeEvent(f.principal, signup(f))),
        run(intakeEvent(f.principal, signup(f, "signup:b", "account-b"))),
        run(intakeEvent(f.principal, purchase(f, "invoice-c", "account-c"))),
        run(intakeSubscriptionFact(f.principal, commencement(f, "account-d"))),
        run(intakePurchaseAdjustment(f.principal, refund(f))),
      ]);
      expect(outcomes.filter((outcome) => !outcome.ok)).toEqual([]);
      expect(await apiSources(f)).toHaveLength(1);
    },
  );

  it("dates the API source at the creation of the Project in a session outside UTC", async () => {
    const f = await fixture();
    const [row] = await db.transaction(async (tx) => {
      // `now()` writes the local time of the session in `project.created_at`.
      await tx.execute(drizzleSql`SET LOCAL TimeZone = 'Asia/Kolkata'`);
      await tx.execute(
        drizzleSql`UPDATE project SET created_at = now() WHERE id = ${f.projectId}`,
      );
      const source = await apiSource(tx, f.projectId);
      return tx.execute<{ atCreation: boolean }>(
        drizzleSql`SELECT created_at = now() AS "atCreation" FROM source_namespace WHERE id = ${source.id}`,
      );
    });
    expect(row).toEqual({ atCreation: true });
  });

  it("decides a signup from before the Project as an existing user's, and identifies no handle", async () => {
    const f = await fixture();
    const createdAt = await projectCreatedAt(f);
    // A policy from before the Project, so the source decides the signup.
    await db.insert(schema.attributionPolicyVersion).values({
      projectId: f.projectId,
      version: 1,
      publishedAt: new Date(earlier),
      effectiveAt: new Date(earlier),
      author: principalRef(f.principal),
      changeNote: "Historical policy",
    });
    const handle = async (name: string) => {
      const id = `${f.projectId}-${name}`;
      await db
        .insert(schema.handle)
        .values({ id, projectId: f.projectId, kind: "browser" });
      return id;
    };
    const existingHandle = await handle("existing");
    const before = new Date(createdAt.getTime() - 86_400_000);
    const existing = await accepted(
      intakeEvent(f.principal, {
        ...signup(f),
        occurredAt: before.toISOString(),
        identify: { handle: existingHandle },
      }),
    );
    expect(existing).toMatchObject({ identified: false });
    // A signup at its receipt, after the creation of the Project, identifies
    // its handle.
    const { occurredAt: _time, ...atReceipt } = signup(
      f,
      "signup:b",
      "account-b",
    );
    const fresh = await accepted(
      intakeEvent(f.principal, {
        ...atReceipt,
        identify: { handle: await handle("new") },
      }),
    );
    expect(fresh).toMatchObject({ identified: true });
    expect(
      await sql`SELECT handle_id FROM identification WHERE project_id = ${f.projectId}`,
    ).toEqual([{ handle_id: `${f.projectId}-new` }]);
    await processed(
      db,
      processAttributionBatch(f.principal, {
        projectId: f.projectId,
        now: later(),
      }),
    );
    const [decision] = await db
      .select()
      .from(schema.conversionAttribution)
      .where(eq(schema.conversionAttribution.eventId, existing.eventId));
    expect(decision).toMatchObject({
      outcome: "unattributed",
      method: "customer_eligibility",
      reason: "predates_source_namespace",
      inputs: {
        occurredAt: before.toISOString(),
        sourceNamespaceCreatedAt: createdAt.toISOString(),
      },
    });
  });

  it("refuses a body that names a source namespace, before any write", async () => {
    const f = await fixture();
    const sourceNamespaceId = "source";
    const unknownKey = (path: string, key: string) => ({
      ok: false,
      error: {
        code: "invalid",
        details: [{ path, message: `Unrecognized key: "${key}"` }],
      },
    });
    const operations: Effect.Effect<unknown, ReferralError, Database>[] = [
      intakeEvent(f.principal, { ...signup(f), sourceNamespaceId }),
      intakeEvent(f.principal, { ...purchase(f), sourceNamespaceId }),
      intakeSubscriptionFact(f.principal, {
        ...commencement(f),
        sourceNamespaceId,
      }),
      intakePurchaseAdjustment(f.principal, {
        ...refund(f),
        sourceNamespaceId,
      }),
      submitPaidHistory(f.principal, { ...history(f), sourceNamespaceId }),
    ];
    for (const operation of operations)
      expect(await run(operation)).toMatchObject(
        unknownKey("", "sourceNamespaceId"),
      );
    const input = history(f);
    expect(
      await run(
        submitPaidHistory(f.principal, {
          ...input,
          coverage: { ...input.coverage, namespaceIds: [sourceNamespaceId] },
        }),
      ),
    ).toMatchObject(unknownKey("coverage", "namespaceIds"));
    expect(
      await run(
        submitPaidHistory(f.principal, {
          ...input,
          coverage: {
            ...input.coverage,
            purchaseKeys: input.coverage.purchaseKeys.map((key) => ({
              ...key,
              namespaceId: sourceNamespaceId,
            })),
          },
        }),
      ),
    ).toMatchObject(unknownKey("coverage.purchaseKeys.0", "namespaceId"));
    expect(
      await run(
        intakeSubscriptionFact(f.principal, {
          projectId: f.projectId,
          participant: group("account-a"),
          occurredAt: instant,
          sourceFactId: "mapped:provider-sub-b",
          externalSubscriptionId: "contract-a",
          externalProviderSubscriptionId: "provider-sub-b",
          kind: "subscription.resource_mapped",
          predecessorSourceNamespaceId: sourceNamespaceId,
          predecessorExternalProviderSubscriptionId: "provider-sub-a",
          continuityEvidence: { migration: "plan-change-1" },
        }),
      ),
    ).toMatchObject(unknownKey("", "predecessorSourceNamespaceId"));
    expect(await participants(f)).toHaveLength(0);
    expect(await apiSources(f)).toEqual([]);
  });
});

it("keeps the source order index in immutable purchase fact identity", async () => {
  const f = await fixture();
  const input = purchase(f);
  const indexed = {
    ...input,
    purchase: { ...input.purchase, sourceOrderIndex: 1 },
  };
  const first = await accepted(intakeEvent(f.principal, indexed));
  expect(await accepted(intakeEvent(f.principal, indexed))).toEqual(first);
  await rejected(
    intakeEvent(f.principal, {
      ...input,
      purchase: { ...input.purchase, sourceOrderIndex: 2 },
    }),
    "facts_conflict",
  );
  await rejected(intakeEvent(f.principal, input), "facts_conflict");
  const row = await db.query.event.findFirst({
    where: (table, { eq }) => eq(table.id, first.eventId),
  });
  expect(row?.normalizedFacts).toMatchObject({
    purchase: { sourceOrderIndex: 1 },
  });
});

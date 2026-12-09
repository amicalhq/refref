import { schema, type DBType } from "@refref/coredb";
import {
  webhookEventSchema,
  type WebhookEvent,
} from "@refref/api-contracts/v1";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import {
  createLoyaltyProgram,
  createTenantWorld,
  migratedDatabase,
} from "../../coredb/test/tenant-world.js";
import { intakeEvent } from "../src/events.js";
import { processAttributionBatch } from "../src/processing.js";
import { createBenefitRule } from "../src/terms.js";
import type { Principal } from "../src/service.js";
import { listWebhookEvents } from "../src/webhook-events.js";
import { settled } from "./helpers.js";
import {
  accepted,
  processed,
  seedTenantFacts,
  type TenantProjectFacts,
} from "./tenant-facts.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let db: DBType;
let p1: TenantProjectFacts;
let principal: Principal;

beforeAll(async () => {
  cluster = await startPostgres();
  const sql = await migratedDatabase(cluster, "webhook_events");
  db = drizzle(sql, { schema });
  const world = await createTenantWorld(sql);
  ({ p1 } = await seedTenantFacts(db, world));
  principal = {
    workspaceId: p1.workspaceId,
    kind: "api_key",
    id: "webhook-events",
    environment: "live",
  };
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});

const feed = async () => {
  await settled(db);
  return (
    await accepted(
      db,
      listWebhookEvents(principal, { projectId: p1.projectId, limit: 500 }),
    )
  ).events;
};
const ofType = <T extends WebhookEvent["type"]>(
  events: WebhookEvent[],
  type: T,
) =>
  events.filter(
    (event): event is Extract<WebhookEvent, { type: T }> => event.type === type,
  );

describe("webhook events", () => {
  it("records each fact once, in the published shape of its type", async () => {
    const events = await feed();
    for (const event of events)
      expect(webhookEventSchema.parse(event)).toEqual(event);
    const [referral] = ofType(events, "referral.created");
    expect(ofType(events, "referral.created")).toHaveLength(1);
    expect(referral!.data.referral).toMatchObject({
      id: p1.referralId,
      referee: { kind: "individual", externalId: p1.refereeExternalId },
      bindingEventId: p1.signupEventId,
    });
    // The signup carries the decision that bound the referral.
    const signup = ofType(events, "event.recorded").find(
      (event) => event.data.event.id === p1.signupEventId,
    );
    expect(signup!.data).toMatchObject({
      event: {
        type: "signup",
        participant: referral!.data.referral.referee,
        purchase: null,
      },
      attribution: {
        outcome: "attributed",
        referralId: p1.referralId,
        referrer: referral!.data.referral.referrer,
      },
    });
    expect(
      ofType(events, "reward.earned").map((event) => event.data.reward.id),
    ).toContain(p1.earnedRewardId);
  });

  it("records a participant once at intake, and a tenant-defined Event with its decision", async () => {
    // A tenant-defined type needs a rule that names it.
    await accepted(
      db,
      createBenefitRule(principal, {
        projectId: p1.projectId,
        programId: await createLoyaltyProgram(db, p1.projectId, []),
        eventType: "custom_note",
        beneficiaryRole: "subject",
        purpose: "primary",
        name: "Notes",
        terms: {
          benefitKind: "custom",
          calculation: "fixed_quantity",
          quantity: 1,
          unitKey: p1.customUnitKey,
          durationMode: "lifetime",
          changeNote: "Launch",
        },
      }),
    );
    const before = await feed();
    const participant = { kind: "individual" as const, externalId: "fresh-42" };
    for (const sourceEventId of ["note:1", "note:2"])
      await accepted(
        db,
        intakeEvent(principal, {
          type: "custom_note",
          projectId: p1.projectId,
          sourceEventId,
          participant,
          occurredAt: "2024-02-01T12:00:00.000Z",
        }),
      );
    const added = async () => (await feed()).slice(before.length);
    expect((await added()).map((event) => event.type)).toEqual([
      "participant.created",
    ]);
    // Every Event gets its decision, and is recorded with it.
    await processed(
      db,
      processAttributionBatch(principal, { projectId: p1.projectId }),
    );
    const recorded = ofType(await added(), "event.recorded");
    expect(recorded.map((event) => event.data.event.sourceEventId)).toEqual([
      "note:1",
      "note:2",
    ]);
    expect(recorded[0]!.data).toMatchObject({
      event: { type: "custom_note", participant },
      attribution: {
        outcome: "unattributed",
        reason: "not_qualifying_type",
        referralId: null,
        programId: null,
        referrer: null,
      },
    });
  });

  it("delivers only the types that an endpoint subscribes to", async () => {
    const deliveries = await db
      .select({ type: schema.webhookEvent.type })
      .from(schema.webhookDelivery)
      .innerJoin(
        schema.webhookEvent,
        and(
          eq(schema.webhookEvent.projectId, schema.webhookDelivery.projectId),
          eq(schema.webhookEvent.id, schema.webhookDelivery.eventId),
        ),
      )
      .where(eq(schema.webhookDelivery.endpointId, p1.subscribedEndpointId));
    expect(deliveries).toEqual([{ type: "referral.created" }]);
  });
});

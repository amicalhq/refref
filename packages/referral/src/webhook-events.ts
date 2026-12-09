import { schema } from "@refref/coredb";
import {
  listWebhookEventsSchema,
  type ParticipantSummary,
  type WebhookEvent,
  type WebhookEventData,
} from "@refref/api-contracts/v1";
import { currentWebhookApiVersion, type WebhookEventType } from "@refref/types";
import { and, arrayOverlaps, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { decodeCursor, encodeCursor } from "./cursor.js";
import {
  fail,
  operation,
  type Principal,
  type Transaction,
} from "./service.js";

type StoredEvent = typeof schema.webhookEvent.$inferSelect;
type Participant = Pick<
  typeof schema.participant.$inferSelect,
  "id" | "kind" | "externalId"
>;

/** The columns of a `participantSummary`. */
const participantSummaryColumns = {
  id: schema.participant.id,
  kind: schema.participant.kind,
  externalId: schema.participant.externalId,
};

/** A participant as webhook events give it. */
const participantSummary = (row: Participant): ParticipantSummary => ({
  participantId: row.id,
  kind: row.kind,
  externalId: row.externalId,
});

/** The participants of `ids` in the Project, by ID. */
export async function participantSummaries(
  tx: Transaction,
  projectId: string,
  ids: string[],
) {
  const rows =
    ids.length === 0
      ? []
      : await tx
          .select(participantSummaryColumns)
          .from(schema.participant)
          .where(
            and(
              eq(schema.participant.projectId, projectId),
              inArray(schema.participant.id, [...new Set(ids)]),
            ),
          );
  const byId = new Map(rows.map((row) => [row.id, participantSummary(row)]));
  return (id: string) => {
    const found = byId.get(id);
    if (!found) throw new Error(`Participant ${id} is not in the Project.`);
    return found;
  };
}

type NewEvent<T extends WebhookEventType> = {
  type: T;
  subjectId: string;
  data: WebhookEventData<T>;
};

/**
 * Appends webhook events of one Project in the transaction of their fact,
 * in the order given, and one delivery for each
 * enabled endpoint of the Project that subscribes to the type of an event.
 * `subjectId` is the ID of the object of the event.
 */
async function recordWebhookEvents(
  tx: Transaction,
  projectId: string,
  events: NewEvent<WebhookEventType>[],
) {
  if (events.length === 0) return;
  const created = await tx
    .insert(schema.webhookEvent)
    .values(
      events.map((event) => ({
        projectId,
        apiVersion: currentWebhookApiVersion,
        ...event,
      })),
    )
    .returning({ id: schema.webhookEvent.id, type: schema.webhookEvent.type });
  const endpoints = await tx
    .select({
      id: schema.webhookEndpoint.id,
      eventTypes: schema.webhookEndpoint.eventTypes,
    })
    .from(schema.webhookEndpoint)
    .where(
      and(
        eq(schema.webhookEndpoint.projectId, projectId),
        eq(schema.webhookEndpoint.enabled, true),
        arrayOverlaps(schema.webhookEndpoint.eventTypes, [
          ...new Set(events.map((event) => event.type)),
        ]),
      ),
    );
  const deliveries = created.flatMap((event) =>
    endpoints
      .filter((endpoint) => endpoint.eventTypes.includes(event.type))
      .map((endpoint) => ({
        projectId,
        endpointId: endpoint.id,
        eventId: event.id,
      })),
  );
  if (deliveries.length > 0)
    await tx.insert(schema.webhookDelivery).values(deliveries);
}

/** Appends one webhook event; see `recordWebhookEvents`. */
export const recordWebhookEvent = <T extends WebhookEventType>(
  tx: Transaction,
  projectId: string,
  type: T,
  subjectId: string,
  data: WebhookEventData<T>,
) => recordWebhookEvents(tx, projectId, [{ type, subjectId, data }]);

/**
 * `participant.created` for each participant that a service created, in one
 * Project. A participant that existed before has no event.
 */
export async function recordParticipantsCreated(
  tx: Transaction,
  projectId: string,
  created: Participant[],
) {
  await recordWebhookEvents(
    tx,
    projectId,
    created.map((row) => ({
      type: "participant.created",
      subjectId: row.id,
      data: { participant: participantSummary(row) },
    })),
  );
}

/** `referral.created`, in the transaction that binds the referral. */
export async function recordReferralCreated(
  tx: Transaction,
  referral: typeof schema.referral.$inferSelect,
) {
  const participant = await participantSummaries(tx, referral.projectId, [
    referral.referrerParticipantId,
    referral.refereeParticipantId,
  ]);
  await recordWebhookEvent(
    tx,
    referral.projectId,
    "referral.created",
    referral.id,
    {
      referral: {
        id: referral.id,
        programId: referral.programId,
        referrer: participant(referral.referrerParticipantId),
        referee: participant(referral.refereeParticipantId),
        touchKind: referral.touchKind,
        bindingEventId: referral.bindingEventId,
        bindingSubscriptionFactId: referral.bindingSubscriptionFactId,
        boundAt: referral.bindingOccurredAt.toISOString(),
      },
    },
  );
}

/** `referral.voided`, in the transaction of the referral void. */
export async function recordReferralVoided(
  tx: Transaction,
  referral: typeof schema.referral.$inferSelect,
  referralVoid: typeof schema.referralVoid.$inferSelect,
  rewardIds: string[],
) {
  const participant = await participantSummaries(tx, referral.projectId, [
    referral.referrerParticipantId,
    referral.refereeParticipantId,
  ]);
  await recordWebhookEvent(
    tx,
    referral.projectId,
    "referral.voided",
    referral.id,
    {
      referral: {
        id: referral.id,
        programId: referral.programId,
        referrer: participant(referral.referrerParticipantId),
        referee: participant(referral.refereeParticipantId),
      },
      void: {
        id: referralVoid.id,
        reasonCode: referralVoid.reasonCode,
        reason: referralVoid.reason,
        voidedAt: referralVoid.createdAt.toISOString(),
      },
      rewardIds,
    },
  );
}

/**
 * `event.recorded` for an accepted Event of any type, with its attribution
 * decision, in the transaction that stores the decision.
 */
export async function recordEventRecorded(
  tx: Transaction,
  event: typeof schema.event.$inferSelect,
  decision: typeof schema.conversionAttribution.$inferSelect,
  // The Purchase of a `purchase` Event, which the caller already read.
  purchase?: typeof schema.purchase.$inferSelect,
) {
  const participant = await participantSummaries(
    tx,
    event.projectId,
    [
      event.participantId,
      event.actorParticipantId,
      decision.referrerParticipantId,
    ].filter((id): id is string => !!id),
  );
  await recordWebhookEvent(tx, event.projectId, "event.recorded", event.id, {
    event: {
      id: event.id,
      type: event.type,
      participant: participant(event.participantId),
      actor: event.actorParticipantId
        ? participant(event.actorParticipantId)
        : null,
      sourceEventId: event.sourceEventId,
      occurredAt: event.occurredAt.toISOString(),
      purchase: purchase
        ? {
            resourceType: purchase.resourceType,
            externalResourceId: purchase.externalResourceId,
            currency: purchase.currency,
            currencyExponent: purchase.currencyExponent,
            paidAmountMinor: purchase.paidAmountMinor.toString(),
            taxMinor: purchase.taxMinor.toString(),
            commissionableAmountMinor:
              purchase.commissionableAmountMinor.toString(),
          }
        : null,
    },
    attribution: {
      outcome: decision.outcome,
      reason: decision.reason,
      referralId: decision.referralId,
      programId: decision.programId,
      referrer: decision.referrerParticipantId
        ? participant(decision.referrerParticipantId)
        : null,
    },
  });
}

/**
 * The envelope of a stored event: what the feed lists and a
 * webhook sends. A delivery gives the `apiVersion` of its endpoint; a version
 * changes only by addition, so the stored data serves every version.
 */
export function eventEnvelope(
  event: Pick<StoredEvent, "id" | "type" | "createdAt" | "projectId" | "data">,
  environment: WebhookEvent["environment"],
  apiVersion: StoredEvent["apiVersion"],
): WebhookEvent {
  return {
    id: event.id,
    type: event.type,
    apiVersion,
    occurredAt: event.createdAt.toISOString(),
    projectId: event.projectId,
    environment,
    data: event.data,
  } as WebhookEvent;
}

const eventPosition = z.tuple([
  z.string().regex(/^\d+$/),
  z.string().regex(/^\d+$/),
]);

/**
 * `GET /v1/webhook-events`: events after the cursor in
 * `(transaction_id, sequence)` order, only of transactions below the snapshot
 * horizon. Every such transaction has ended, so no event can appear later
 * behind the cursor. `next` is the cursor to read after this page.
 */
export function listWebhookEvents(principal: Principal, input: unknown) {
  return operation(
    listWebhookEventsSchema,
    principal,
    input,
    async (tx, body) => {
      const event = schema.webhookEvent;
      const position = body.after
        ? decodeCursor(body.after, eventPosition)
        : null;
      const [project] = await tx
        .select({ environment: schema.project.environment })
        .from(schema.project)
        .where(eq(schema.project.id, body.projectId));
      if (!project) fail("not_found", "Project not found.");
      const rows = await tx
        .select()
        .from(event)
        .where(
          and(
            eq(event.projectId, body.projectId),
            sql`${event.transactionId} < pg_snapshot_xmin(pg_current_snapshot())`,
            position
              ? sql`(${event.transactionId}, ${event.sequence}) > (${position[0]}::xid8, ${position[1]}::bigint)`
              : undefined,
          ),
        )
        .orderBy(asc(event.transactionId), asc(event.sequence))
        .limit(body.limit);
      const last = rows.at(-1);
      return {
        events: rows.map((row) =>
          eventEnvelope(row, project.environment, row.apiVersion),
        ),
        next: last
          ? encodeCursor([last.transactionId, last.sequence.toString()])
          : (body.after ?? null),
      };
    },
  );
}

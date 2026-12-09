import { schema } from "@refref/coredb";
import { commencementSourceFactId } from "@refref/types";
import {
  subscriptionFactIntakeSchema,
  type SubscriptionFactIntake,
} from "@refref/api-contracts/v1";
import { and, eq, sql } from "drizzle-orm";
import { qualifyingEventTypes } from "./attribution.js";
import { factParties } from "./participants.js";
import { recordReceipt } from "./fact-evidence.js";
import {
  apiSource,
  fail,
  fingerprint,
  operation,
  sameFacts,
  type Principal,
  type SourceNamespace,
  type Transaction,
} from "./service.js";

/**
 * The Subscription of the participant of a fact in the fact's namespace;
 * the caller holds its party lock.
 */
export async function subscriptionForIntake(
  tx: Transaction,
  projectId: string,
  sourceNamespaceId: string,
  participantId: string,
  externalSubscriptionId: string,
) {
  const table = schema.subscription;
  await tx
    .insert(table)
    .values({
      projectId,
      sourceNamespaceId,
      participantId,
      externalSubscriptionId,
    })
    .onConflictDoNothing({
      target: [
        table.projectId,
        table.sourceNamespaceId,
        table.externalSubscriptionId,
      ],
    });
  const [row] = await tx
    .select()
    .from(table)
    .where(
      and(
        eq(table.projectId, projectId),
        eq(table.sourceNamespaceId, sourceNamespaceId),
        eq(table.externalSubscriptionId, externalSubscriptionId),
      ),
    )
    .for("update");
  if (!row || row.participantId !== participantId)
    fail("conflict", "Subscription already belongs to another participant.");
  return row;
}

export async function verifyPurchaseResource(
  tx: Transaction,
  projectId: string,
  namespaceId: string,
  providerId: string,
  subscriptionId: string,
) {
  // The alias may not exist yet. Serialize its first purchase and mapping
  // across participants so both cannot independently accept conflicting owners.
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["subscription-resource", projectId, namespaceId, providerId])}, 0))`,
  );
  const [resource] = await tx
    .select()
    .from(schema.subscriptionResource)
    .where(
      and(
        eq(schema.subscriptionResource.projectId, projectId),
        eq(schema.subscriptionResource.sourceNamespaceId, namespaceId),
        eq(
          schema.subscriptionResource.externalProviderSubscriptionId,
          providerId,
        ),
      ),
    );
  if (resource) {
    if (resource.subscriptionId !== subscriptionId)
      fail(
        "conflict",
        "Provider resource identifies a different Subscription.",
      );
    return;
  }
  // Purchases can precede mapping evidence. A new mapping must agree with all
  // accepted claims for this provider resource, including other participants.
  const conflicting = await tx
    .select({ id: schema.purchase.id })
    .from(schema.purchase)
    .innerJoin(schema.event, eq(schema.purchase.eventId, schema.event.id))
    .where(
      and(
        eq(schema.purchase.projectId, projectId),
        eq(schema.purchase.sourceNamespaceId, namespaceId),
        sql`${schema.event.normalizedFacts}->'purchase'->>'externalProviderSubscriptionId' = ${providerId}`,
        sql`${schema.purchase.subscriptionId} IS DISTINCT FROM ${subscriptionId}`,
      ),
    )
    .limit(1);
  if (conflicting.length)
    fail("conflict", "Provider resource conflicts with an accepted purchase.");
}

/**
 * Commencement reports of one Subscription from several provider resources
 * converge. A Subscription is unique in its namespace, so a
 * report from another namespace is another Subscription.
 */
function commencementFacts(
  facts: Extract<SubscriptionFactIntake, { kind: "subscription.started" }>,
) {
  const { externalProviderSubscriptionId, ...identity } = facts;
  return identity;
}

async function recordResource(
  tx: Transaction,
  input: SubscriptionFactIntake,
  sourceNamespaceId: string,
  participantId: string,
  subscriptionId: string,
  mappingFactId: string,
) {
  if (!input.externalProviderSubscriptionId) return;
  await verifyPurchaseResource(
    tx,
    input.projectId,
    sourceNamespaceId,
    input.externalProviderSubscriptionId,
    subscriptionId,
  );
  if (input.kind === "subscription.resource_mapped") {
    const [previous] = await tx
      .select()
      .from(schema.subscriptionResource)
      .where(
        and(
          eq(schema.subscriptionResource.projectId, input.projectId),
          eq(schema.subscriptionResource.sourceNamespaceId, sourceNamespaceId),
          eq(
            schema.subscriptionResource.externalProviderSubscriptionId,
            input.predecessorExternalProviderSubscriptionId,
          ),
        ),
      );
    if (!previous || previous.subscriptionId !== subscriptionId)
      fail(
        "conflict",
        "Continuity requires an existing mapping to the same Subscription.",
      );
  }
  await tx
    .insert(schema.subscriptionResource)
    .values({
      projectId: input.projectId,
      participantId,
      subscriptionId,
      sourceNamespaceId,
      externalProviderSubscriptionId: input.externalProviderSubscriptionId,
      mappingFactId,
    })
    .onConflictDoNothing({
      target: [
        schema.subscriptionResource.projectId,
        schema.subscriptionResource.sourceNamespaceId,
        schema.subscriptionResource.externalProviderSubscriptionId,
      ],
    });
}

async function acceptSubscriptionFact(
  tx: Transaction,
  principal: Principal,
  body: SubscriptionFactIntake,
  source: SourceNamespace,
) {
  // Create the participant of the fact and the actor, then lock the party.
  const { party, actor } = await factParties(
    tx,
    principal,
    body.projectId,
    "intakeSubscriptionFact",
    body.participant,
    body.actor,
  );
  const subscription = await subscriptionForIntake(
    tx,
    body.projectId,
    source.id,
    party.id,
    body.externalSubscriptionId,
  );
  // The server derives the commencement key.
  const sourceFactId =
    body.kind === "subscription.started"
      ? commencementSourceFactId(body.externalSubscriptionId)
      : body.sourceFactId;
  const { sourceDeliveryId, ...raw } = body;
  // The participant and the actor are part of the facts.
  const facts = {
    ...raw,
    occurredAt: new Date(body.occurredAt).toISOString(),
  };
  // Continuity evidence is audit data: a retry keeps the first value.
  const identity = { ...facts, continuityEvidence: undefined };
  const payloadHash = fingerprint(identity);
  const factsHash =
    identity.kind === "subscription.started"
      ? fingerprint(commencementFacts(identity))
      : payloadHash;
  const [alias] = await tx
    .select()
    .from(schema.subscriptionFactKey)
    .where(
      and(
        eq(schema.subscriptionFactKey.projectId, body.projectId),
        eq(schema.subscriptionFactKey.sourceNamespaceId, source.id),
        eq(schema.subscriptionFactKey.sourceFactId, sourceFactId),
      ),
    );
  let fact = alias
    ? (
        await tx
          .select()
          .from(schema.subscriptionFact)
          .where(eq(schema.subscriptionFact.id, alias.subscriptionFactId))
      )[0]
    : undefined;
  if (alias) sameFacts(alias.factsHash, payloadHash);
  if (!fact && body.kind === "subscription.started")
    fact = (
      await tx
        .select()
        .from(schema.subscriptionFact)
        .where(
          and(
            eq(schema.subscriptionFact.projectId, body.projectId),
            eq(schema.subscriptionFact.subscriptionId, subscription.id),
            eq(schema.subscriptionFact.kind, "subscription.started"),
          ),
        )
    )[0];
  if (fact) {
    sameFacts(fact.factsHash, factsHash);
  } else {
    // A commencement qualifies with `purchase`, with the list of its arrival.
    //
    const qualifying =
      body.kind === "subscription.started" &&
      (await qualifyingEventTypes(tx, body.projectId)).includes("purchase");
    [fact] = await tx
      .insert(schema.subscriptionFact)
      .values({
        projectId: body.projectId,
        participantId: party.id,
        subscriptionId: subscription.id,
        sourceNamespaceId: source.id,
        sourceFactId,
        kind: body.kind,
        commencementPhase:
          body.kind === "subscription.started" ? body.commencementPhase : null,
        actorParticipantId: actor?.id,
        occurredAt: new Date(body.occurredAt),
        // After the party lock, as for an Event.
        receivedAt: sql`statement_timestamp()`,
        normalizedFacts: facts,
        factsHash,
        qualifying,
        processingReason: "awaiting_attribution",
      })
      .returning();
  }
  if (!fact) throw new Error("Accepted SubscriptionFact not found");
  if (!alias)
    await tx.insert(schema.subscriptionFactKey).values({
      projectId: body.projectId,
      participantId: party.id,
      sourceNamespaceId: source.id,
      sourceFactId,
      subscriptionFactId: fact.id,
      factsHash: payloadHash,
    });
  await recordResource(tx, body, source.id, party.id, subscription.id, fact.id);
  await recordReceipt(
    tx,
    {
      projectId: body.projectId,
      participantId: party.id,
      subscriptionFactId: fact.id,
    },
    source.id,
    sourceDeliveryId,
    payloadHash,
  );
  return {
    subscriptionFactId: fact.id,
    subscriptionId: subscription.id,
    participantId: party.id,
    processingState: fact.processingState,
  };
}

export const intakeSubscriptionFact = (principal: Principal, input: unknown) =>
  operation(subscriptionFactIntakeSchema, principal, input, async (tx, body) =>
    acceptSubscriptionFact(
      tx,
      principal,
      body,
      await apiSource(tx, body.projectId),
    ),
  );

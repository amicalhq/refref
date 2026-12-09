import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import {
  tenantWorldStart,
  type TenantProject,
  type TenantWorld,
} from "../../coredb/test/tenant-world.js";
import { intakePurchaseAdjustment } from "../src/adjustments.js";
import { createTouch } from "../src/capture.js";
import { createCustomUnit } from "../src/custom-units.js";
import { processRewardBatch } from "../src/earning.js";
import { intakeEvent } from "../src/events.js";
import { identifyHandle } from "../src/identify.js";
import { submitPaidHistory } from "../src/evidence.js";
import { processAttributionBatch } from "../src/processing.js";
import type { BatchCounts } from "../src/queue.js";
import type { Principal, ReferralError } from "../src/service.js";
import { intakeSubscriptionFact } from "../src/subscriptions.js";
import {
  createWebhookEndpoint,
  processWebhookBatch,
  subscribeWebhookEndpoint,
} from "../src/webhooks.js";

/**
 * A click on the world's referral code at the start of history, on a new
 * handle that the call identifies to `participant` at `identifiedAt`.
 * A touch makes one referral, so each referee needs its own.
 */
export async function identifiedClick(
  db: DBType,
  principal: Principal,
  p: TenantProject,
  participant: { kind: "individual" | "group"; externalId: string },
  identifiedAt: string,
) {
  const key = `${p.key}-${participant.kind}-${participant.externalId}`;
  const handleId = `${key}-handle`;
  const touchId = `${key}-touch`;
  await db
    .insert(schema.handle)
    .values({ id: handleId, projectId: p.projectId, kind: "browser" });
  await db.insert(schema.touch).values({
    id: touchId,
    projectId: p.projectId,
    kind: "click",
    refCodeId: p.refCodeId,
    enrollmentId: p.enrollmentId,
    participantId: p.referrerParticipantId,
    programId: p.programId,
    occurredAt: tenantWorldStart,
    receivedAt: tenantWorldStart,
    sourceKey: touchId,
    handoffDigest: touchId,
    handleId,
    attachedAt: tenantWorldStart,
  });
  await accepted(
    db,
    identifyHandle(principal, {
      projectId: p.projectId,
      handle: handleId,
      participant,
      observedAt: identifiedAt,
    }),
  );
  return { handleId, touchId };
}

export function accepted<A>(
  db: DBType,
  operation: Effect.Effect<A, ReferralError, Database>,
) {
  return Effect.runPromise(operation.pipe(Effect.provideService(Database, db)));
}
/** A batch cutoff one day from now, after every fresh retry deadline. */
export const later = () => new Date(Date.now() + 86_400_000);
/** Intake input for an invoice refund that removes 100 minor units of USD. */
export const refundInput = (
  scope: { projectId: string },
  refund: {
    externalOperationId: string;
    externalResourceId: string;
    occurredAt: string;
    reason: string;
  },
) => ({
  projectId: scope.projectId,
  externalOperationId: refund.externalOperationId,
  resourceType: "invoice",
  externalResourceId: refund.externalResourceId,
  kind: "refund",
  occurredAt: refund.occurredAt,
  currency: "USD",
  eligibleBaseDeltaMinor: "-100",
  reason: refund.reason,
  evidence: {},
});
/** A batch records a failed item and continues, so it does not reject. This
 * rejects instead, with the cause of each failed item. */
export async function processed(
  db: DBType,
  operation: Effect.Effect<BatchCounts, ReferralError, Database>,
) {
  const { failures } = await accepted(db, operation);
  if (failures.length > 0)
    throw new Error(
      `Batch items failed:\n${failures.map((failure) => `${failure.id}: ${failure.cause}`).join("\n")}`,
    );
}

async function projectFacts(db: DBType, p: TenantProject) {
  const principal: Principal = {
    workspaceId: p.workspaceId,
    kind: "api_key",
    id: "tenant-facts",
    environment: "live",
  };
  const scope = { projectId: p.projectId };
  // The world's referee participant.
  const participant = {
    kind: "individual" as const,
    externalId: p.refereeExternalId,
  };
  // An endpoint before the signup, so its earned Reward has a delivery.
  const endpoint = await accepted(
    db,
    createWebhookEndpoint(
      principal,
      { projectId: p.projectId, url: `https://${p.key}.example.com/refref` },
      { allowPrivateTargets: false },
    ),
  );
  // An automation app's subscription.
  const subscription = await accepted(
    db,
    subscribeWebhookEndpoint(
      principal,
      {
        projectId: p.projectId,
        url: `https://${p.key}.example.com/automation`,
        eventTypes: ["referral.created"],
      },
      { allowPrivateTargets: false },
    ),
  );
  const unit = await accepted(
    db,
    createCustomUnit(principal, {
      projectId: p.projectId,
      key: "storage_mb",
      name: "MB of storage",
    }),
  );
  const sourceEventId = `signup:${p.refereeExternalId}`;
  // The signup binds the click on the world's handle, which the world
  // identified to the referee, then earns the signup rule.
  const signup = await accepted(
    db,
    intakeEvent(principal, {
      type: "signup",
      ...scope,
      sourceEventId,
      participant,
      occurredAt: "2024-01-02T12:00:00.000Z",
    }),
  );
  await processed(
    db,
    processAttributionBatch(principal, {
      projectId: p.projectId,
      now: later(),
    }),
  );
  await processed(
    db,
    processRewardBatch(principal, { projectId: p.projectId, now: later() }),
  );
  const [referral] = await db
    .select({ id: schema.referral.id })
    .from(schema.referral)
    .where(eq(schema.referral.projectId, p.projectId));
  const [reward] = await db
    .select({ id: schema.earnedReward.id })
    .from(schema.earnedReward)
    .where(eq(schema.earnedReward.projectId, p.projectId));
  // One refused attempt of each due delivery, so the attempt log has rows
  // and no Reward is fulfilled.
  await processWebhookBatch(db, {
    allowPrivateTargets: false,
    resolve: () => Promise.resolve(["93.184.216.34"]),
    send: () => Promise.resolve(500),
  });
  const [delivery] = await db
    .select({ id: schema.webhookDelivery.id })
    .from(schema.webhookDelivery)
    .innerJoin(
      schema.webhookDeliveryAttempt,
      eq(schema.webhookDeliveryAttempt.deliveryId, schema.webhookDelivery.id),
    )
    .where(eq(schema.webhookDelivery.projectId, p.projectId));
  if (!referral || !reward || !delivery)
    throw new Error(
      `${p.key} facts did not reach a Referral, a Reward, and its delivery.`,
    );
  const externalSubscriptionId = `${p.key}-subscription`;
  const commencement = await accepted(
    db,
    intakeSubscriptionFact(principal, {
      ...scope,
      kind: "subscription.started",
      commencementPhase: "active",
      externalSubscriptionId,
      participant,
      occurredAt: "2024-01-03T12:00:00.000Z",
    }),
  );
  const refundResourceId = `${p.key}-invoice`;
  const refundOperationId = `${p.key}-refund`;
  const refund = await accepted(
    db,
    intakePurchaseAdjustment(
      principal,
      refundInput(scope, {
        externalOperationId: refundOperationId,
        externalResourceId: refundResourceId,
        occurredAt: "2024-01-04T12:00:00.000Z",
        reason: "Refund before the Purchase arrives",
      }),
    ),
  );
  const history = await accepted(
    db,
    submitPaidHistory(principal, {
      ...scope,
      sourceEvidenceId: `${p.key}-history`,
      participant,
      coverage: {
        from: tenantWorldStart.toISOString(),
        through: "2024-01-05T00:00:00.000Z",
        complete: true,
        purchaseKeys: [],
      },
      sourceSnapshot: { source: "tenant-facts" },
    }),
  );
  const arrival = await accepted(
    db,
    createTouch(principal, {
      projectId: p.projectId,
      refCode: p.refCode,
      sourceKey: `${p.key}-arrival`,
    }),
  );
  return {
    ...p,
    signupEventId: signup.eventId,
    referralId: referral.id,
    earnedRewardId: reward.id,
    webhookEndpointId: endpoint.id,
    subscribedEndpointId: subscription.endpoint.id,
    webhookDeliveryId: delivery.id,
    customUnitKey: unit.key,
    externalSubscriptionId,
    subscriptionFactId: commencement.subscriptionFactId,
    refundResourceId,
    refundOperationId,
    refundAdjustmentId: refund.purchaseAdjustmentId,
    paidHistoryEvidenceId: history.evidenceId,
    handoffToken: arrival.handoffToken,
  };
}

export type TenantProjectFacts = Awaited<ReturnType<typeof projectFacts>>;

/**
 * Adds accepted facts to each Project of a tenant world through the shared
 * services: a webhook endpoint and a custom unit, an attributed signup of the
 * referee with its Referral, earned Reward, and webhook delivery,
 * a Subscription commencement, a refund debit, paid-history evidence, and a
 * signed handoff for a new touch that no handle holds yet.
 */
export async function seedTenantFacts(db: DBType, world: TenantWorld) {
  return {
    p1: await projectFacts(db, world.p1),
    p2: await projectFacts(db, world.p2),
    p3: await projectFacts(db, world.p3),
  };
}

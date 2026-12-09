import { schema } from "@refref/coredb";
import {
  fulfillmentMethodsByKind,
  type BenefitKind,
  type FulfillmentMethod,
  type FulfillmentReason,
  type FulfillmentStatus,
} from "@refref/types";
import { and, eq, sql } from "drizzle-orm";
import { recordRewardEvent } from "./delivery.js";
import { serverNow } from "./programs.js";
import { fail, type Transaction } from "./service.js";

type DeliverySettings = Pick<
  typeof schema.programDeliverySettings.$inferSelect,
  "cashMethod" | "creditMethod" | "discountMethod" | "customMethod"
>;
type FulfillmentRecord = typeof schema.rewardFulfillment.$inferSelect;

const settingOf = {
  cash: "cashMethod",
  credit: "creditMethod",
  discount: "discountMethod",
  custom: "customMethod",
} as const satisfies Record<BenefitKind, keyof DeliverySettings>;

/**
 * The method that delivers a Reward of `kind`: the setting of
 * the Program for the kind, or the default of the kind when the Program has no
 * delivery settings.
 */
export function deliveryMethodFor(
  kind: BenefitKind,
  settings: DeliverySettings | undefined,
): FulfillmentMethod {
  return settings
    ? settings[settingOf[kind]]
    : fulfillmentMethodsByKind[kind][0];
}

/**
 * Why a pending record waits: the operator records the grant of an `operator`
 * and of a `manual` Reward.
 */
const waitingReason: FulfillmentReason = "awaiting_operator";

/** The statuses that each status can change to. */
const transitions: Record<FulfillmentStatus, readonly FulfillmentStatus[]> = {
  pending: ["fulfilled", "cancelled"],
  fulfilled: ["revocation_pending"],
  cancelled: [],
  revocation_pending: ["revoked"],
  revoked: [],
};
/** The statuses that keep a reason (reward_fulfillment_reason_check). */
const reasoned: readonly FulfillmentStatus[] = [
  "pending",
  "revocation_pending",
];

/**
 * Creates the one fulfillment record of a Reward, in the transaction that
 * earns it. The method comes from the benefit kind and the delivery settings
 * of the Program. The record starts `pending` and waits for the operator.
 */
export async function createFulfillment(
  tx: Transaction,
  reward: {
    projectId: string;
    id: string;
    programId: string;
    benefitKind: BenefitKind;
  },
) {
  const [settings] = await tx
    .select()
    .from(schema.programDeliverySettings)
    .where(
      and(
        eq(schema.programDeliverySettings.projectId, reward.projectId),
        eq(schema.programDeliverySettings.programId, reward.programId),
      ),
    );
  const method = deliveryMethodFor(reward.benefitKind, settings);
  const [record] = await tx
    .insert(schema.rewardFulfillment)
    .values({
      projectId: reward.projectId,
      rewardId: reward.id,
      benefitKind: reward.benefitKind,
      method,
      status: "pending",
      reason: waitingReason,
    })
    .returning({ id: schema.rewardFulfillment.id });
  if (!record) throw new Error("Fulfillment insert returned no row.");
  await tx.insert(schema.rewardFulfillmentChange).values({
    projectId: reward.projectId,
    fulfillmentId: record.id,
    rewardId: reward.id,
    method,
    fromStatus: null,
    toStatus: "pending",
    reason: waitingReason,
    actor: "system:worker",
    occurredAt: sql`now()`,
  });
}

/** The fulfillment record of a Reward, locked `FOR UPDATE`. */
export async function lockFulfillment(
  tx: Transaction,
  projectId: string,
  rewardId: string,
) {
  const [record] = await tx
    .select()
    .from(schema.rewardFulfillment)
    .where(
      and(
        eq(schema.rewardFulfillment.projectId, projectId),
        eq(schema.rewardFulfillment.rewardId, rewardId),
      ),
    )
    .for("update");
  if (!record) throw new Error("A Reward lost its fulfillment record.");
  return record;
}

type FulfillmentChange = {
  projectId: string;
  rewardId: string;
  to: FulfillmentStatus;
  actor: schema.PrincipalRef;
  /** Why the record waits; only a waiting status keeps it. */
  reason?: FulfillmentReason;
  /** The reference of this change; a revocation keeps it as its reference. */
  reference?: string;
  /** The operator's reference of a grant. */
  externalReference?: string;
  /** When the change happened; the server time by default. */
  occurredAt?: Date;
};

/**
 * Changes the status of a fulfillment record. It is the only place that
 * does: it refuses a change that the status does not allow, sets the grant on
 * `fulfilled` and the removal on `revoked`, appends a
 * `rewardFulfillmentChange`, and records `reward.fulfilled` or
 * `reward.revoked`. `locked` is the record when the caller holds its lock.
 *
 * A non-cash grant that is recorded after a void of its Reward, or after a
 * full refund of its Purchase, becomes `fulfilled` and then
 * `revocation_pending`, so the grant is taken back. A refund keeps the reason
 * `purchase_refunded`.
 */
export async function transitionFulfillment(
  tx: Transaction,
  change: FulfillmentChange,
  locked?: FulfillmentRecord,
) {
  const record =
    locked ?? (await lockFulfillment(tx, change.projectId, change.rewardId));
  const granted = await applyTransition(tx, change, record);
  if (granted.status !== "fulfilled" || granted.benefitKind === "cash")
    return granted;
  const takeBack = await takeBackCause(tx, record);
  if (!takeBack) return granted;
  return applyTransition(
    tx,
    {
      projectId: change.projectId,
      rewardId: change.rewardId,
      to: "revocation_pending",
      actor: change.actor,
      ...(takeBack === "refund" && { reason: "purchase_refunded" as const }),
    },
    granted,
  );
}

/**
 * Why a new non-cash grant is taken back: its Reward is voided, or its
 * Purchase is fully refunded; null when neither.
 */
async function takeBackCause(
  tx: Transaction,
  record: FulfillmentRecord,
): Promise<"void" | "refund" | null> {
  if (await isVoided(tx, record.projectId, record.rewardId)) return "void";
  return (await isFullyRefunded(tx, record)) ? "refund" : null;
}

async function isVoided(tx: Transaction, projectId: string, rewardId: string) {
  const [voided] = await tx
    .select({ id: schema.rewardVoid.id })
    .from(schema.rewardVoid)
    .where(
      and(
        eq(schema.rewardVoid.projectId, projectId),
        eq(schema.rewardVoid.rewardId, rewardId),
      ),
    );
  return voided !== undefined;
}

async function applyTransition(
  tx: Transaction,
  change: FulfillmentChange,
  record: FulfillmentRecord,
) {
  if (!transitions[record.status].includes(change.to))
    fail(
      "invalid",
      `A ${record.status} fulfillment cannot change to ${change.to}.`,
    );
  if (change.to === "revocation_pending" && record.benefitKind === "cash")
    fail("invalid", "A cash Reward is never revoked.");
  const occurredAt = change.occurredAt ?? (await serverNow(tx));
  const reason = reasoned.includes(change.to)
    ? (change.reason ?? (change.to === "pending" ? waitingReason : null))
    : null;
  const granted = change.to === "fulfilled";
  const [updated] = await tx
    .update(schema.rewardFulfillment)
    .set({
      status: change.to,
      reason,
      updatedAt: sql`now()`,
      // A grant and its reference are immutable once recorded.
      ...(record.fulfilledAt === null && {
        externalReference: change.externalReference ?? record.externalReference,
      }),
      ...(granted && { fulfilledAt: occurredAt, fulfilledBy: change.actor }),
      ...(change.to === "revoked" && {
        revocationReference: change.reference ?? null,
        revokedAt: occurredAt,
        revokedBy: change.actor,
      }),
    })
    .where(eq(schema.rewardFulfillment.id, record.id))
    .returning();
  if (!updated) throw new Error("Fulfillment update returned no row.");
  await appendChange(tx, record, {
    to: change.to,
    reason:
      change.to === "cancelled" && change.reason === "purchase_refunded"
        ? change.reason
        : reason,
    reference: change.reference ?? change.externalReference ?? null,
    actor: change.actor,
    occurredAt,
  });
  if (granted || change.to === "revoked")
    await recordRewardEvent(
      tx,
      record.projectId,
      record.rewardId,
      granted ? "reward.fulfilled" : "reward.revoked",
    );
  return updated;
}

/** Appends the history row of a change of `record`, from its status now. */
async function appendChange(
  tx: Transaction,
  record: FulfillmentRecord,
  change: {
    to: FulfillmentStatus;
    reason: FulfillmentReason | null;
    reference: string | null;
    actor: schema.PrincipalRef;
    occurredAt: Date;
  },
) {
  await tx.insert(schema.rewardFulfillmentChange).values({
    projectId: record.projectId,
    fulfillmentId: record.id,
    rewardId: record.rewardId,
    method: record.method,
    fromStatus: record.status,
    toStatus: change.to,
    reason: change.reason,
    reference: change.reference,
    actor: change.actor,
    occurredAt: change.occurredAt,
  });
}

/**
 * What a void does to the delivery of its Reward: a delivery that has not
 * happened is cancelled; a non-cash grant waits for its revocation. A cash
 * Reward that the operator already paid stays `fulfilled`.
 */
export async function voidFulfillment(
  tx: Transaction,
  projectId: string,
  rewardId: string,
  actor: schema.PrincipalRef,
) {
  const record = await lockFulfillment(tx, projectId, rewardId);
  const to: FulfillmentStatus | null =
    record.status === "fulfilled"
      ? record.benefitKind === "cash"
        ? null
        : "revocation_pending"
      : transitions[record.status].includes("cancelled")
        ? "cancelled"
        : null;
  if (!to) return;
  await transitionFulfillment(tx, { projectId, rewardId, to, actor }, record);
}

/**
 * Whether the completed debits of a Purchase (`refund`, `dispute_loss`,
 * `cancellation`, less their restorations) leave none of its commissionable
 * amount: a full refund.
 */
const purchaseFullyRefundedSql = sql`${schema.purchase.commissionableAmountMinor} > 0 AND (${schema.purchase.commissionableAmountMinor} + coalesce((SELECT sum(${schema.purchaseAdjustment.eligibleBaseDeltaMinor}) FROM ${schema.purchaseAdjustment}
  WHERE ${schema.purchaseAdjustment.projectId} = ${schema.purchase.projectId} AND ${schema.purchaseAdjustment.purchaseId} = ${schema.purchase.id}
    AND ${schema.purchaseAdjustment.processingState} = 'complete'), 0)) <= 0`;

/** The fully refunded Purchase of the Reward of `record`: no row when none. */
const refundedPurchase = (tx: Transaction, record: FulfillmentRecord) =>
  tx
    .select({ id: schema.purchase.id })
    .from(schema.earnedReward)
    .innerJoin(
      schema.purchase,
      and(
        eq(schema.purchase.projectId, schema.earnedReward.projectId),
        eq(schema.purchase.id, schema.earnedReward.purchaseId),
      ),
    )
    .where(
      and(
        eq(schema.earnedReward.projectId, record.projectId),
        eq(schema.earnedReward.id, record.rewardId),
        purchaseFullyRefundedSql,
      ),
    );

/** Whether the Reward of `record` came from a Purchase that is fully refunded. */
async function isFullyRefunded(tx: Transaction, record: FulfillmentRecord) {
  const [refunded] = await refundedPurchase(tx, record);
  return refunded !== undefined;
}

/**
 * Takes back a delivered non-cash Reward whose Purchase is fully refunded, as
 * a void does (`voidFulfillment`), but the Reward is not voided: its
 * allowance and cap slot stay used. The record waits in `revocation_pending`
 * with reason `purchase_refunded`. A partial refund, a cash Reward, and a
 * record that is not `fulfilled` change nothing; a grant that is recorded
 * later is taken back then (`transitionFulfillment`). The revocation is
 * final: a later restoration does not grant again. The caller holds the
 * Reward lock before the fulfillment lock and skips a voided Reward.
 */
export async function revokeRefundedFulfillment(
  tx: Transaction,
  record: FulfillmentRecord,
) {
  if (
    record.status !== "fulfilled" ||
    record.benefitKind === "cash" ||
    !(await isFullyRefunded(tx, record))
  )
    return;
  await transitionFulfillment(
    tx,
    {
      projectId: record.projectId,
      rewardId: record.rewardId,
      to: "revocation_pending",
      actor: "system:worker",
      reason: "purchase_refunded",
    },
    record,
  );
}

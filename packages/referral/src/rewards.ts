import { schema } from "@refref/coredb";
import { voidRewardSchema } from "@refref/api-contracts/apps/v1";
import { and, eq, or } from "drizzle-orm";
import type { z } from "zod";
import { releaseCapSlot } from "./caps.js";
import { recordRewardEvent } from "./delivery.js";
import { voidFulfillment } from "./fulfillment.js";
import {
  fail,
  operation,
  principalRef,
  type Principal,
  type Transaction,
} from "./service.js";

type RewardVoid = typeof schema.rewardVoid.$inferSelect;

function voidResult(row: RewardVoid) {
  return {
    voidId: row.id,
    rewardId: row.rewardId,
    reasonCode: row.reasonCode,
    reason: row.reason,
    actor: row.actor,
    voidedAt: row.createdAt.toISOString(),
  };
}

/**
 * Voids one earned Reward. The void is final. The Reward stays
 * as it was earned, its allowance and once claim stay set, and a later
 * Purchase adjustment skips it. Its delivery is cancelled, or a non-cash grant
 * waits for its revocation. A replay with the same key and facts returns
 * the existing void.
 */
export function voidReward(principal: Principal, input: unknown) {
  return operation(voidRewardSchema, principal, input, (tx, body) =>
    voidRewardIn(tx, principalRef(principal), body),
  );
}

/**
 * The void of `voidReward` in the caller's transaction. A referral void
 * passes its `referralVoidId` for each Reward of the referral.
 */
export async function voidRewardIn(
  tx: Transaction,
  actor: schema.PrincipalRef,
  body: z.infer<typeof voidRewardSchema> & { referralVoidId?: string },
) {
  // The Reward lock serializes voids and Purchase adjustments of the Reward.
  const [reward] = await tx
    .select({
      id: schema.earnedReward.id,
      ruleId: schema.earnedReward.ruleId,
      beneficiaryParticipantId: schema.earnedReward.beneficiaryParticipantId,
    })
    .from(schema.earnedReward)
    .where(
      and(
        eq(schema.earnedReward.projectId, body.projectId),
        eq(schema.earnedReward.id, body.rewardId),
      ),
    )
    .for("update");
  if (!reward) fail("not_found", "Reward not found.");
  const existing = await tx
    .select()
    .from(schema.rewardVoid)
    .where(
      and(
        eq(schema.rewardVoid.projectId, body.projectId),
        or(
          eq(schema.rewardVoid.operationKey, body.operationKey),
          eq(schema.rewardVoid.rewardId, body.rewardId),
        ),
      ),
    );
  const replay = existing.find((row) => row.operationKey === body.operationKey);
  if (replay) {
    if (
      replay.rewardId !== body.rewardId ||
      replay.reasonCode !== body.reasonCode ||
      replay.reason !== body.reason
    )
      fail(
        "conflict",
        "The operation key already identifies a different void.",
      );
    return voidResult(replay);
  }
  if (existing.length > 0) fail("conflict", "The Reward is already voided.");
  // A void frees the slot of the Reward under the cap of its rule.
  await releaseCapSlot(tx, {
    projectId: body.projectId,
    ruleId: reward.ruleId,
    beneficiaryParticipantId: reward.beneficiaryParticipantId,
  });
  const [created] = await tx
    .insert(schema.rewardVoid)
    .values({
      projectId: body.projectId,
      rewardId: body.rewardId,
      reasonCode: body.reasonCode,
      reason: body.reason,
      actor,
      referralVoidId: body.referralVoidId,
      operationKey: body.operationKey,
    })
    .returning();
  if (!created) throw new Error("Reward void insert returned no row.");
  await voidFulfillment(tx, body.projectId, body.rewardId, actor);
  await recordRewardEvent(tx, body.projectId, body.rewardId, "reward.voided");
  return voidResult(created);
}

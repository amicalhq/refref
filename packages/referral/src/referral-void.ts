import { schema } from "@refref/coredb";
import { voidReferralSchema } from "@refref/api-contracts/v1";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { lockParty } from "./participants.js";
import { voidRewardIn } from "./rewards.js";
import {
  fail,
  operation,
  principalRef,
  type Principal,
  type Transaction,
} from "./service.js";
import { recordReferralVoided } from "./webhook-events.js";

type ReferralVoid = typeof schema.referralVoid.$inferSelect;

function voidResult(row: ReferralVoid, rewardIds: string[]) {
  return {
    voidId: row.id,
    referralId: row.referralId,
    reasonCode: row.reasonCode,
    reason: row.reason,
    actor: row.actor,
    voidedAt: row.createdAt.toISOString(),
    rewardIds,
  };
}

/** The Rewards that `referralVoid` voided, in ID order. */
const voidedRewardIds = async (tx: Transaction, row: ReferralVoid) =>
  (
    await tx
      .select({ id: schema.rewardVoid.rewardId })
      .from(schema.rewardVoid)
      .where(
        and(
          eq(schema.rewardVoid.projectId, row.projectId),
          eq(schema.rewardVoid.referralVoidId, row.id),
        ),
      )
      .orderBy(asc(schema.rewardVoid.rewardId))
  ).map((reward) => reward.id);

/**
 * Whether an operator voided `referralId`. The caller holds the party lock of
 * its referee, which `voidReferral` also takes, so the answer stays true
 * or false until the commit.
 */
export async function referralVoided(
  tx: Transaction,
  projectId: string,
  referralId: string,
) {
  const [row] = await tx
    .select({ id: schema.referralVoid.id })
    .from(schema.referralVoid)
    .where(
      and(
        eq(schema.referralVoid.projectId, projectId),
        eq(schema.referralVoid.referralId, referralId),
      ),
    );
  return row !== undefined;
}

/**
 * Voids one referral with a reason. The void is final, like a Reward void:
 * the referral stays, and no new referral forms for its
 * referee (`referral_referee_unique`). In the same transaction it voids each
 * Reward of the referral that has no void yet, through the Reward void
 * (`voidRewardIn`), so their deliveries are cancelled or revoked. Later
 * facts of the
 * referee get the decision `referral_voided`, and earning skips the referrer
 * and referee rules of a decision on a voided referral. A replay with the
 * same key and facts returns the existing void.
 *
 * Lock order: the party lock of the referee, which serializes the void
 * with the attribution pass and earning of the referee, then each Reward row
 * in ID order.
 */
export function voidReferral(principal: Principal, input: unknown) {
  return operation(voidReferralSchema, principal, input, async (tx, body) => {
    const [referral] = await tx
      .select()
      .from(schema.referral)
      .where(
        and(
          eq(schema.referral.projectId, body.projectId),
          eq(schema.referral.id, body.referralId),
        ),
      );
    if (!referral) fail("not_found", "Referral not found.");
    await lockParty(
      tx,
      body.projectId,
      referral.refereeParticipantId,
      "no key update",
    );
    const existing = await tx
      .select()
      .from(schema.referralVoid)
      .where(
        and(
          eq(schema.referralVoid.projectId, body.projectId),
          or(
            eq(schema.referralVoid.operationKey, body.operationKey),
            eq(schema.referralVoid.referralId, body.referralId),
          ),
        ),
      );
    const replay = existing.find(
      (row) => row.operationKey === body.operationKey,
    );
    if (replay) {
      if (
        replay.referralId !== body.referralId ||
        replay.reasonCode !== body.reasonCode ||
        replay.reason !== body.reason
      )
        fail(
          "conflict",
          "The operation key already identifies a different void.",
        );
      return voidResult(replay, await voidedRewardIds(tx, replay));
    }
    if (existing.length > 0)
      fail("conflict", "The referral is already voided.");
    const actor = principalRef(principal);
    const [created] = await tx
      .insert(schema.referralVoid)
      .values({
        projectId: body.projectId,
        referralId: body.referralId,
        reasonCode: body.reasonCode,
        reason: body.reason,
        actor,
        operationKey: body.operationKey,
      })
      .returning();
    if (!created) throw new Error("Referral void insert returned no row.");
    // The Rewards of the referral: those of the referrer and referee rules
    // on its decisions, locked in ID order before their voids are read,
    // so a concurrent Reward void commits first or waits. A Reward with its
    // own void keeps it.
    const rewards = await tx
      .select({ id: schema.earnedReward.id })
      .from(schema.earnedReward)
      .innerJoin(
        schema.rewardEvaluation,
        and(
          eq(schema.rewardEvaluation.projectId, schema.earnedReward.projectId),
          eq(schema.rewardEvaluation.id, schema.earnedReward.evaluationId),
        ),
      )
      .innerJoin(
        schema.conversionAttribution,
        and(
          eq(
            schema.conversionAttribution.projectId,
            schema.rewardEvaluation.projectId,
          ),
          eq(
            schema.conversionAttribution.id,
            schema.rewardEvaluation.conversionAttributionId,
          ),
        ),
      )
      .where(
        and(
          eq(schema.earnedReward.projectId, body.projectId),
          eq(schema.conversionAttribution.referralId, body.referralId),
        ),
      )
      .orderBy(asc(schema.earnedReward.id))
      .for("update", { of: schema.earnedReward });
    const voided = new Set(
      rewards.length === 0
        ? []
        : (
            await tx
              .select({ rewardId: schema.rewardVoid.rewardId })
              .from(schema.rewardVoid)
              .where(
                and(
                  eq(schema.rewardVoid.projectId, body.projectId),
                  inArray(
                    schema.rewardVoid.rewardId,
                    rewards.map((reward) => reward.id),
                  ),
                ),
              )
          ).map((row) => row.rewardId),
    );
    const rewardIds = rewards
      .map((reward) => reward.id)
      .filter((id) => !voided.has(id));
    for (const rewardId of rewardIds)
      await voidRewardIn(tx, actor, {
        projectId: body.projectId,
        rewardId,
        reasonCode: body.reasonCode,
        reason: body.reason,
        // Unique in the Project, and stable for the Reward of this void.
        operationKey: `referral-void:${created.id}:${rewardId}`,
        referralVoidId: created.id,
      });
    await recordReferralVoided(tx, referral, created, rewardIds);
    return voidResult(created, rewardIds);
  });
}

/** `referrals` with the void of each, or null, for the Console reads. */
export async function withReferralVoids<
  Row extends { projectId: string; id: string },
>(tx: Transaction, projectId: string, referrals: Row[]) {
  const rows =
    referrals.length === 0
      ? []
      : await tx
          .select()
          .from(schema.referralVoid)
          .where(
            and(
              eq(schema.referralVoid.projectId, projectId),
              inArray(
                schema.referralVoid.referralId,
                referrals.map((referral) => referral.id),
              ),
            ),
          );
  const byReferral = new Map(rows.map((row) => [row.referralId, row]));
  return referrals.map((referral) => {
    const row = byReferral.get(referral.id);
    return {
      ...referral,
      void: row
        ? {
            voidId: row.id,
            reasonCode: row.reasonCode,
            reason: row.reason,
            actor: row.actor,
            voidedAt: row.createdAt,
          }
        : null,
    };
  });
}

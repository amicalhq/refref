import { useState } from "react";
import type { Money } from "@refref/ui/lib/format";
import { rewardLimit } from "../../lib/analytics-data";
import {
  purchasesCoveredFrom,
  useReferralRows,
  type ReferralRow,
} from "../../lib/referral-rows";

const day = 24 * 60 * 60 * 1000;
/** `useReferralRows(projectId, 0)` loads one page of referrals. */
const referralLimit = 50;

/** What a Program did in the last `days` days, from the loaded records. */
export interface ProgramActivity {
  /** Referred signups per day, oldest first. */
  referralsDaily: number[];
  /** Earned (not voided) Rewards per day, oldest first. */
  rewardsDaily: number[];
  referrals: number;
  purchased: number;
  /** Referrals whose referrer earned a Reward. */
  rewarded: number;
  revenue: Money[];
  rewardValue: Money[];
  rewards: number;
  /** Distinct people who earned a Reward. */
  beneficiaries: number;
  /**
   * The counts of the previous period of the same length, each when the
   * loaded records reach back that far.
   */
  previous: { referrals?: number; rewards?: number };
  /**
   * Where a list was cut off inside the period: the oldest moment it covers,
   * so its counts are "since" then only, as on Analytics. A list is cut off
   * when it filled its page (50 referrals, 100 purchases, 250 Rewards of the
   * whole Project); `purchases` also covers revenue and the purchase stage.
   */
  since: { referrals?: Date; purchases?: Date; rewards?: Date };
  /** Earned Rewards per rule: count and value. */
  byRule: Map<string, { count: number; value: Money[] }>;
}

function daily(dates: Date[], start: number, days: number) {
  const slots = Array.from({ length: days }, () => 0);
  for (const date of dates) {
    const slot = Math.floor((date.getTime() - start) / day);
    if (slot >= 0 && slot < days) slots[slot] = (slots[slot] ?? 0) + 1;
  }
  return slots;
}

function groupBy<Item>(items: Item[], key: (item: Item) => string) {
  const groups = new Map<string, Item[]>();
  for (const item of items)
    groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
}

const empty = (days: number): ProgramActivity => ({
  referralsDaily: Array.from({ length: days }, () => 0),
  rewardsDaily: Array.from({ length: days }, () => 0),
  referrals: 0,
  purchased: 0,
  rewarded: 0,
  revenue: [],
  rewardValue: [],
  rewards: 0,
  beneficiaries: 0,
  previous: {},
  since: {},
  byRule: new Map(),
});

const oldest = (dates: Date[]) =>
  dates.reduce(
    (min, date) => Math.min(min, date.getTime()),
    Number.POSITIVE_INFINITY,
  );

/**
 * The recent activity of each Program of a Project. The Console contracts
 * have no per-Program time series, so this sums the newest loaded
 * referrals, purchases, and Rewards (the rows of the Referrals page). `days` undefined means all
 * loaded records.
 */
export function useProgramActivity(projectId: string, days?: number) {
  const data = useReferralRows(projectId, 0);
  // One clock per visit, so the period does not move between renders.
  const [now] = useState(() => Date.now());
  const span = days ?? 30;
  const start = days === undefined ? 0 : now - days * day;
  const trendStart = now - span * day;
  const inPeriod = (date: Date) => date.getTime() >= start;
  const previousStart = start - span * day;
  const inPrevious = (date: Date) =>
    date.getTime() >= previousStart && date.getTime() < start;

  const byProgram = new Map<string, ProgramActivity>();
  const entry = (programId: string) => {
    const found = byProgram.get(programId);
    if (found) return found;
    const created = empty(span);
    byProgram.set(programId, created);
    return created;
  };
  const rows: ReferralRow[] = data.rows ?? [];
  // Lists are newest first: a list that filled its page covers everything
  // newer than its oldest record, and nothing before. A purchase counts
  // only when its referee's referral is loaded too.
  const referralsFrom =
    rows.length >= referralLimit
      ? oldest(rows.map((row) => row.referral.bindingOccurredAt))
      : Number.NEGATIVE_INFINITY;
  const purchasesFrom = Math.max(
    referralsFrom,
    purchasesCoveredFrom(data.purchases),
  );
  const rewardsFrom =
    data.rewards.length >= rewardLimit
      ? oldest(data.rewards.map((reward) => reward.createdAt))
      : Number.NEGATIVE_INFINITY;
  const sinceOf = (from: number) => (from > start ? new Date(from) : undefined);
  const since = {
    referrals: sinceOf(referralsFrom),
    purchases: sinceOf(purchasesFrom),
    rewards: sinceOf(rewardsFrom),
  };
  const previousCovered = {
    referrals: days !== undefined && referralsFrom <= previousStart,
    rewards: days !== undefined && rewardsFrom <= previousStart,
  };
  const previous = new Map<string, { referrals: number; rewards: number }>();
  const previousOf = (programId: string) => {
    const found = previous.get(programId) ?? { referrals: 0, rewards: 0 };
    previous.set(programId, found);
    return found;
  };
  const grouped = groupBy(rows, (row) => row.referral.programId);
  for (const [programId, own] of grouped) {
    const activity = entry(programId);
    const recent = own.filter((row) =>
      inPeriod(row.referral.bindingOccurredAt),
    );
    activity.referralsDaily = daily(
      own.map((row) => row.referral.bindingOccurredAt),
      trendStart,
      span,
    );
    activity.referrals = recent.length;
    previousOf(programId).referrals = own.filter((row) =>
      inPrevious(row.referral.bindingOccurredAt),
    ).length;
    activity.purchased = recent.filter(
      (row) => row.stage === "Purchased",
    ).length;
    activity.rewarded = recent.filter((row) =>
      row.rewards.some(
        (reward) =>
          reward.void === null &&
          reward.beneficiaryParticipantId ===
            row.referral.referrerParticipantId,
      ),
    ).length;
    activity.revenue = recent.flatMap((row) =>
      row.purchases
        .filter((purchase) => inPeriod(purchase.paidAt))
        .map((purchase) => ({
          amount: purchase.paidAmountMinor,
          currency: purchase.currency,
          exponent: purchase.currencyExponent,
        })),
    );
  }
  const earned = data.rewards.filter((reward) => reward.void === null);
  for (const [programId, own] of groupBy(earned, (r) => r.programId)) {
    const activity = entry(programId);
    const recent = own.filter((reward) => inPeriod(reward.createdAt));
    activity.rewardsDaily = daily(
      own.map((reward) => reward.createdAt),
      trendStart,
      span,
    );
    activity.rewards = recent.length;
    previousOf(programId).rewards = own.filter((reward) =>
      inPrevious(reward.createdAt),
    ).length;
    activity.beneficiaries = new Set(
      recent.map((reward) => reward.beneficiaryParticipantId),
    ).size;
    for (const reward of recent) {
      const money =
        reward.netAmountMinor !== null && reward.currency
          ? [
              {
                amount: reward.netAmountMinor,
                currency: reward.currency,
                exponent: reward.currencyExponent ?? 2,
              },
            ]
          : [];
      activity.rewardValue.push(...money);
      const rule = activity.byRule.get(reward.ruleId) ?? {
        count: 0,
        value: [],
      };
      rule.count += 1;
      rule.value.push(...money);
      activity.byRule.set(reward.ruleId, rule);
    }
  }
  return {
    activity: (programId: string): ProgramActivity => {
      const counts = previous.get(programId) ?? { referrals: 0, rewards: 0 };
      return {
        ...(byProgram.get(programId) ?? empty(span)),
        previous: {
          ...(previousCovered.referrals && { referrals: counts.referrals }),
          ...(previousCovered.rewards && { rewards: counts.rewards }),
        },
        since,
      };
    },
    programs: data.programs,
    isLoading: data.isLoading,
    error: data.error,
  };
}

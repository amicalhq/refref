import { useState } from "react";
import type { ConsoleResponse } from "@refref/api-contracts/apps/v1";
import {
  formatTotals,
  mainCurrencyTotal,
  sumByCurrency,
  type Money,
} from "@refref/ui/lib/format";
import {
  purchaseLimit,
  purchasesCoveredFrom,
  useReferralRows,
  type ReferralRow,
} from "./referral-rows";

type Program = ConsoleResponse<"program.getAll">[number];
type Participant = NonNullable<ReferralRow["referrer"]>;

/** Core list pages hold 50 records; the page loads the five newest pages. */
const pageSize = 50;
export const referralLimit = 5 * pageSize;
export { purchaseLimit };
/** `useReferralRows` loads the five newest pages of rewards. */
export const rewardLimit = 5 * pageSize;
/** `useReferralRows` resolves names from the five newest participant pages. */
export const peopleLimit = 5 * pageSize;

export type Grain = "day" | "week";

/** A chart bucket: its start and its end (exclusive). */
export interface Bucket {
  start: Date;
  end: Date;
}

/**
 * The last `days` calendar days, today included, and the same span before
 * them. Days start at local midnight, so a bucket is one calendar day (or
 * seven, for a week) and the labels of two buckets never overlap.
 */
export interface CalendarPeriod {
  /** Local midnight of the first day. The period ends now. */
  start: number;
  previousStart: number;
  /**
   * Now moved back by `days` days, so the previous period is as long as
   * the current one, which ends partway through today.
   */
  previousEnd: number;
  buckets: Bucket[];
  /** The buckets of the previous period, at the same day offsets. */
  previousBuckets: Bucket[];
}

/** `time` moved by `days` calendar days, at the same local clock time. */
function addDays(time: number, days: number): number {
  const date = new Date(time);
  date.setDate(date.getDate() + days);
  return date.getTime();
}

/** The period of the last `days` days up to `now`, in `grain` buckets. */
export function calendarPeriod(
  now: number,
  days: number,
  grain: Grain,
): CalendarPeriod {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const start = addDays(today.getTime(), 1 - days);
  const previousStart = addDays(start, -days);
  const previousEnd = addDays(now, -days);
  const size = grain === "week" ? 7 : 1;
  // Weeks run from the first day; the last one ends with today.
  const bucketsFrom = (from: number, to: number) =>
    Array.from({ length: Math.ceil(days / size) }, (_, index) => ({
      start: new Date(addDays(from, index * size)),
      end: new Date(
        Math.min(addDays(from, Math.min((index + 1) * size, days)), to),
      ),
    }));
  return {
    start,
    previousStart,
    previousEnd,
    buckets: bucketsFrom(start, now),
    previousBuckets: bucketsFrom(previousStart, previousEnd),
  };
}

/** The index of the bucket that holds `date`, or -1. */
export const bucketIndex = (buckets: Bucket[], date: Date): number =>
  buckets.findIndex((bucket) => date >= bucket.start && date < bucket.end);

/** The breakdown tabs of the page. */
/** A metric of the selected period, as far as the loaded records cover it. */
export interface MetricData {
  /** The number of records in the period. */
  count: number;
  /** Money metrics: the amounts of the period, one item per record. */
  money?: Money[];
  /** The currency that `series` is in, for a money metric. */
  currency?: { code: string; exponent: number };
  /** False when the loaded records do not reach back to the period start. */
  complete: boolean;
  /** The oldest moment that the loaded records cover, when not complete. */
  since?: Date;
  /**
   * The change against the previous period of the same length. Undefined
   * unless both periods are loaded in full, the previous value is not
   * zero, and (for money) both periods have one and the same currency.
   */
  change?: number;
  /** One value per bucket, oldest first; null for a bucket not covered. */
  series: (number | null)[];
  /** The previous period on the same buckets, only when covered in full. */
  previousSeries?: number[];
  /** The total of the previous period, only when covered in full. */
  previousCount?: number;
  previousMoney?: Money[];
}

/** One row of a breakdown: sums over the period. */
export interface BreakdownTotals {
  signups: number;
  /** Referrals of the period whose referred customer paid. */
  paid: number;
  /**
   * Referrals whose stage is known: the base of signup to paid, without the
   * ones that may have paid before the loaded purchases.
   */
  known: number;
  purchases: number;
  revenue: Money[];
  rewards: Money[];
}

export interface ProgramBreakdown extends BreakdownTotals {
  id: string;
  name: string;
  kind: Program["kind"];
  /** Enrollments now, not for the period (no per-period count exists). */
  enrolled: number;
  /** Rewards of referrers and referred customers, for the return. */
  referralRewards: Money[];
}

export interface ReferrerBreakdown extends BreakdownTotals {
  id: string;
  participant: Participant | undefined;
}

/** Revenue ÷ rewards, per currency where both exist. */
interface ReturnOnRewards {
  ratios: { currency: string; ratio: number }[];
  complete: boolean;
  change?: number;
}

export interface AnalyticsData {
  isLoading: boolean;
  error: Error | null;
  programs: Program[];
  /** The Program of the filter, when it names a Program of the Project. */
  programId: string | undefined;
  /** True when the Project has at least one referral, in any period. */
  hasReferrals: boolean;
  /** True when a reward is loaded, for a Project of loyalty Programs only. */
  hasRewards: boolean;
  periodStart: Date;
  /** The start and end (exclusive) of each chart bucket. */
  buckets: Bucket[];
  signups: MetricData;
  purchases: MetricData;
  revenue: MetricData;
  rewards: MetricData;
  returnOnRewards: ReturnOnRewards;
  byProgram: ProgramBreakdown[];
  /** The top referrers by revenue, then by signups. */
  byReferrer: ReferrerBreakdown[];
  /** Which lists hit their load limit, so older records are not seen. */
  truncated: { referrals: boolean; purchases: boolean; rewards: boolean };
  /**
   * Referrers of the period that are not among the newest loaded people:
   * they show without a name.
   */
  unresolvedReferrers: number;
}

const oldest = (dates: Date[]) =>
  dates.reduce(
    (min, date) => Math.min(min, date.getTime()),
    Number.POSITIVE_INFINITY,
  );

const empty = (): BreakdownTotals => ({
  signups: 0,
  paid: 0,
  known: 0,
  purchases: 0,
  revenue: [],
  rewards: [],
});

/** The currency with the largest total, for a chart in one currency. */
function mainCurrency(money: Money[]) {
  const first = mainCurrencyTotal(money);
  return first && { code: first.currency, exponent: first.exponent };
}

const change = (current: number, previous: number | undefined) =>
  previous === undefined || previous === 0
    ? undefined
    : (current - previous) / previous;

/** Revenue ÷ rewards for each currency that has both. */
export function returnRatios(revenue: Money[], rewards: Money[]) {
  const paid = new Map(
    sumByCurrency(revenue).map((item) => [item.currency, item.amount]),
  );
  return sumByCurrency(rewards).flatMap((reward) => {
    const amount = paid.get(reward.currency);
    return amount === undefined || reward.amount <= 0n
      ? []
      : [
          {
            currency: reward.currency,
            ratio: Number(amount) / Number(reward.amount),
          },
        ];
  });
}

/**
 * The data of Analytics for the last `days` days. The Console contracts
 * have no time series, breakdowns, or comparison periods, so the page sums
 * the newest loaded referrals (250), purchases (100), and rewards (250) on
 * the client, as Home does. Each metric says whether the loaded records
 * cover the period, and a change shows only when both periods are covered.
 */
export function useAnalyticsData(
  projectId: string,
  {
    days,
    program,
    grain,
  }: { days: number; program: string | undefined; grain: Grain },
): AnalyticsData {
  // The five newest pages of referrals; the participant, purchase, and
  // reward queries inside are shared, so they load once.
  const first = useReferralRows(projectId, 0);
  const pages = [
    first,
    useReferralRows(projectId, pageSize),
    useReferralRows(projectId, 2 * pageSize),
    useReferralRows(projectId, 3 * pageSize),
    useReferralRows(projectId, 4 * pageSize),
  ];
  // One clock per visit, so the periods do not move between renders.
  const [now] = useState(() => Date.now());
  const programs = first.programs;
  const programId = programs.some((item) => item.id === program)
    ? program
    : undefined;
  const inProgram = (id: string) => programId === undefined || id === programId;

  // A list that repeats a page (an offset it ignores) must not count twice.
  const allRows = [
    ...new Map(
      pages
        .flatMap((page) => page.rows ?? [])
        .map((row) => [row.referral.id, row]),
    ).values(),
  ];
  const purchases = first.purchases;
  const rewards = first.rewards;
  const truncated = {
    referrals: (pages.at(-1)?.rows?.length ?? 0) >= pageSize,
    purchases: purchases.length >= purchaseLimit,
    rewards: rewards.length >= rewardLimit,
  };

  const period = calendarPeriod(now, days, grain);
  const { start, previousStart, previousEnd, buckets } = period;

  // The oldest moment each list covers in full: everything newer than its
  // oldest loaded record is loaded, because lists are newest first. A
  // purchase counts only when its referee's referral is loaded too.
  const referralsFrom = truncated.referrals
    ? oldest(allRows.map((row) => row.referral.bindingOccurredAt))
    : Number.NEGATIVE_INFINITY;
  const purchasesFrom = Math.max(
    referralsFrom,
    purchasesCoveredFrom(purchases),
  );
  const rewardsFrom = truncated.rewards
    ? oldest(rewards.map((item) => item.createdAt))
    : Number.NEGATIVE_INFINITY;

  const rows = allRows.filter((row) => inProgram(row.referral.programId));
  const referralOf = new Map(
    allRows.map((row) => [row.referral.refereeParticipantId, row]),
  );
  const referred = purchases.flatMap((purchase) => {
    const row = referralOf.get(purchase.participantId);
    return row && inProgram(row.referral.programId) ? [{ purchase, row }] : [];
  });
  const earned = rewards.flatMap((reward) =>
    reward.void === null &&
    reward.netAmountMinor !== null &&
    reward.currency !== null &&
    inProgram(reward.programId)
      ? [
          {
            reward,
            money: {
              amount: reward.netAmountMinor,
              currency: reward.currency,
              exponent: reward.currencyExponent ?? 2,
            },
          },
        ]
      : [],
  );
  const purchaseMoney = (item: (typeof referred)[number]): Money => ({
    amount: item.purchase.paidAmountMinor,
    currency: item.purchase.currency,
    exponent: item.purchase.currencyExponent,
  });

  const within = (date: Date, from: number, to: number) =>
    date.getTime() >= from && date.getTime() < to;

  /** Values per bucket; null for a bucket that is not covered in full. */
  function bucketed(
    items: { at: Date; value: number }[],
    periodBuckets: Bucket[],
    coveredFrom: number,
  ) {
    const values: (number | null)[] = periodBuckets.map((bucket) =>
      bucket.start.getTime() >= coveredFrom ? 0 : null,
    );
    for (const item of items) {
      const slot = bucketIndex(periodBuckets, item.at);
      const value = values[slot];
      if (typeof value === "number") values[slot] = value + item.value;
    }
    return values;
  }

  /** A metric over the dated items; `amount` makes it a money metric. */
  function metric<Item>(
    items: Item[],
    at: (item: Item) => Date,
    coveredFrom: number,
    amount?: (item: Item) => Money,
  ): MetricData {
    const current = items.filter((item) => within(at(item), start, now));
    const before = items.filter((item) =>
      within(at(item), previousStart, previousEnd),
    );
    const complete = coveredFrom <= start;
    const previousComplete = coveredFrom <= previousStart;
    const money = amount && current.map(amount);
    const previousMoney = amount && before.map(amount);
    const currency =
      money && previousMoney
        ? (mainCurrency(money) ?? mainCurrency(previousMoney))
        : undefined;
    const valueOf = (item: Item) => {
      if (!amount) return 1;
      const value = amount(item);
      return value.currency === currency?.code
        ? Number(value.amount) / 10 ** value.exponent
        : 0;
    };
    const points = (list: Item[]) =>
      list.map((item) => ({ at: at(item), value: valueOf(item) }));
    const currencies = new Set(
      [...(money ?? []), ...(previousMoney ?? [])].map((m) => m.currency),
    );
    const sum = (list: Item[]) =>
      points(list).reduce((total, point) => total + point.value, 0);
    return {
      count: current.length,
      ...(money && { money }),
      ...(currency && { currency }),
      complete,
      ...(!complete && { since: new Date(coveredFrom) }),
      ...(complete &&
        previousComplete &&
        (!amount || currencies.size === 1) && {
          change: change(sum(current), sum(before)),
        }),
      series: bucketed(points(current), buckets, coveredFrom),
      ...(previousComplete && {
        previousSeries: bucketed(
          points(before),
          period.previousBuckets,
          coveredFrom,
        )
          // Covered in full, so no bucket is null.
          .map((value) => value ?? 0),
        previousCount: before.length,
        ...(previousMoney && { previousMoney }),
      }),
    };
  }

  const signups = metric(
    rows,
    (row) => row.referral.bindingOccurredAt,
    referralsFrom,
  );
  const purchaseMetric = metric(
    referred,
    (item) => item.purchase.paidAt,
    purchasesFrom,
  );
  const revenue = metric(
    referred,
    (item) => item.purchase.paidAt,
    purchasesFrom,
    purchaseMoney,
  );
  const rewardMetric = metric(
    earned,
    (item) => item.reward.createdAt,
    rewardsFrom,
    (item) => item.money,
  );

  // Return on rewards: attributed revenue ÷ rewards of referral roles (a
  // loyalty reward is not paid for a referral).
  const referralRewards = earned.filter(
    (item) => item.reward.beneficiaryRole !== "subject",
  );
  const periodOf = <Item>(
    items: Item[],
    at: (item: Item) => Date,
    from: number,
    to: number,
  ) => items.filter((item) => within(at(item), from, to));
  const returnNow = returnRatios(
    periodOf(referred, (i) => i.purchase.paidAt, start, now).map(purchaseMoney),
    periodOf(referralRewards, (i) => i.reward.createdAt, start, now).map(
      (i) => i.money,
    ),
  );
  const returnBefore = returnRatios(
    periodOf(
      referred,
      (i) => i.purchase.paidAt,
      previousStart,
      previousEnd,
    ).map(purchaseMoney),
    periodOf(
      referralRewards,
      (i) => i.reward.createdAt,
      previousStart,
      previousEnd,
    ).map((i) => i.money),
  );
  const returnComplete = revenue.complete && rewardMetric.complete;
  const [onlyNow] = returnNow;
  const [onlyBefore] = returnBefore;
  const returnOnRewards: ReturnOnRewards = {
    ratios: returnNow,
    complete: returnComplete,
    ...(returnNow.length === 1 &&
      returnBefore.length === 1 &&
      onlyNow &&
      onlyBefore &&
      onlyNow.currency === onlyBefore.currency &&
      Math.max(purchasesFrom, rewardsFrom) <= previousStart && {
        change: change(onlyNow.ratio, onlyBefore.ratio),
      }),
  };

  // Breakdowns of the period. Their rows add up to the stat row.
  const periodRows = rows.filter((row) =>
    within(row.referral.bindingOccurredAt, start, now),
  );
  const periodPurchases = referred.filter((item) =>
    within(item.purchase.paidAt, start, now),
  );
  const periodRewards = earned.filter((item) =>
    within(item.reward.createdAt, start, now),
  );

  const byProgram: ProgramBreakdown[] = programs
    .filter((item) => inProgram(item.id))
    .map((item) => {
      const own = periodRows.filter(
        (row) => row.referral.programId === item.id,
      );
      const bought = periodPurchases.filter(
        (p) => p.row.referral.programId === item.id,
      );
      const ownRewards = periodRewards.filter(
        (r) => r.reward.programId === item.id,
      );
      return {
        id: item.id,
        name: item.name,
        kind: item.kind,
        enrolled: item.enrollmentCount,
        signups: own.length,
        paid: own.filter((row) => row.stage === "Purchased").length,
        known: own.filter((row) => row.stage !== "Signed up or later").length,
        purchases: bought.length,
        revenue: bought.map(purchaseMoney),
        rewards: ownRewards.map((r) => r.money),
        referralRewards: ownRewards
          .filter((r) => r.reward.beneficiaryRole !== "subject")
          .map((r) => r.money),
      };
    })
    .sort((a, b) => b.signups - a.signups || b.purchases - a.purchases);

  const referrers = new Map<string, ReferrerBreakdown>();
  const referrerOf = (id: string) => {
    const existing = referrers.get(id);
    if (existing) return existing;
    const participant = first.people.get(id);
    const entry: ReferrerBreakdown = {
      id,
      participant,
      ...empty(),
    };
    referrers.set(id, entry);
    return entry;
  };
  for (const row of periodRows) {
    const entry = referrerOf(row.referral.referrerParticipantId);
    entry.signups += 1;
    if (row.stage === "Purchased") entry.paid += 1;
    if (row.stage !== "Signed up or later") entry.known += 1;
  }
  for (const item of periodPurchases) {
    const entry = referrerOf(item.row.referral.referrerParticipantId);
    entry.purchases += 1;
    entry.revenue.push(purchaseMoney(item));
  }
  for (const item of periodRewards)
    if (item.reward.beneficiaryRole === "referrer")
      referrerOf(item.reward.beneficiaryParticipantId).rewards.push(item.money);

  const revenueCurrency = revenue.currency?.code;
  const revenueIn = (money: Money[]) =>
    money
      .filter((item) => item.currency === revenueCurrency)
      .reduce((total, item) => total + Number(item.amount), 0);
  const byReferrer = [...referrers.values()]
    .sort(
      (a, b) =>
        revenueIn(b.revenue) - revenueIn(a.revenue) || b.signups - a.signups,
    )
    .slice(0, 50);

  return {
    isLoading: pages.some((page) => page.isLoading),
    error: pages.find((page) => page.error)?.error ?? null,
    programs,
    programId,
    hasReferrals: allRows.length > 0,
    hasRewards: rewards.length > 0,
    periodStart: new Date(start),
    buckets,
    signups,
    purchases: purchaseMetric,
    revenue,
    rewards: rewardMetric,
    returnOnRewards,
    byProgram,
    byReferrer,
    truncated,
    unresolvedReferrers: [...referrers.values()].filter(
      (entry) => entry.participant === undefined,
    ).length,
  };
}

/** Revenue ÷ rewards as "4.2×", one per currency; "-" when unknown. */
export function formatReturn(
  items: { currency: string; ratio: number }[],
): string {
  if (items.length === 0) return "-";
  const [only] = items;
  if (items.length === 1 && only) return `${only.ratio.toFixed(1)}×`;
  return items
    .map((item) => `${item.ratio.toFixed(1)}× ${item.currency}`)
    .join(" · ");
}

/** Money totals, one per currency; "0" for none ("-" means unknown). */
export const moneyText = (items: Money[]): string =>
  items.length === 0 ? "0" : formatTotals(sumByCurrency(items));

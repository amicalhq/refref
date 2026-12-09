import { useState } from "react";
import type { ConsoleResponse } from "@refref/api-contracts/apps/v1";
import {
  formatMinor,
  mainCurrencyTotal,
  type Money,
} from "@refref/ui/lib/format";
import { bucketIndex, calendarPeriod, rewardLimit } from "./analytics-data";
import { useConsoleQuery } from "./console";
import {
  paidShare,
  participantName,
  purchasesCoveredFrom,
  useReferralRows,
  type ReferralRow,
} from "./referral-rows";

type Participant = NonNullable<ReferralRow["referrer"]>;
type Purchase = ConsoleResponse<"events.purchases">[number];
type Reward = ConsoleResponse<"rewards.getAll">[number];
type Program = ConsoleResponse<"program.getAll">[number];

/** A metric over the selected period, with the previous period and a trend. */
export interface PeriodMetric {
  count: number;
  money?: Money[];
  /** False when the loaded records do not reach back to the period start. */
  complete: boolean;
  /** The oldest moment that the loaded records cover, when not complete. */
  since?: Date;
  /** The value of the previous period of the same length, when loaded. */
  previous?: number;
  /**
   * One value for each day of the period, oldest first. A money metric
   * counts its main currency only, so currencies are never added.
   */
  daily: number[];
}

/** What Home sums: the newest loaded records of the Project. */
export interface HomeRecords {
  /** Referral rows without repeats. */
  rows: ReferralRow[];
  /** True when the referral pages hit their limit, so older ones are not seen. */
  referralsTruncated: boolean;
  /** The newest purchases (`events.purchases`). */
  purchases: Purchase[];
  /** The newest rewards, without repeats. */
  rewards: Reward[];
  programs: Program[];
  people: Map<string, Participant>;
}

export interface HomeSummary {
  /** The start of the period. */
  periodStart: Date;
  signups: PeriodMetric;
  purchases: PeriodMetric;
  revenue: PeriodMetric;
  rewards: PeriodMetric;
  /**
   * Referred signups of the period by Program; `known` are those whose
   * stage is known (paid or not), the base of signup to paid.
   */
  funnel: {
    programId: string;
    name: string;
    signups: number;
    paid: number;
    known: number;
  }[];
  /** Referred signups of the period that paid twice or more. */
  repeatBuyers: number;
  topReferrers: {
    id: string;
    name: string;
    email: string | null;
    referred: number;
    paid: number;
    revenue: Money[];
    /** Revenue in the main currency of the period, in minor units. */
    mainRevenue: number;
  }[];
  activity: {
    id: string;
    at: Date;
    tone: "neutral" | "success" | "muted";
    text: string;
  }[];
}

export interface HomeData extends HomeSummary {
  isLoading: boolean;
  error: Error | null;
  /** True when a reward is loaded, for a Project of loyalty Programs only. */
  hasRewards: boolean;
  checklist: {
    program: boolean;
    event: boolean;
    widget: boolean;
    referral: boolean;
  };
}

const oldest = (dates: Date[]) =>
  dates.reduce(
    (min, date) => Math.min(min, date.getTime()),
    Number.POSITIVE_INFINITY,
  );

/**
 * Home's sums over the last `days` calendar days up to `now`. Each metric
 * says how far back its records reach: lists are newest first and capped,
 * so a full list misses records older than its oldest one. A previous
 * value shows only when the records cover the previous period too.
 */
export function summarizeHome(
  records: HomeRecords,
  now: number,
  days: number,
): HomeSummary {
  const { rows, purchases: allPurchases, rewards: allRewards } = records;
  const period = calendarPeriod(now, days, "day");
  const { start, previousStart, previousEnd, buckets } = period;
  const within = (date: Date, from: number, to: number) =>
    date.getTime() >= from && date.getTime() < to;
  const inPeriod = (date: Date) => within(date, start, now);

  // The oldest moment each list covers in full. A purchase counts only
  // when its referee's referral is loaded too.
  const referralsFrom = records.referralsTruncated
    ? oldest(rows.map((row) => row.referral.bindingOccurredAt))
    : Number.NEGATIVE_INFINITY;
  const purchasesFrom = Math.max(
    referralsFrom,
    purchasesCoveredFrom(allPurchases),
  );
  const rewardsFrom =
    allRewards.length >= rewardLimit
      ? oldest(allRewards.map((reward) => reward.createdAt))
      : Number.NEGATIVE_INFINITY;

  const refereeIds = new Set(
    rows.map((row) => row.referral.refereeParticipantId),
  );
  const referredPurchases = allPurchases.filter((purchase) =>
    refereeIds.has(purchase.participantId),
  );
  const earned = allRewards.filter(
    (reward) =>
      reward.void === null &&
      reward.netAmountMinor !== null &&
      reward.currency !== null,
  );
  const purchaseMoney = (p: Purchase): Money => ({
    amount: p.paidAmountMinor,
    currency: p.currency,
    exponent: p.currencyExponent,
  });
  const rewardMoney = (r: Reward): Money[] =>
    r.netAmountMinor !== null && r.currency !== null
      ? [
          {
            amount: r.netAmountMinor,
            currency: r.currency,
            exponent: r.currencyExponent ?? 2,
          },
        ]
      : [];

  /** A metric over dated items; `money` makes it a money metric. */
  function metric<Item>(
    items: Item[],
    at: (item: Item) => Date,
    coveredFrom: number,
    money?: (item: Item) => Money[],
  ): PeriodMetric {
    const current = items.filter((item) => inPeriod(at(item)));
    const amounts = money && current.flatMap(money);
    const main = amounts && mainCurrencyTotal(amounts)?.currency;
    // Each item adds 1, or its amount in the main currency.
    const weight = (item: Item) =>
      money
        ? money(item)
            .filter((m) => m.currency === main)
            .reduce((sum, m) => sum + Number(m.amount), 0)
        : 1;
    const daily = buckets.map(() => 0);
    for (const item of current) {
      const slot = bucketIndex(buckets, at(item));
      if (slot >= 0) daily[slot] = (daily[slot] ?? 0) + weight(item);
    }
    const complete = coveredFrom <= start;
    return {
      count: current.length,
      ...(amounts && { money: amounts }),
      complete,
      ...(!complete && { since: new Date(coveredFrom) }),
      ...(coveredFrom <= previousStart && {
        previous: items.filter((item) =>
          within(at(item), previousStart, previousEnd),
        ).length,
      }),
      daily,
    };
  }

  const signups = metric(
    rows,
    (row) => row.referral.bindingOccurredAt,
    referralsFrom,
  );
  const purchases = metric(referredPurchases, (p) => p.paidAt, purchasesFrom);
  const revenue = metric(
    referredPurchases,
    (p) => p.paidAt,
    purchasesFrom,
    (p) => [purchaseMoney(p)],
  );
  const rewards = metric(earned, (r) => r.createdAt, rewardsFrom, rewardMoney);

  const periodRows = rows.filter((row) =>
    inPeriod(row.referral.bindingOccurredAt),
  );
  const funnel = records.programs
    .map((program) => {
      const own = periodRows.filter(
        (row) => row.referral.programId === program.id,
      );
      return {
        programId: program.id,
        name: program.name,
        signups: own.length,
        ...paidShare(own),
      };
    })
    .filter((item) => item.signups > 0)
    .sort((a, b) => b.signups - a.signups);

  const repeatBuyers = periodRows.filter(
    (row) => row.purchases.length >= 2,
  ).length;

  // Referrers rank by revenue in one currency, the main one of the period.
  const mainCurrency = mainCurrencyTotal(
    periodRows.flatMap((row) => row.purchases.map(purchaseMoney)),
  )?.currency;
  const byReferrer = new Map<string, HomeSummary["topReferrers"][number]>();
  for (const row of periodRows) {
    const id = row.referral.referrerParticipantId;
    const entry = byReferrer.get(id) ?? {
      id,
      name: participantName(row.referrer, id),
      email: row.referrer?.email ?? null,
      referred: 0,
      paid: 0,
      revenue: [],
      mainRevenue: 0,
    };
    entry.referred += 1;
    if (row.stage === "Purchased") entry.paid += 1;
    for (const purchase of row.purchases) {
      entry.revenue.push(purchaseMoney(purchase));
      if (purchase.currency === mainCurrency)
        entry.mainRevenue += Number(purchase.paidAmountMinor);
    }
    byReferrer.set(id, entry);
  }
  const topReferrers = [...byReferrer.values()]
    .sort((a, b) => b.mainRevenue - a.mainRevenue || b.referred - a.referred)
    .slice(0, 8);

  const name = (id: string) => participantName(records.people.get(id), id);
  const programName = new Map(records.programs.map((p) => [p.id, p.name]));
  // One Program: "in Friends & Family" would end every sentence.
  const inProgram = (name: string | undefined) =>
    records.programs.length > 1 ? ` in ${name ?? "a Program"}` : "";
  const activity: HomeSummary["activity"] = [
    ...rows.map((row) => ({
      id: `r-${row.referral.id}`,
      at: row.referral.bindingOccurredAt,
      tone: "neutral" as const,
      text: `${name(row.referral.referrerParticipantId)} referred ${name(row.referral.refereeParticipantId)}${inProgram(row.programName)}`,
    })),
    ...referredPurchases.map((p) => ({
      id: `p-${p.id}`,
      at: p.paidAt,
      tone: "success" as const,
      text: `${name(p.participantId)} paid ${formatMinor(p.paidAmountMinor, p.currency, p.currencyExponent)}`,
    })),
    ...allRewards.map((r) => ({
      id: `w-${r.id}`,
      at: r.void?.voidedAt ?? r.createdAt,
      tone: r.void ? ("muted" as const) : ("success" as const),
      text: `${name(r.beneficiaryParticipantId)} ${r.void ? "had a reward voided" : "earned a reward"}${inProgram(programName.get(r.programId))}`,
    })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 12);

  return {
    periodStart: new Date(start),
    signups,
    purchases,
    revenue,
    rewards,
    funnel,
    repeatBuyers,
    topReferrers,
    activity,
  };
}

/**
 * The data of Home for the last `days` days. The Console contracts have no
 * Project summary, so Home sums the newest loaded referrals, purchases, and
 * rewards; each metric says whether they cover the period.
 */
export function useHomeData(projectId: string, days: number): HomeData {
  // The five newest pages of referrals, as Analytics loads them, so both
  // pages count the same records; the queries inside are shared.
  const referral = useReferralRows(projectId, 0);
  const morePages = [
    useReferralRows(projectId, 50),
    useReferralRows(projectId, 100),
    useReferralRows(projectId, 150),
    useReferralRows(projectId, 200),
  ];
  const events = useConsoleQuery("events.getAll", { offset: 0 }, projectId);
  // One clock per visit, so the periods do not move between renders.
  const [now] = useState(() => Date.now());
  // A list that repeats a page (an offset it ignores) must not count twice.
  const rows = [
    ...new Map(
      [referral, ...morePages]
        .flatMap((page) => page.rows ?? [])
        .map((row) => [row.referral.id, row]),
    ).values(),
  ];
  const summary = summarizeHome(
    {
      rows,
      referralsTruncated: (morePages.at(-1)?.rows?.length ?? 0) >= 50,
      purchases: referral.purchases,
      rewards: referral.rewards,
      programs: referral.programs,
      people: referral.people,
    },
    now,
    days,
  );

  return {
    ...summary,
    isLoading:
      referral.isLoading ||
      morePages.some((page) => page.isLoading) ||
      events.isLoading,
    error:
      referral.error ??
      morePages.find((page) => page.error)?.error ??
      events.error,
    hasRewards: referral.rewards.length > 0,
    checklist: {
      program: referral.programs.length > 0,
      event: (events.data?.length ?? 0) > 0,
      // No contract reports a Widget load yet (a gap); an enrollment is the
      // closest sign that the Widget or the API is in use.
      widget: referral.programs.some((program) => program.enrollmentCount > 0),
      referral: rows.length > 0,
    },
  };
}

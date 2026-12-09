import type {
  WidgetOffer,
  WidgetReferral,
  WidgetReward,
  WidgetRewardsSummary,
} from "@refref/api-contracts/v1";

/**
 * Example data of the Widget's Rewards tab and offer: the Widget's demo
 * mode, its playground, and the Console preview show them.
 */

const day = 86_400_000;
const daysAgo = (days: number) =>
  new Date(Date.now() - days * day).toISOString();
const usd = (minor: string) => ({
  amountMinor: minor,
  netAmountMinor: minor,
  currency: "USD",
  currencyExponent: 2,
});

/** The example lists: one Reward in each common state. */
const listSample: {
  summary: WidgetRewardsSummary;
  referrals: WidgetReferral[];
  rewards: WidgetReward[];
} = {
  summary: {
    referralCount: 4,
    rewardCount: 4,
    earned: [{ currency: "USD", currencyExponent: 2, netAmountMinor: "15000" }],
    latestRewardAt: daysAgo(1),
  },
  referrals: [
    {
      id: "demo-ref-1",
      date: daysAgo(1),
      label: "Maya R.",
      status: "rewarded",
      rewardCount: 1,
    },
    {
      id: "demo-ref-2",
      date: daysAgo(6),
      label: "Jonas K.",
      status: "rewarded",
      rewardCount: 1,
    },
    {
      id: "demo-ref-3",
      date: daysAgo(12),
      label: null,
      status: "rewarded",
      rewardCount: 1,
    },
    {
      id: "demo-ref-4",
      date: daysAgo(20),
      label: "Priya S.",
      status: "joined",
      rewardCount: 0,
    },
  ],
  rewards: [
    {
      id: "demo-rwd-1",
      date: daysAgo(1),
      role: "referrer",
      referralId: "demo-ref-1",
      benefitKind: "cash",
      money: usd("5000"),
      discount: null,
      custom: null,
      status: "pending",
    },
    {
      id: "demo-rwd-2",
      date: daysAgo(6),
      role: "referrer",
      referralId: "demo-ref-2",
      benefitKind: "cash",
      money: usd("5000"),
      discount: null,
      custom: null,
      status: "pending",
    },
    {
      id: "demo-rwd-3",
      date: daysAgo(12),
      role: "referrer",
      referralId: "demo-ref-3",
      benefitKind: "cash",
      money: usd("5000"),
      discount: null,
      custom: null,
      status: "completed",
    },
    {
      id: "demo-rwd-4",
      date: daysAgo(30),
      role: "referee",
      referralId: null,
      benefitKind: "discount",
      money: null,
      discount: { rateBps: 2000 },
      custom: null,
      status: "completed",
    },
  ],
};

/**
 * The example offer: 20% off for the friend, $50 cash for the referrer, up
 * to 10 times.
 */
export const sampleOffer: WidgetOffer = {
  referee: [
    {
      eventType: "purchase",
      purpose: "primary",
      benefitKind: "discount",
      calculation: "percentage_discount",
      fixedAmountMinor: null,
      rateBps: 2000,
      currency: null,
      currencyExponent: null,
      durationMode: "once",
      durationMonths: null,
      quantity: null,
      unit: null,
      maxRewardsPerBeneficiary: null,
    },
  ],
  referrer: [
    {
      eventType: "purchase",
      purpose: "primary",
      benefitKind: "cash",
      calculation: "fixed",
      fixedAmountMinor: "5000",
      rateBps: null,
      currency: "USD",
      currencyExponent: 2,
      durationMode: "once",
      durationMonths: null,
      quantity: null,
      unit: null,
      maxRewardsPerBeneficiary: 10,
    },
  ],
};

/** The states of the Rewards tab that a preview can show. */
export const sampleRewardsStates = ["list", "empty"] as const;
export type SampleRewardsState = (typeof sampleRewardsStates)[number];

/**
 * The example lists of a Rewards tab state. `names` off shows each friend
 * as "Friend", as `widgetConfig.showRefereeNames` does.
 */
export function sampleActivity(state: SampleRewardsState, names: boolean) {
  if (state === "empty")
    return {
      summary: {
        referralCount: 0,
        rewardCount: 0,
        earned: [],
        latestRewardAt: null,
      },
      referrals: [],
      rewards: [],
    };
  return {
    summary: listSample.summary,
    referrals: listSample.referrals.map((referral) => ({
      ...referral,
      label: names ? referral.label : null,
    })),
    rewards: listSample.rewards,
  };
}

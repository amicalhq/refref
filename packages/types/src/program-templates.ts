import type {
  BeneficiaryRole,
  ProgramKind,
  benefitKinds,
  calculations,
  durationModes,
  rulePurposes,
} from "./referral-values";

/**
 * The reward of a template rule. Fixed amounts are in USD minor units. A
 * custom reward is `quantity` of `unit`, which applying the template reuses
 * by key or creates.
 */
export interface ProgramTemplateTerms {
  benefitKind: (typeof benefitKinds)[number];
  calculation: (typeof calculations)[number];
  fixedAmountMinor: number | null;
  rateBps: number | null;
  quantity: number | null;
  unit: { key: string; name: string; namePlural: string } | null;
  validityDays: number | null;
  durationMode: (typeof durationModes)[number];
  durationMonths: number | null;
  maxRewardsPerBeneficiary: number | null;
}

export interface ProgramTemplate {
  id: string;
  name: string;
  pitch: string;
  kind: ProgramKind;
  categories: string[];
  popular: boolean;
  /** Apps known for a similar program, as plain names (no logos). */
  examples: string[];
  rules: {
    name: string;
    eventType: string;
    beneficiaryRole: BeneficiaryRole;
    purpose: (typeof rulePurposes)[number];
    terms: ProgramTemplateTerms;
  }[];
  widget: {
    title: string;
    subtitle: string;
    triggerText: string;
    shareMessage: string;
  };
}

const once = { durationMode: "once", durationMonths: null } as const;
/** The fields of a reward that is not a custom reward and has no cap. */
const plain = {
  quantity: null,
  unit: null,
  validityDays: null,
  maxRewardsPerBeneficiary: null,
} as const;
const fixed = (amountMinor: number) =>
  ({
    calculation: "fixed",
    fixedAmountMinor: amountMinor,
    rateBps: null,
    ...plain,
  }) as const;
const percent = (bps: number) =>
  ({
    calculation: "percentage",
    fixedAmountMinor: null,
    rateBps: bps,
    ...plain,
  }) as const;
const percentOff = (bps: number) =>
  ({
    benefitKind: "discount",
    calculation: "percentage_discount",
    fixedAmountMinor: null,
    rateBps: bps,
    ...plain,
  }) as const;
/** `quantity` of a custom unit, at most `max` times for one person. */
const custom = (
  quantity: number,
  unit: ProgramTemplateTerms["unit"],
  max: number | null = null,
) =>
  ({
    benefitKind: "custom",
    calculation: "fixed_quantity",
    fixedAmountMinor: null,
    rateBps: null,
    quantity,
    unit,
    validityDays: null,
    maxRewardsPerBeneficiary: max,
  }) as const;
const storage = {
  key: "storage_mb",
  name: "MB of storage",
  namePlural: "MB of storage",
};
const credits = { key: "credits", name: "credit", namePlural: "credits" };

/**
 * The ready-made Programs of the template gallery. Each uses only what the
 * reward model expresses: signup, purchase, or custom events; cash, credit, a
 * discount, or a custom reward; fixed or percentage amounts; once, a number
 * of months, or lifetime. The example apps are ones known for the same kind
 * of Program, now or in the past; their amounts differ, and an operator
 * sets their own.
 */
export const programTemplates: ProgramTemplate[] = [
  {
    id: "give-get-credit",
    name: "Give $20, get $20",
    pitch:
      "Your customer and their friend both get $20 in account credit. The classic two-sided referral.",
    kind: "referral",
    categories: ["Marketplace", "Consumer apps"],
    popular: true,
    examples: ["Airbnb", "Uber"],
    rules: [
      {
        name: "Referrer credit",
        eventType: "purchase",
        beneficiaryRole: "referrer",
        purpose: "primary",
        terms: { benefitKind: "credit", ...fixed(2000), ...once },
      },
      {
        name: "Welcome credit",
        eventType: "signup",
        beneficiaryRole: "referee",
        purpose: "primary",
        terms: { benefitKind: "credit", ...fixed(2000), ...once },
      },
    ],
    widget: {
      title: "Give $20, get $20",
      subtitle:
        "Invite a friend. They get $20 to start, and you get $20 when they make their first purchase.",
      triggerText: "Give $20",
      shareMessage: "Here's $20 to try something I use and like.",
    },
  },
  {
    id: "friend-discount",
    name: "Friend's first-order discount",
    pitch:
      "New customers get 20% off their first order; the customer who sent them gets $10 in account credit.",
    kind: "referral",
    categories: ["E-commerce", "Subscriptions"],
    popular: true,
    examples: ["HelloFresh"],
    rules: [
      {
        name: "Friend discount",
        eventType: "purchase",
        beneficiaryRole: "referee",
        purpose: "primary",
        terms: { ...percentOff(2000), ...once },
      },
      {
        name: "Referrer credit",
        eventType: "purchase",
        beneficiaryRole: "referrer",
        purpose: "primary",
        terms: { benefitKind: "credit", ...fixed(1000), ...once },
      },
    ],
    widget: {
      title: "Give 20% off",
      subtitle:
        "Your friends get 20% off their first order. You get $10 in credit for each friend who orders.",
      triggerText: "Give 20% off",
      shareMessage: "Use my link for 20% off your first order.",
    },
  },
  {
    id: "free-month",
    name: "A free month for both",
    pitch:
      "The friend's first month is free, and the referrer gets $15 in account credit when they subscribe.",
    kind: "referral",
    categories: ["SaaS", "Subscriptions"],
    popular: true,
    examples: ["Superhuman", "Coinbase"],
    rules: [
      {
        name: "Free first month",
        eventType: "purchase",
        beneficiaryRole: "referee",
        purpose: "primary",
        terms: { ...percentOff(10000), ...once },
      },
      {
        name: "Referrer credit",
        eventType: "purchase",
        beneficiaryRole: "referrer",
        purpose: "primary",
        terms: { benefitKind: "credit", ...fixed(1500), ...once },
      },
    ],
    widget: {
      title: "Give a free month",
      subtitle:
        "Your friends get their first month free. You get $15 in credit when they subscribe.",
      triggerText: "Give a free month",
      shareMessage: "Try it free for a month with my link.",
    },
  },
  {
    id: "cash-per-customer",
    name: "Cash for every paying customer",
    pitch:
      "Pay referrers $50 cash for each friend who becomes a paying customer. The friend gets nothing extra.",
    kind: "referral",
    categories: ["Fintech", "SaaS"],
    popular: false,
    examples: ["Revolut", "Uber"],
    rules: [
      {
        name: "Referral bounty",
        eventType: "purchase",
        beneficiaryRole: "referrer",
        purpose: "primary",
        terms: { benefitKind: "cash", ...fixed(5000), ...once },
      },
    ],
    widget: {
      title: "Earn $50 per friend",
      subtitle: "Get $50 for every friend who becomes a paying customer.",
      triggerText: "Earn $50",
      shareMessage: "I use this and think you'd like it too.",
    },
  },
  {
    id: "signup-and-purchase",
    name: "Reward the signup and the sale",
    pitch:
      "Referrers get $10 when a friend signs up, then 20% of that friend's payments for a year.",
    kind: "referral",
    categories: ["SaaS"],
    popular: false,
    examples: ["Notion"],
    rules: [
      {
        name: "Signup bonus",
        eventType: "signup",
        beneficiaryRole: "referrer",
        purpose: "primary",
        terms: { benefitKind: "cash", ...fixed(1000), ...once },
      },
      {
        name: "Revenue share",
        eventType: "purchase",
        beneficiaryRole: "referrer",
        purpose: "primary",
        terms: {
          benefitKind: "cash",
          ...percent(2000),
          durationMode: "fixed",
          durationMonths: 12,
        },
      },
    ],
    widget: {
      title: "Earn on signups and sales",
      subtitle:
        "Get $10 for every friend who signs up, and 20% of their payments for their first year.",
      triggerText: "Invite & earn",
      shareMessage: "Here's the tool I recommend.",
    },
  },
  {
    id: "cashback",
    name: "Cashback on every purchase",
    pitch: "Members earn 5% back in account credit on every purchase.",
    kind: "loyalty",
    categories: ["E-commerce", "Retail"],
    popular: true,
    examples: ["Rakuten"],
    rules: [
      {
        name: "Cashback",
        eventType: "purchase",
        beneficiaryRole: "subject",
        purpose: "primary",
        terms: {
          benefitKind: "credit",
          ...percent(500),
          durationMode: "lifetime",
          durationMonths: null,
        },
      },
    ],
    widget: {
      title: "5% back on everything",
      subtitle: "Earn 5% back in credit on every purchase.",
      triggerText: "Your rewards",
      shareMessage: "I earn cashback here.",
    },
  },
  {
    id: "extra-storage",
    name: "Extra storage for both",
    pitch:
      "Your customer and their friend both get 500 MB of extra storage. Each customer can earn up to 16 GB.",
    kind: "referral",
    categories: ["SaaS", "Consumer apps"],
    popular: false,
    examples: ["Dropbox", "pCloud"],
    rules: [
      {
        name: "Referrer storage",
        eventType: "signup",
        beneficiaryRole: "referrer",
        purpose: "primary",
        terms: { ...custom(500, storage, 32), ...once },
      },
      {
        name: "Welcome storage",
        eventType: "signup",
        beneficiaryRole: "referee",
        purpose: "primary",
        terms: { ...custom(500, storage), ...once },
      },
    ],
    widget: {
      title: "Get more storage",
      subtitle:
        "Invite friends. They get 500 MB of extra storage, and you get 500 MB for each friend, up to 16 GB.",
      triggerText: "Get more storage",
      shareMessage: "Here's 500 MB of extra storage to start.",
    },
  },
  {
    id: "credits-for-both",
    name: "Credits for both",
    pitch:
      "Friends get 10 credits to start, and your customer gets 100 credits when a friend makes a purchase.",
    kind: "referral",
    categories: ["SaaS", "Creators"],
    popular: false,
    examples: ["Lovable"],
    rules: [
      {
        name: "Referrer credits",
        eventType: "purchase",
        beneficiaryRole: "referrer",
        purpose: "primary",
        terms: { ...custom(100, credits), ...once },
      },
      {
        name: "Welcome credits",
        eventType: "signup",
        beneficiaryRole: "referee",
        purpose: "primary",
        terms: { ...custom(10, credits), ...once },
      },
    ],
    widget: {
      title: "Earn credits",
      subtitle:
        "Your friends get 10 credits to start. You get 100 credits when they upgrade.",
      triggerText: "Earn credits",
      shareMessage: "Here are 10 free credits to try it.",
    },
  },
  {
    id: "welcome-credit",
    name: "Welcome credit",
    pitch: "Give every new member $10 in account credit when they sign up.",
    kind: "loyalty",
    categories: ["E-commerce", "Consumer apps"],
    popular: false,
    examples: [],
    rules: [
      {
        name: "Welcome credit",
        eventType: "signup",
        beneficiaryRole: "subject",
        purpose: "primary",
        terms: { benefitKind: "credit", ...fixed(1000), ...once },
      },
    ],
    widget: {
      title: "Welcome! Here's $10",
      subtitle: "New members get $10 in credit to spend on their first order.",
      triggerText: "Your rewards",
      shareMessage: "Join and get $10.",
    },
  },
];

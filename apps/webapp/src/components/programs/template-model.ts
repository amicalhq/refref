import type { ConsoleResponse } from "@refref/api-contracts/apps/v1";
import { currencyExponent, type ProgramKind } from "@refref/types";
import { customRewardPhrase, quantityText } from "@refref/ui/lib/format";
import {
  amountInCurrency,
  bpsToPercent,
  capPhrase,
  capText,
  draftNumbers,
  durationPhrase,
  eventLabel,
  eventSubject,
  noCustomReward,
  optionalText,
  roleLabels,
  validityPhrase,
  type TermsDraft,
} from "./program-model";
import type { Identity } from "./rule-sentence";

export type ProgramTemplate =
  ConsoleResponse<"programTemplates.getAll">[number];

/** A reward rule of a Program being set up: what the sentence edits. */
export interface RuleDraft {
  key: string;
  identity: Identity;
  draft: TermsDraft;
}

let nextKey = 0;
const keyOf = () => `rule-${(nextKey += 1)}`;

/**
 * A fixed USD template amount in another currency: the same number, in the
 * currency's own decimals, so $20.00 becomes €20.00 or ¥20.
 */
const amountIn = (usdMinor: number, currency: string) =>
  amountInCurrency(String(usdMinor / 100), currency);

/** The editable rules of a template, with its amounts in `currency`. */
export function rulesFromTemplate(
  template: ProgramTemplate,
  currency: string,
): RuleDraft[] {
  return template.rules.map((rule) => {
    const { terms } = rule;
    return {
      key: keyOf(),
      identity: {
        name: rule.name,
        purpose: rule.purpose,
        eventType: rule.eventType,
        beneficiaryRole: rule.beneficiaryRole,
      },
      draft: {
        benefitKind: terms.benefitKind,
        unit: terms.calculation === "percentage" ? "percent" : currency,
        amount:
          terms.fixedAmountMinor === null
            ? amountIn(1000, currency)
            : amountIn(terms.fixedAmountMinor, currency),
        rate: terms.rateBps === null ? "10" : bpsToPercent(terms.rateBps),
        quantity: String(terms.quantity ?? noCustomReward.quantity),
        customUnit: terms.unit,
        validityDays: optionalText(terms.validityDays),
        maxRewards: optionalText(terms.maxRewardsPerBeneficiary),
        durationMode: terms.durationMode,
        months: String(terms.durationMonths ?? 12),
        enabled: true,
      },
    };
  });
}

/** A new rule: the referrer earns on a purchase, or a member does. */
export function blankRule(kind: ProgramKind, currency: string): RuleDraft {
  return {
    key: keyOf(),
    identity: {
      name: kind === "loyalty" ? "Member reward" : "Referrer reward",
      purpose: "primary",
      eventType: "purchase",
      beneficiaryRole: kind === "loyalty" ? "subject" : "referrer",
    },
    draft: {
      benefitKind: kind === "loyalty" ? "credit" : "cash",
      unit: currency,
      amount: amountIn(1000, currency),
      rate: "10",
      ...noCustomReward,
      durationMode: "once",
      months: "12",
      enabled: true,
    },
  };
}

/**
 * The same rules in another currency: each fixed amount is the same number
 * in the new currency's decimals ("20.00" USD becomes "20" JPY); percentages
 * stay.
 */
export const withCurrency = (rules: RuleDraft[], currency: string) =>
  rules.map((rule) =>
    rule.draft.unit === "percent"
      ? rule
      : {
          ...rule,
          draft: {
            ...rule.draft,
            unit: currency,
            amount: amountInCurrency(rule.draft.amount, currency),
          },
        },
  );

const money = (amount: number, currency: string) =>
  new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    maximumFractionDigits: currencyExponent(currency),
    minimumFractionDigits: 0,
  }).format(amount);

/**
 * "$20 account credit", "20% off", "$50 cash", "20% for 12 mo", "5% back",
 * or "500 MB of storage".
 */
function shortReward(
  terms: ProgramTemplate["rules"][number]["terms"],
  kind: ProgramKind,
): string {
  if (terms.calculation === "fixed_quantity")
    return customRewardPhrase(terms.quantity ?? 0, terms.unit);
  const rate = terms.rateBps === null ? "" : `${terms.rateBps / 100}%`;
  if (terms.calculation === "percentage_discount") return `${rate} off`;
  const what = terms.benefitKind === "cash" ? "cash" : "account credit";
  if (terms.calculation === "percentage") {
    if (terms.durationMode === "fixed")
      return `${rate} for ${terms.durationMonths ?? 12} mo`;
    return kind === "loyalty" ? `${rate} back` : `${rate} ${what}`;
  }
  return `${money((terms.fixedAmountMinor ?? 0) / 100, "USD")} ${what}`;
}

/** The short name of each role, as the chips and the review write it. */
export const shortRole = {
  referrer: "Referrer",
  referee: "New customer",
  subject: "Member",
} as const;

/** The rewards of a template as short chips: "Referrer · $20 account credit". */
export const rewardChips = (
  template: Pick<ProgramTemplate, "kind" | "rules">,
) =>
  template.rules.map((rule) => ({
    key: `${rule.eventType}/${rule.beneficiaryRole}/${rule.name}`,
    who: shortRole[rule.beneficiaryRole],
    reward: shortReward(rule.terms, template.kind),
  }));

/** The look of a template's card, from its first rule's reward. */
export type TemplateAccent = "credit" | "discount" | "cash" | "share";

export function accentOf(
  template: Pick<ProgramTemplate, "rules">,
): TemplateAccent {
  const terms = template.rules[0]?.terms;
  if (!terms) return "credit";
  if (terms.calculation === "percentage_discount") return "discount";
  if (terms.calculation === "percentage") return "share";
  return terms.benefitKind === "cash" ? "cash" : "credit";
}

/** The order amount of the live example when the operator gives none. */
export const defaultOrderValue = 100;

/**
 * What one rule is worth on an order of `order`, in the major units of
 * `currency`, or `undefined` when its amounts are invalid. A percentage
 * reward counts the first payment only. A custom reward has no money value,
 * so callers leave it out.
 */
function rewardValue(draft: TermsDraft, order: number): number | undefined {
  // A blank field is not a zero reward: it has no value yet.
  const percent = draft.benefitKind === "discount" || draft.unit === "percent";
  const typed = percent ? draft.rate.trim() : draft.amount.trim();
  const value = Number(typed);
  if (!typed || !Number.isFinite(value) || value < 0) return undefined;
  return percent ? (order * value) / 100 : value;
}

export type RewardStrength = "low" | "good" | "generous";

/**
 * How attractive a reward is against the order value: its share of the
 * order. Most referral rewards are 5% to 25% of the first order.
 */
export function rewardStrength(
  draft: TermsDraft,
  order: number,
): { strength: RewardStrength; share: number } | undefined {
  const value =
    draft.enabled && draft.benefitKind !== "custom"
      ? rewardValue(draft, order)
      : undefined;
  if (value === undefined || order <= 0) return undefined;
  const share = value / order;
  return {
    share,
    strength: share < 0.05 ? "low" : share <= 0.25 ? "good" : "generous",
  };
}

/**
 * What the enabled rules cost on one referred customer's signup and first
 * order, or one member's order: "Each referred customer costs about $40 in
 * rewards, 40% of a $100 first order." The order is in `currency`, so a
 * fixed amount in another currency cannot be added: then there is no line.
 */
export function costLine(
  kind: ProgramKind,
  rules: RuleDraft[],
  currency: string,
  order: number,
): string | undefined {
  // A custom reward is a quantity of the product, not money.
  const enabled = rules.filter(
    (rule) => rule.draft.enabled && rule.draft.benefitKind !== "custom",
  );
  const otherCurrency = enabled.some(
    ({ draft }) =>
      draft.benefitKind !== "discount" &&
      draft.unit !== "percent" &&
      draft.unit !== currency,
  );
  const values = enabled.map((rule) => rewardValue(rule.draft, order));
  if (
    values.length === 0 ||
    otherCurrency ||
    values.some((value) => value === undefined)
  )
    return undefined;
  const total = values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const share = Math.round((total / order) * 100);
  return kind === "loyalty"
    ? `A ${money(order, currency)} order earns a member about ${money(total, currency)}, ${share}% of the order.`
    : `Each referred customer costs about ${money(total, currency)} in rewards, ${share}% of a ${money(order, currency)} first order.`;
}

/** A rule draft as a short chip: "Referrer · $20 account credit". */
export function draftChip(rule: RuleDraft, kind: ProgramKind) {
  const { draft } = rule;
  const rate = `${draft.rate}%`;
  const what = draft.benefitKind === "cash" ? "cash" : "account credit";
  const reward =
    draft.benefitKind === "custom"
      ? customText(draft)
      : draft.benefitKind === "discount"
        ? `${rate} off`
        : draft.unit === "percent"
          ? draft.durationMode === "fixed"
            ? `${rate} for ${draft.months} mo`
            : kind === "loyalty"
              ? `${rate} back`
              : `${rate} ${what}`
          : `${money(Number(draft.amount), draft.unit)} ${what}`;
  return { who: shortRole[rule.identity.beneficiaryRole], reward };
}

/** "500 MB of storage" of a custom draft, or its text while it is not valid. */
function customText(draft: TermsDraft) {
  const { quantity } = draftNumbers(draft);
  return quantity === undefined
    ? draft.quantity
    : customRewardPhrase(quantity, draft.customUnit);
}

/** What one rule gives on the example order, or `undefined` when invalid. */
function exampleReward(
  draft: TermsDraft,
  currency: string,
  exampleOrder: number,
): string | undefined {
  const rate = Number(draft.rate);
  const amount = Number(draft.amount);
  if (draft.benefitKind === "custom") {
    const { quantity, maxRewards } = draftNumbers(draft);
    if (!draft.customUnit || quantity === undefined) return undefined;
    // "up to 32 times: 16,000 MB of storage in all": the most one person earns.
    const total = maxRewards
      ? ` (${capText(maxRewards)}: ${quantityText(quantity * maxRewards, draft.customUnit)} in all)`
      : "";
    return `${quantityText(quantity, draft.customUnit)}${total}`;
  }
  if (draft.benefitKind === "discount")
    return Number.isFinite(rate)
      ? `${rate}% off (${money((exampleOrder * rate) / 100, currency)})`
      : undefined;
  const what = draft.benefitKind === "cash" ? "in cash" : "in account credit";
  if (draft.unit === "percent")
    return Number.isFinite(rate)
      ? `${money((exampleOrder * rate) / 100, currency)} ${what}`
      : undefined;
  return Number.isFinite(amount)
    ? `${money(amount, draft.unit)} ${what}`
    : undefined;
}

const repeats = (draft: TermsDraft) =>
  draft.durationMode === "fixed"
    ? `, and again on each purchase for ${draft.months} months`
    : draft.durationMode === "lifetime"
      ? ", and on every purchase after"
      : "";

/**
 * The rules played out on one example: "Ana refers Ben. Ben signs up and
 * pays $100: Ana gets $20 in account credit; Ben gets 20% off ($20)." Each line
 * names who gets what, so a change shows its effect at once.
 */
export function exampleLines(
  kind: ProgramKind,
  rules: RuleDraft[],
  currency: string,
  exampleOrder = defaultOrderValue,
) {
  const referrer = "Ana";
  const friend = kind === "loyalty" ? "Ana" : "Ben";
  const name = (role: Identity["beneficiaryRole"]) =>
    role === "referee" ? friend : referrer;
  const when = (eventType: string) =>
    eventType === "signup"
      ? "signs up"
      : eventType === "purchase"
        ? `pays ${money(exampleOrder, currency)}`
        : `sends ${eventType}`;
  // In the order things happen: the signup, then the purchase.
  const order = (eventType: string) =>
    eventType === "signup" ? 0 : eventType === "purchase" ? 1 : 2;
  const lines = [...rules]
    .sort((a, b) => order(a.identity.eventType) - order(b.identity.eventType))
    .filter((rule) => rule.draft.enabled)
    .map((rule) => {
      const reward = exampleReward(rule.draft, currency, exampleOrder);
      return reward === undefined
        ? undefined
        : {
            key: rule.key,
            text: `When ${friend} ${when(rule.identity.eventType)}, ${name(rule.identity.beneficiaryRole)} gets ${reward}${rule.identity.eventType === "purchase" ? repeats(rule.draft) : ""}.`,
          };
    })
    .filter((line) => line !== undefined);
  return {
    setup:
      kind === "loyalty"
        ? `${referrer} is a member.`
        : `${referrer} shares a referral link, and ${friend} joins through it.`,
    lines,
  };
}

/**
 * A rule draft as one sentence, as the Rules tab writes a saved rule: "When
 * a referred customer makes a purchase, the referrer earns $20 in account
 * credit, once per referred customer."
 */
export function draftSentence(kind: ProgramKind, rule: RuleDraft): string {
  const { identity, draft } = rule;
  const who =
    kind === "loyalty" ? "they" : roleLabels[identity.beneficiaryRole];
  const discount = draft.benefitKind === "discount";
  const verb = discount
    ? kind === "loyalty"
      ? "get"
      : "gets"
    : kind === "loyalty"
      ? "earn"
      : "earns";
  const how = draft.benefitKind === "cash" ? "in cash" : "in account credit";
  const { validityDays, maxRewards } = draftNumbers(draft);
  const reward =
    draft.benefitKind === "custom"
      ? `${customText(draft)}${validityPhrase(validityDays ?? null)}`
      : discount
        ? `${draft.rate}% off`
        : draft.unit === "percent"
          ? `${draft.rate}% of the order ${how}`
          : `${money(Number(draft.amount), draft.unit)} ${how}`;
  return `When ${eventSubject[kind]} ${eventLabel(identity.eventType)}, ${who} ${verb} ${reward}, ${durationPhrase(draft.durationMode, Number(draft.months), kind, discount)}${capPhrase(maxRewards)}.`;
}

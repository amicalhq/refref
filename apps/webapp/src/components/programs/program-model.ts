import type { ConsoleResponse } from "@refref/api-contracts/apps/v1";
import {
  currencyExponent,
  majorToMinor,
  maxCustomQuantity,
  maxRewardsCap,
  maxValidityDays,
  type BeneficiaryRole,
  type benefitKinds,
  type durationModes,
  type ProgramKind,
} from "@refref/types";
import {
  customRewardPhrase,
  formatCount,
  formatMinor,
} from "@refref/ui/lib/format";

export type Program = ConsoleResponse<"program.getById">;
export type BenefitRule = ConsoleResponse<"benefitRules.getByProgram">[number];
export type RewardTerms = ConsoleResponse<"benefitRules.terms">[number];
type CustomUnit = ConsoleResponse<"customUnits.getAll">[number];
/** The unit of a custom reward, as a draft and a template name it. */
export type UnitRef = Pick<CustomUnit, "key" | "name" | "namePlural">;
type BenefitKind = (typeof benefitKinds)[number];
type DurationMode = (typeof durationModes)[number];

export { programKindLabels as kindLabels } from "@refref/types";

/** The words of a role in a rule sentence. */
export const roleLabels: Record<BeneficiaryRole, string> = {
  referrer: "the referrer",
  referee: "the referred customer",
  subject: "the member",
};

/** Who the event happens to, by Program kind. */
export const eventSubject: Record<ProgramKind, string> = {
  referral: "a referred customer",
  loyalty: "a member",
};

export const builtInEventLabels: Record<string, string> = {
  signup: "signs up",
  purchase: "makes a purchase",
};

export const eventLabel = (type: string) =>
  builtInEventLabels[type] ?? `sends ${type}`;

/** The currencies offered for a fixed amount, plus the one in use. */
export const currencies = ["USD", "EUR", "GBP", "CAD", "AUD", "INR", "JPY"];

/** "2500", 2 → "25.00": exact, with no floating point. */
export function minorToMajor(minor: string, exponent: number): string {
  if (exponent === 0) return minor;
  const padded = minor.padStart(exponent + 1, "0");
  return `${padded.slice(0, -exponent)}.${padded.slice(-exponent)}`;
}

/**
 * An amount text in the decimals of `currency`, the same number: "20.00"
 * becomes "20" in JPY, and "20" becomes "20.00" in USD. A text that is not
 * a number stays as it is, for the operator to fix.
 */
export function amountInCurrency(amount: string, currency: string): string {
  const value = Number(amount);
  if (!amount.trim() || !Number.isFinite(value) || value < 0) return amount;
  const exponent = currencyExponent(currency);
  return minorToMajor(String(Math.round(value * 10 ** exponent)), exponent);
}

/** Basis points as a percent text: 1500 → "15", 1250 → "12.5". */
export const bpsToPercent = (bps: number) => String(bps / 100);

/** A percent text as basis points; undefined when it is not 0–100. */
function percentToBps(percent: string) {
  if (!/^\d+(\.\d{1,2})?$/.test(percent.trim())) return undefined;
  const bps = Math.round(Number(percent) * 100);
  return bps <= 10000 ? bps : undefined;
}

/**
 * The editable reward of a rule, as the sentence shows it. `unit` is
 * "percent" for a share of the order, or the currency of a fixed amount; a
 * discount is always a percent. A custom reward is `quantity` of
 * `customUnit`. A null `validityDays` lasts forever, and a
 * null `maxRewards` has no limit; otherwise each holds the typed text, which
 * can be empty while the operator types.
 */
export interface TermsDraft {
  benefitKind: BenefitKind;
  unit: string;
  amount: string;
  rate: string;
  quantity: string;
  customUnit: UnitRef | null;
  validityDays: string | null;
  maxRewards: string | null;
  durationMode: DurationMode;
  months: string;
  enabled: boolean;
}

/** The custom-reward and cap fields of a draft with neither. */
export const noCustomReward = {
  quantity: "100",
  customUnit: null,
  validityDays: null,
  maxRewards: null,
} as const satisfies Partial<TermsDraft>;

/** The draft text of an optional stored number: null stays null. */
export const optionalText = (value: number | null) =>
  value === null ? null : String(value);

export const defaultDraft = (role: BeneficiaryRole): TermsDraft => ({
  // The referred customer takes credit or a discount, not cash.
  benefitKind: role === "referee" ? "credit" : "cash",
  unit: "USD",
  amount: "10.00",
  rate: "10",
  ...noCustomReward,
  durationMode: "once",
  months: "12",
  enabled: true,
});

/** The draft of saved terms; a custom reward names its unit in `terms.unit`. */
export function draftFromTerms(terms: RewardTerms): TermsDraft {
  const fixed = terms.calculation === "fixed";
  const currency = terms.currency ?? "USD";
  return {
    benefitKind: terms.benefitKind,
    unit: fixed ? currency : "percent",
    amount:
      fixed && terms.fixedAmountMinor !== null
        ? minorToMajor(
            terms.fixedAmountMinor.toString(),
            terms.currencyExponent ?? currencyExponent(currency),
          )
        : "10.00",
    rate: terms.rateBps === null ? "10" : bpsToPercent(terms.rateBps),
    quantity: String(terms.quantity ?? 100),
    customUnit: terms.unit,
    validityDays: optionalText(terms.validityDays),
    maxRewards: optionalText(terms.maxRewardsPerBeneficiary),
    durationMode: terms.durationMode,
    months: String(terms.durationMonths ?? 12),
    enabled: terms.enabled,
  };
}

const calculationOf = (draft: TermsDraft) =>
  draft.benefitKind === "custom"
    ? "fixed_quantity"
    : draft.benefitKind === "discount"
      ? "percentage_discount"
      : draft.unit === "percent"
        ? "percentage"
        : "fixed";

/** A whole number from `min` to `max` in a text, or undefined. */
function wholeNumber(text: string, min: number, max: number) {
  if (!/^\d+$/.test(text.trim())) return undefined;
  const value = Number(text);
  return value >= min && value <= max ? value : undefined;
}

/** An optional whole number: null when the text is empty. */
const optionalWhole = (text: string | null, min: number, max: number) =>
  text === null ? null : wholeNumber(text, min, max);

/**
 * The numbers of a custom reward and of a cap in a draft, with the bounds of
 * the terms contract: a value, null for an optional field that is off, or
 * undefined when the text is not valid. The preview and the save read them
 * the same way.
 */
export const draftNumbers = (draft: TermsDraft) => ({
  quantity: wholeNumber(draft.quantity, 1, maxCustomQuantity),
  validityDays: optionalWhole(draft.validityDays, 1, maxValidityDays),
  maxRewards: optionalWhole(draft.maxRewards, 1, maxRewardsCap),
});

/**
 * The terms input of a draft, before validation; `problem` names a value
 * that is not a number in the expected form.
 */
export function termsInput(
  draft: TermsDraft,
  changeNote: string,
  carried?: Pick<RewardTerms, "roundingPolicy" | "refundPolicy">,
): { input: Record<string, unknown> } | { problem: string } {
  const calculation = calculationOf(draft);
  const { quantity, validityDays, maxRewards } = draftNumbers(draft);
  if (maxRewards === undefined)
    return {
      problem: `Enter the limit of rewards as a whole number from 1 to ${formatCount(maxRewardsCap)}.`,
    };
  const base = {
    benefitKind: draft.benefitKind,
    calculation,
    durationMode: draft.durationMode,
    ...(draft.durationMode === "fixed"
      ? { durationMonths: Number(draft.months) }
      : {}),
    enabled: draft.enabled,
    ...(maxRewards !== null && { maxRewardsPerBeneficiary: maxRewards }),
    changeNote,
    // A new version keeps the policies of the one it replaces.
    ...(carried && {
      roundingPolicy: carried.roundingPolicy,
      refundPolicy: carried.refundPolicy,
    }),
  };
  if (calculation === "fixed_quantity") {
    if (quantity === undefined)
      return {
        problem: `Enter the quantity as a whole number from 1 to ${formatCount(maxCustomQuantity)}.`,
      };
    if (!draft.customUnit)
      return { problem: "Pick the unit of the custom reward, or create one." };
    if (validityDays === undefined)
      return {
        problem: `Enter how many days the reward lasts, from 1 to ${maxValidityDays}.`,
      };
    return {
      input: {
        ...base,
        quantity,
        unitKey: draft.customUnit.key,
        ...(validityDays !== null && { validityDays }),
      },
    };
  }
  if (calculation === "fixed") {
    const exponent = currencyExponent(draft.unit);
    const minor = majorToMinor(draft.amount, exponent);
    if (minor === undefined)
      return {
        problem:
          exponent === 0
            ? `Enter the ${draft.unit} amount as a whole number.`
            : `Enter the ${draft.unit} amount with at most ${exponent} decimals.`,
      };
    return {
      input: {
        ...base,
        fixedAmountMinor: minor,
        currency: draft.unit,
        currencyExponent: exponent,
      },
    };
  }
  const rateBps = percentToBps(draft.rate);
  if (rateBps === undefined)
    return {
      problem: "Enter a percent from 0 to 100, with at most 2 decimals.",
    };
  return { input: { ...base, rateBps } };
}

/** ", lasting 365 days" of a custom reward that expires, else "". */
export const validityPhrase = (days: number | null) =>
  days === null ? "" : `, lasting ${days} ${days === 1 ? "day" : "days"}`;

/** "up to 32 times": the cap of a rule. */
export const capText = (max: number) =>
  `up to ${formatCount(max)} ${max === 1 ? "time" : "times"}`;

/** ", up to 32 times" when a rule has a cap, else "". */
export const capPhrase = (max: number | null | undefined) =>
  max == null ? "" : `, ${capText(max)}`;

/**
 * "10% of the order in cash", "$25.00 in account credit", "20% off", or
 * "500 MB of storage" with the custom unit `unit`.
 */
function rewardPhrase(
  terms: Pick<
    RewardTerms,
    | "benefitKind"
    | "calculation"
    | "rateBps"
    | "fixedAmountMinor"
    | "currency"
    | "currencyExponent"
    | "quantity"
    | "validityDays"
    | "unit"
  >,
): string {
  const rate = terms.rateBps === null ? "-" : bpsToPercent(terms.rateBps);
  if (terms.calculation === "fixed_quantity")
    return `${customRewardPhrase(terms.quantity ?? 0, terms.unit)}${validityPhrase(terms.validityDays)}`;
  if (terms.calculation === "percentage_discount") return `${rate}% off`;
  const how = terms.benefitKind === "cash" ? "in cash" : "in account credit";
  if (terms.calculation === "percentage") return `${rate}% of the order ${how}`;
  const amount =
    terms.fixedAmountMinor !== null && terms.currency
      ? formatMinor(
          terms.fixedAmountMinor,
          terms.currency,
          terms.currencyExponent ?? 2,
        )
      : "-";
  return `${amount} ${how}`;
}

/**
 * "once per referred customer", "on each purchase for 12 months". A discount
 * is earned once and its duration is how long the code lasts: "on one
 * payment", "for 3 months", "on every payment".
 */
export function durationPhrase(
  mode: DurationMode,
  months: number | null,
  kind: ProgramKind,
  discount = false,
): string {
  if (discount)
    return mode === "fixed"
      ? `for ${months ?? "-"} months`
      : mode === "lifetime"
        ? "on every payment"
        : "on one payment";
  if (mode === "fixed") return `on each purchase for ${months ?? "-"} months`;
  if (mode === "lifetime") return "on every purchase";
  return kind === "loyalty" ? "once per member" : "once per referred customer";
}

/** The whole rule as one plain sentence, for summaries and history. */
export function ruleSentence(
  rule: Pick<BenefitRule, "eventType" | "beneficiaryRole">,
  terms: RewardTerms,
  kind: ProgramKind,
): string {
  const who = kind === "loyalty" ? "they" : roleLabels[rule.beneficiaryRole];
  const verb =
    terms.calculation === "percentage_discount"
      ? kind === "loyalty"
        ? "get"
        : "gets"
      : kind === "loyalty"
        ? "earn"
        : "earns";
  return `When ${eventSubject[kind]} ${eventLabel(rule.eventType)}, ${who} ${verb} ${rewardPhrase(terms)}, ${durationPhrase(terms.durationMode, terms.durationMonths, kind, terms.benefitKind === "discount")}${capPhrase(terms.maxRewardsPerBeneficiary)}.`;
}

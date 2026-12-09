import { halfUp } from "@refref/types";

/** Calendar months in UTC, preserving the original time and clamping month-end. */
export function addUtcMonthsClamped(anchor: Date, months: number): Date {
  if (
    !Number.isFinite(anchor.getTime()) ||
    !Number.isSafeInteger(months) ||
    months < 0 ||
    months > 1200
  )
    throw new RangeError(
      "Calendar duration requires a valid date and 0–1200 months.",
    );
  const end = new Date(anchor);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + months);
  const nextMonth = new Date(end);
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  nextMonth.setUTCDate(0);
  end.setUTCDate(Math.min(day, nextMonth.getUTCDate()));
  if (!Number.isFinite(end.getTime()))
    throw new RangeError("Calendar duration exceeds the supported date range.");
  return end;
}

/**
 * The `typedBenefitSnapshot` of a custom Reward: its quantity and the unit of
 * its terms at earning. check_earned_reward keeps this shape.
 */
export type CustomRewardSnapshot = {
  kind: "fixed_quantity";
  quantity: number;
  validityDays: number | null;
  customUnitId: string;
  unitKey: string;
  unitName: string;
  unitNamePlural: string;
};
export type CalculationTerms = {
  calculation: string;
  fixedAmountMinor: bigint | null;
  currency: string | null;
  currencyExponent: number | null;
  rateBps: number | null;
  quantity: number | null;
  validityDays: number | null;
};
type CalculationPurchase = {
  commissionableAmountMinor: bigint;
  currency: string;
  currencyExponent: number;
};
type CalculatedBenefit =
  | {
      supported: true;
      amountMinor: bigint;
      currency: string;
      currencyExponent: number;
      typedBenefitSnapshot?: never;
    }
  | {
      supported: true;
      typedBenefitSnapshot:
        | { kind: "percentage_discount"; rateBps: number }
        // Earning adds the unit of the terms.
        | {
            kind: "fixed_quantity";
            quantity: number;
            validityDays: number | null;
          };
      amountMinor?: never;
      currency?: never;
      currencyExponent?: never;
    }
  | { supported: false; reason: string };

/** Qualification, duration and claims are checked separately; a rounded zero remains supported. */
export function calculateBenefit(
  terms: CalculationTerms,
  purchase?: CalculationPurchase,
): CalculatedBenefit {
  if (terms.calculation === "fixed") {
    if (
      terms.fixedAmountMinor === null ||
      terms.fixedAmountMinor < 0n ||
      !terms.currency ||
      terms.currencyExponent === null
    )
      return { supported: false, reason: "unsupported_fixed_terms" };
    if (
      purchase &&
      (purchase.currency !== terms.currency ||
        purchase.currencyExponent !== terms.currencyExponent)
    )
      return { supported: false, reason: "incompatible_currency" };
    return {
      supported: true,
      amountMinor: terms.fixedAmountMinor,
      currency: terms.currency,
      currencyExponent: terms.currencyExponent,
    };
  }
  if (terms.calculation === "fixed_quantity") {
    if (
      terms.quantity === null ||
      !Number.isSafeInteger(terms.quantity) ||
      terms.quantity < 1
    )
      return { supported: false, reason: "unsupported_quantity" };
    return {
      supported: true,
      typedBenefitSnapshot: {
        kind: "fixed_quantity",
        quantity: terms.quantity,
        validityDays: terms.validityDays,
      },
    };
  }
  if (
    terms.calculation !== "percentage" &&
    terms.calculation !== "percentage_discount"
  )
    return { supported: false, reason: "unsupported_calculation" };
  if (
    terms.rateBps === null ||
    !Number.isInteger(terms.rateBps) ||
    terms.rateBps < 0 ||
    terms.rateBps > 10000
  )
    return { supported: false, reason: "unsupported_rate" };
  if (terms.calculation === "percentage_discount")
    return {
      supported: true,
      typedBenefitSnapshot: {
        kind: "percentage_discount",
        rateBps: terms.rateBps,
      },
    };
  if (!purchase) return { supported: false, reason: "purchase_required" };
  if (purchase.commissionableAmountMinor < 0n)
    return { supported: false, reason: "invalid_purchase_base" };
  return {
    supported: true,
    amountMinor: halfUp(
      purchase.commissionableAmountMinor * BigInt(terms.rateBps),
      10000n,
    ),
    currency: purchase.currency,
    currencyExponent: purchase.currencyExponent,
  };
}

/**
 * An amount in minor units as money, for example 24000n USD (2) → "$240.00"
 * in en-US. The symbol tells currencies apart: a bare "$" is only the
 * currency of the locale, so CAD reads "CA$" and a total such as
 * "$240.00 + CA$90.00" never looks like one currency.
 */
export function formatMinor(
  amount: bigint,
  currency: string,
  exponent: number,
): string {
  const value = Number(amount) / 10 ** exponent;
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    currencyDisplay: "symbol",
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
  }).format(value);
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

/** A past date as "2 hours ago", "yesterday", or "3 days ago". */
export function formatAgo(date: Date, now = new Date()): string {
  const minutes = Math.round((date.getTime() - now.getTime()) / 60000);
  if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return relative.format(hours, "hour");
  return relative.format(Math.round(hours / 24), "day");
}

/** A date as "Sep 30". */
export const formatDay = (date: Date): string =>
  date.toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** One money amount in minor units. */
export interface Money {
  amount: bigint;
  currency: string;
  exponent: number;
}

/**
 * Sums amounts by currency. Amounts of different currencies are never added
 * together.
 */
export function sumByCurrency(items: Money[]): Money[] {
  const totals = new Map<string, Money>();
  for (const item of items) {
    const total = totals.get(item.currency);
    totals.set(item.currency, {
      currency: item.currency,
      exponent: item.exponent,
      amount: (total?.amount ?? 0n) + item.amount,
    });
  }
  return [...totals.values()];
}

/**
 * The total of the main currency: the one with the largest total. A chart,
 * a bar, or a ranking that needs one number per item uses it, so ¥10,000
 * never outranks $500.
 */
export function mainCurrencyTotal(items: Money[]): Money | undefined {
  const [first] = sumByCurrency(items).sort((a, b) =>
    b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0,
  );
  return first;
}

/** Money totals as text, one per currency: "$240.00 + €90.00"; "-" for none. */
export const formatTotals = (totals: Money[]): string =>
  totals.length === 0
    ? "-"
    : totals
        .map((total) =>
          formatMinor(total.amount, total.currency, total.exponent),
        )
        .join(" + ");

/**
 * A rate as a percent. Fewer events than `minSample` give "-": a rate from a
 * small sample misleads more than it helps.
 */
export function formatRate(
  numerator: number,
  denominator: number,
  minSample = 20,
): string {
  if (denominator < minSample || denominator === 0) return "-";
  const value = (numerator / denominator) * 100;
  return `${denominator >= 10000 ? value.toFixed(1) : Math.round(value)}%`;
}

/** Basis points as a percent: 1500 → "15%", 1250 → "12.5%". */
export const percent = (bps: number): string => `${bps / 100}%`;

/** A count with thousands separators. */
export const formatCount = (value: number): string =>
  new Intl.NumberFormat().format(value);

/** A quantity of a custom unit, as people read it: "1 seat", "500 MB of storage". */
export function quantityText(
  quantity: number,
  unit: { name: string; namePlural: string },
): string {
  return `${formatCount(quantity)} ${quantity === 1 ? unit.name : unit.namePlural}`;
}

/** `quantityText`, or "500 of a custom unit" while the unit is not known. */
export const customRewardPhrase = (
  quantity: number,
  unit: { name: string; namePlural: string } | null | undefined,
) =>
  unit
    ? quantityText(quantity, unit)
    : `${formatCount(quantity)} of a custom unit`;

/** The exact timestamp, for tooltips. */
export const formatTimestamp = (date: Date): string =>
  date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

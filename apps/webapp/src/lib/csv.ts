import { sumByCurrency, type Money } from "@refref/ui/lib/format";

/**
 * One CSV cell. The Console's "-" for an unknown value is an empty cell. A
 * text that a spreadsheet would run as a formula (it starts with =, +, -,
 * or @, and is not a number) gets a leading quote; a number stays a number.
 */
function cell(value: string | number): string {
  const text = value === "-" ? "" : String(value);
  const safe =
    typeof value === "string" && /^[=+\-@\t\r]/.test(text) && !isFinite(+text)
      ? `'${text}`
      : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Rows as CSV text: the first row is the header. */
export const toCsv = (rows: (string | number)[][]): string =>
  rows.map((row) => row.map(cell).join(",")).join("\r\n");

/** An amount in minor units as an exact decimal: 24000n (2) → "240.00". */
function decimal({ amount, exponent }: Money): string {
  const digits = (amount < 0n ? -amount : amount)
    .toString()
    .padStart(exponent + 1, "0");
  const whole = digits.slice(0, digits.length - exponent);
  const fraction = exponent > 0 ? `.${digits.slice(-exponent)}` : "";
  return `${amount < 0n ? "-" : ""}${whole}${fraction}`;
}

/**
 * Money totals for a CSV cell, one per currency: "USD 240.00; EUR -0.50".
 * Amounts of different currencies are never added. The code comes first,
 * so a negative total does not start the cell with "-", which a
 * spreadsheet would read as a formula.
 */
export const csvMoney = (items: Money[]): string =>
  sumByCurrency(items)
    .map((total) => `${total.currency} ${decimal(total)}`)
    .join("; ");

/** Saves `rows` as a CSV file in the browser. */
export function downloadCsv(filename: string, rows: (string | number)[][]) {
  // The byte order mark makes spreadsheets read the file as UTF-8.
  const blob = new Blob([`\uFEFF${toCsv(rows)}`], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

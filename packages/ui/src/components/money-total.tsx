import { cn } from "@refref/ui/lib/utils";
import { formatTotals, sumByCurrency, type Money } from "@refref/ui/lib/format";

/**
 * A sum of money amounts, one total for each currency
 * ("$240.00 + €90.00"). Amounts of different currencies are never added.
 */
export function MoneyTotal({
  items,
  className,
}: {
  items: Money[];
  className?: string;
}) {
  return (
    <span className={cn("tabular-nums", className)}>
      {formatTotals(sumByCurrency(items))}
    </span>
  );
}

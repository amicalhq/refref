import type { ReactNode } from "react";
import { cn } from "@refref/ui/lib/utils";
import { AreaSparkline } from "@refref/ui/components/area-sparkline";

/** One stat of a KPI strip. */
export interface KpiItem {
  id: string;
  label: ReactNode;
  /** A short context line under the label, for example "Last 30 days". */
  hint?: ReactNode;
  icon?: ReactNode;
  /** The tint of the icon tile and the trend line: a chart token. */
  accent?: "chart-1" | "chart-2" | "chart-3" | "chart-4";
  value: ReactNode;
  /** The change as a fraction (0.18 = +18%); undefined hides it. */
  change?: number;
  /** A fall is good (refunds). */
  invertChange?: boolean;
  /**
   * A line under the value instead of the change, for a stat that has no
   * period to compare (for example "2 purchased" on a profile).
   */
  detail?: ReactNode;
  trend?: number[];
}

const accentText = {
  "chart-1": "text-chart-1",
  "chart-2": "text-chart-2",
  "chart-3": "text-chart-3",
  "chart-4": "text-chart-4",
} as const;

const accentTile = {
  "chart-1": "bg-chart-1/15 text-chart-1",
  "chart-2": "bg-chart-2/15 text-chart-2",
  "chart-3": "bg-chart-3/15 text-chart-3",
  "chart-4": "bg-chart-4/15 text-chart-4",
} as const;

/**
 * Stats as one joined strip:
 * one frame, one cell for each stat with an icon tile, label, value with
 * the change as inline text, and a filled trend line.
 */
export function KpiStrip({
  items,
  compare = true,
  className,
}: {
  items: KpiItem[];
  /** False hides the change line, for example when comparison is off. */
  compare?: boolean;
  className?: string;
}) {
  // "No comparison yet" helps only next to stats that have one; a strip
  // with no comparison at all shows no change line.
  const anyChange = items.some((item) => item.change !== undefined);
  return (
    <div
      data-slot="kpi-strip"
      className={cn(
        "bg-frame grid gap-1 rounded-xl border p-1 sm:grid-cols-2 xl:grid-cols-4",
        className,
      )}
    >
      {items.map((item) => {
        const accent = item.accent ?? "chart-1";
        const good =
          item.change === undefined
            ? undefined
            : item.invertChange
              ? item.change < 0
              : item.change > 0;
        return (
          <div
            key={item.id}
            className="bg-card flex flex-col gap-3 rounded-lg border p-4 shadow-xs"
          >
            <div className="flex items-center gap-2.5">
              {item.icon && (
                <span
                  className={cn(
                    "grid size-8 shrink-0 place-items-center rounded-lg [&_svg]:size-4",
                    accentTile[accent],
                  )}
                >
                  {item.icon}
                </span>
              )}
              <div className="min-w-0 leading-tight">
                <div className="truncate text-[13px] font-medium">
                  {item.label}
                </div>
                {item.hint && (
                  <div className="text-muted-foreground truncate text-[11px]">
                    {item.hint}
                  </div>
                )}
              </div>
            </div>
            <div className="mt-auto flex items-end justify-between gap-2">
              <div className="min-w-0">
                <div className="font-heading truncate text-[26px] leading-none font-semibold tabular-nums">
                  {item.value}
                </div>
                <div className="mt-1.5 h-4 text-[12px] tabular-nums">
                  {item.detail !== undefined ? (
                    <span className="text-muted-foreground">{item.detail}</span>
                  ) : !compare || !anyChange ? null : item.change !==
                    undefined ? (
                    <span
                      className={
                        good ? "text-success" : "text-muted-foreground"
                      }
                    >
                      {item.change >= 0 ? "+" : "−"}
                      {Math.abs(Math.round(item.change * 100))}%{" "}
                      <span className="text-muted-foreground">vs previous</span>
                    </span>
                  ) : (
                    <span className="text-muted-foreground">
                      No comparison yet
                    </span>
                  )}
                </div>
              </div>
              {item.trend && (
                <AreaSparkline
                  values={item.trend}
                  className={cn("shrink-0", accentText[accent])}
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

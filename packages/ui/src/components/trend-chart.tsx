import { cn } from "@refref/ui/lib/utils";

/** One series of a trend chart: a value for each day, oldest first. */
export interface TrendSeries {
  id: string;
  label: string;
  values: number[];
  /** A chart token. */
  color: "chart-1" | "chart-2" | "chart-3" | "chart-4";
}

const stroke = {
  "chart-1": "var(--chart-1)",
  "chart-2": "var(--chart-2)",
  "chart-3": "var(--chart-3)",
  "chart-4": "var(--chart-4)",
} as const;

/**
 * A light chart that compares a few daily series as lines on one scale,
 * with a legend. Lines suit comparing the shape of two series; for one
 * value per bucket on its own, use MetricChart's bars. No chart library, so
 * it costs no bundle weight.
 */
export function TrendChart({
  series,
  startLabel,
  endLabel,
  className,
}: {
  series: TrendSeries[];
  startLabel?: string;
  endLabel?: string;
  className?: string;
}) {
  const width = 600;
  const height = 120;
  const length = Math.max(...series.map((s) => s.values.length), 2);
  const peak = Math.max(0, ...series.flatMap((s) => s.values));
  // The scale needs a positive top; an all-zero chart draws flat lines.
  const max = Math.max(1, peak);
  const toPoints = (values: number[]) =>
    values.map(
      (value, index) =>
        `${((index / (length - 1)) * width).toFixed(1)},${(
          height -
          4 -
          (value / max) * (height - 12)
        ).toFixed(1)}`,
    );
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div className="text-muted-foreground flex flex-wrap items-center gap-4 text-[11px]">
        {series.map((s) => (
          <span key={s.id} className="flex items-center gap-1.5">
            <span
              className="size-2 rounded-full"
              style={{ background: stroke[s.color] }}
            />
            {s.label}
            <span className="text-foreground font-medium tabular-nums">
              {s.values.reduce((sum, v) => sum + v, 0)}
            </span>
          </span>
        ))}
        <span className="ml-auto">
          {peak > 0 ? `Peak ${peak} a day` : "No activity in this period"}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="h-28 w-full"
        aria-hidden
      >
        {[0.25, 0.5, 0.75].map((fraction) => (
          <line
            key={fraction}
            x1="0"
            x2={width}
            y1={height * fraction}
            y2={height * fraction}
            stroke="var(--border)"
            strokeDasharray="3 4"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {series.map((s) => {
          const points = toPoints(s.values);
          const color = stroke[s.color];
          return (
            <g key={s.id}>
              <polyline
                points={points.join(" ")}
                fill="none"
                stroke={color}
                strokeWidth={1.75}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          );
        })}
      </svg>
      {(startLabel || endLabel) && (
        <div className="text-muted-foreground flex justify-between text-[10px]">
          <span>{startLabel}</span>
          <span>{endLabel}</span>
        </div>
      )}
    </div>
  );
}

import type { ReactNode } from "react";
import { cn } from "@refref/ui/lib/utils";

/** One slice of a donut chart. */
export interface DonutSlice {
  id: string;
  label: ReactNode;
  value: number;
  /** Shown in the legend instead of the raw value, for example money. */
  display?: ReactNode;
}

// Adjacent slices get colours far apart (indigo, green, violet, zinc).
const sliceColors = [
  "var(--chart-1)",
  "var(--chart-3)",
  "var(--chart-2)",
  "var(--chart-4)",
  "var(--chart-5)",
];

/**
 * A donut with a legend that lists each slice's value and share. Uses the
 * chart tokens.
 */
export function DonutChart({
  slices,
  total,
  centerLabel,
  className,
}: {
  slices: DonutSlice[];
  /** The text in the middle; the sum of the values by default. */
  total?: ReactNode;
  centerLabel?: ReactNode;
  className?: string;
}) {
  const sum = slices.reduce((acc, slice) => acc + slice.value, 0);
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  return (
    <div className={cn("flex items-center gap-5", className)}>
      <div className="relative size-28 shrink-0">
        <svg viewBox="0 0 100 100" className="size-28 -rotate-90" aria-hidden>
          <circle
            cx="50"
            cy="50"
            r={radius}
            fill="none"
            stroke="var(--muted)"
            strokeWidth="10"
          />
          {sum > 0 &&
            slices.map((slice, index) => {
              const length = (slice.value / sum) * circumference;
              const gap = slices.length > 1 ? 1.5 : 0;
              const dash = `${Math.max(length - gap, 0)} ${circumference}`;
              const node = (
                <circle
                  key={slice.id}
                  cx="50"
                  cy="50"
                  r={radius}
                  fill="none"
                  stroke={sliceColors[index % sliceColors.length]}
                  strokeWidth="10"
                  strokeDasharray={dash}
                  strokeDashoffset={-offset}
                  strokeLinecap="butt"
                />
              );
              offset += length;
              return node;
            })}
        </svg>
        <div className="absolute inset-0 grid place-items-center text-center leading-tight">
          <div>
            {centerLabel && (
              <div className="text-muted-foreground text-[10px]">
                {centerLabel}
              </div>
            )}
            <div className="font-heading text-lg font-semibold tabular-nums">
              {total ?? sum}
            </div>
          </div>
        </div>
      </div>
      <ul className="min-w-0 flex-1 divide-y text-[13px]">
        {slices.map((slice, index) => (
          <li key={slice.id} className="flex items-center gap-2 py-1.5">
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ background: sliceColors[index % sliceColors.length] }}
            />
            <span className="min-w-0 flex-1 truncate">{slice.label}</span>
            <span className="font-medium tabular-nums">
              {slice.display ?? slice.value}
            </span>
            <span className="text-muted-foreground w-10 text-right text-[11px] tabular-nums">
              {sum > 0 ? `${Math.round((slice.value / sum) * 100)}%` : "-"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

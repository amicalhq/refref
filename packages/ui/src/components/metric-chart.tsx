import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { cn } from "@refref/ui/lib/utils";

const stroke = {
  "chart-1": "var(--chart-1)",
  "chart-2": "var(--chart-2)",
  "chart-3": "var(--chart-3)",
  "chart-4": "var(--chart-4)",
} as const;

/** A round step for an axis: 1, 2, or 5 times a power of ten. */
function niceStep(raw: number) {
  if (raw <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const scaled = raw / power;
  return (scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10) * power;
}

/** The runs of known values: a null (not loaded) value breaks the line. */
function runs(values: (number | null)[]) {
  const result: { index: number; value: number }[][] = [];
  let current: { index: number; value: number }[] = [];
  values.forEach((value, index) => {
    if (value === null) {
      if (current.length > 0) result.push(current);
      current = [];
    } else current.push({ index, value });
  });
  if (current.length > 0) result.push(current);
  return result;
}

/**
 * One metric over time, the main chart of a report. `kind` picks the mark:
 * "bar" (the default) for a count or an amount per bucket, such as signups
 * or revenue per day, and "line" for a running level, such as a cumulative
 * total. An optional dashed line shows the previous period on the same
 * buckets. It has a y axis, and a readout of the bucket under the pointer or the
 * keyboard focus (arrow keys). A null value means the data does not cover
 * that bucket; the line breaks there instead of falling to zero. A
 * visually hidden table carries every value for screen readers.
 */
export function MetricChart({
  label,
  values,
  previous,
  labels,
  format,
  axisFormat = format,
  total,
  previousLabel = "Previous period",
  previousTotal,
  color = "chart-1",
  kind = "bar",
  className,
}: {
  /** The metric name, for the legend and screen readers. */
  label: string;
  /** One value per bucket, oldest first; null when not loaded. */
  values: (number | null)[];
  /** The previous period on the same buckets. */
  previous?: (number | null)[];
  /** One label per bucket, for example "Sep 12" or "Sep 12 – Sep 18". */
  labels: string[];
  format: (value: number) => string;
  axisFormat?: (value: number) => string;
  /** The total of the period for the legend, already formatted. */
  total?: string;
  previousLabel?: string;
  previousTotal?: string;
  color?: keyof typeof stroke;
  /** "bar" for values per bucket; "line" for a running level. */
  kind?: "bar" | "line";
  className?: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const width = 600;
  const height = 200;
  const count = Math.max(values.length, 2);
  const known = [...values, ...(previous ?? [])].filter(
    (value): value is number => value !== null,
  );
  const step = niceStep(Math.max(0, ...known) / 4);
  const top = Math.max(step, Math.ceil(Math.max(0, ...known) / step) * step);
  const ticks = Array.from(
    { length: Math.round(top / step) + 1 },
    (_, index) => index * step,
  ).reverse();
  // Bars sit in equal bands with the point at the band centre; a line runs
  // from the first bucket to the last.
  const band = width / values.length;
  const x = (index: number) =>
    kind === "bar" ? (index + 0.5) * band : (index / (count - 1)) * width;
  const y = (value: number) => height - (value / top) * height;
  const line = (run: { index: number; value: number }[]) =>
    run.map((point) => `${x(point.index)},${y(point.value)}`).join(" ");
  const lineColor = stroke[color];

  const move = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const fraction = (event.clientX - box.left) / box.width;
    const index =
      kind === "bar"
        ? Math.floor(fraction * values.length)
        : Math.round(fraction * (count - 1));
    setActive(Math.min(values.length - 1, Math.max(0, index)));
  };
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = values.length - 1;
    const next =
      event.key === "ArrowLeft"
        ? Math.max(0, (active ?? last) - 1)
        : event.key === "ArrowRight"
          ? Math.min(last, (active ?? last) + 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
  };
  const readout = (index: number) => {
    const value = values[index] ?? null;
    const before = previous?.[index] ?? null;
    return {
      label: labels[index] ?? "",
      value: value === null ? "Not loaded" : format(value),
      previous:
        previous === undefined
          ? undefined
          : before === null
            ? "Not loaded"
            : format(before),
      top: value === null ? undefined : (y(value) / height) * 100,
      left: (x(index) / width) * 100,
    };
  };
  const current = active === null ? undefined : readout(active);

  return (
    <figure className={cn("flex flex-col gap-3", className)}>
      <figcaption className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
        <span className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={
              kind === "bar" ? "size-2 rounded-[2px]" : "h-0.5 w-3 rounded-full"
            }
            style={{ background: lineColor }}
          />
          {label}
          {total && (
            <span className="text-foreground font-medium tabular-nums">
              {total}
            </span>
          )}
        </span>
        {previous && (
          <span className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="w-3 border-t border-dashed border-current"
            />
            {previousLabel}
            {previousTotal && (
              <span className="text-foreground font-medium tabular-nums">
                {previousTotal}
              </span>
            )}
          </span>
        )}
      </figcaption>

      <div className="grid grid-cols-[auto_1fr] gap-x-2">
        <div
          aria-hidden
          className="text-muted-foreground flex h-56 flex-col justify-between text-right text-[10px] tabular-nums"
        >
          {ticks.map((tick) => (
            <span key={tick} className="-my-1.5 leading-3">
              {axisFormat(tick)}
            </span>
          ))}
        </div>
        <div
          role="group"
          tabIndex={0}
          aria-label={`${label}. Use the arrow keys to read each value.`}
          className="focus-visible:ring-ring/50 relative h-56 rounded-sm outline-none focus-visible:ring-2"
          onPointerMove={move}
          onPointerLeave={() => setActive(null)}
          onFocus={() => setActive(values.length - 1)}
          onBlur={() => setActive(null)}
          onKeyDown={key}
        >
          <svg
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            className="absolute inset-0 size-full overflow-visible"
            aria-hidden
          >
            {ticks.map((tick) => (
              <line
                key={tick}
                x1="0"
                x2={width}
                y1={y(tick)}
                y2={y(tick)}
                stroke="var(--border)"
                strokeDasharray={tick === 0 ? undefined : "2 4"}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {kind === "bar"
              ? values.map((value, index) =>
                  value === null ? null : (
                    <rect
                      key={index}
                      x={x(index) - (band * 0.62) / 2}
                      width={band * 0.62}
                      y={y(value)}
                      height={Math.max(height - y(value), value > 0 ? 1 : 0)}
                      rx={Math.min(2, band * 0.15)}
                      fill={lineColor}
                      fillOpacity={
                        active === null || active === index ? 0.9 : 0.45
                      }
                    />
                  ),
                )
              : runs(values).map((run) => (
                  <polyline
                    key={`c-${run[0]?.index ?? 0}`}
                    points={line(run)}
                    fill="none"
                    stroke={lineColor}
                    strokeWidth={1.75}
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
            {previous &&
              runs(previous).map((run) => (
                <polyline
                  key={`p-${run[0]?.index ?? 0}`}
                  points={line(run)}
                  fill="none"
                  stroke="var(--muted-foreground)"
                  strokeOpacity={0.7}
                  strokeWidth={1.25}
                  strokeDasharray="4 4"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
          </svg>
          {current && (
            <>
              {kind === "line" && (
                <div
                  aria-hidden
                  className="bg-foreground/20 pointer-events-none absolute inset-y-0 w-px"
                  style={{ left: `${current.left}%` }}
                />
              )}
              {kind === "line" && current.top !== undefined && (
                <div
                  aria-hidden
                  className="border-background pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
                  style={{
                    left: `${current.left}%`,
                    top: `${current.top}%`,
                    background: lineColor,
                  }}
                />
              )}
              <div
                aria-hidden
                className={cn(
                  "bg-popover text-popover-foreground pointer-events-none absolute top-1 z-10 min-w-36 rounded-md border px-2.5 py-1.5 text-[11px] shadow-md",
                  current.left > 66 ? "-translate-x-[calc(100%+8px)]" : "ml-2",
                )}
                style={{ left: `${current.left}%` }}
              >
                <div className="text-muted-foreground">{current.label}</div>
                <div className="flex items-center justify-between gap-3">
                  <span>{label}</span>
                  <span className="font-medium tabular-nums">
                    {current.value}
                  </span>
                </div>
                {current.previous !== undefined && (
                  <div className="text-muted-foreground flex items-center justify-between gap-3">
                    <span>{previousLabel}</span>
                    <span className="tabular-nums">{current.previous}</span>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
        <div />
        <div
          aria-hidden
          className="text-muted-foreground mt-1.5 flex justify-between text-[10px]"
        >
          <span>{labels[0]}</span>
          {labels.length > 2 && (
            <span>{labels[Math.floor(labels.length / 2)]}</span>
          )}
          <span>{labels.at(-1)}</span>
        </div>
      </div>

      <div aria-live="polite" className="sr-only">
        {current &&
          `${current.label}: ${current.value}${current.previous === undefined ? "" : `, ${previousLabel} ${current.previous}`}`}
      </div>
      {/* A table ignores the 1px width of sr-only, so a wrapper hides it. */}
      <div className="sr-only">
        <table>
          <caption>{label}</caption>
          <thead>
            <tr>
              <th scope="col">Period</th>
              <th scope="col">{label}</th>
              {previous && <th scope="col">{previousLabel}</th>}
            </tr>
          </thead>
          <tbody>
            {labels.map((bucket, index) => {
              const row = readout(index);
              return (
                <tr key={bucket}>
                  <th scope="row">{bucket}</th>
                  <td>{row.value}</td>
                  {previous && <td>{row.previous}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

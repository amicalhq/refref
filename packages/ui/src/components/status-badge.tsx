import type { ReactNode } from "react";
import { cn } from "@refref/ui/lib/utils";

/**
 * A status colour carries a judgement and nothing else. `neutral` is a
 * state without a judgement, for example "Signed up"; `muted` is a state
 * that has not started or that ended without harm.
 */
export type StatusTone =
  "success" | "warning" | "danger" | "info" | "neutral" | "muted";

/**
 * The stage of a status, drawn as its icon, so two statuses of one tone still
 * read apart and the stage reads without colour: not started, waiting on
 * someone, moving, done, paused, stopped, failed, or a severity level.
 */
export type StatusShape =
  | "planned"
  | "waiting"
  | "progress"
  | "done"
  | "paused"
  | "stopped"
  | "failed"
  | "level-1"
  | "level-2"
  | "level-3";

export const statusTones: readonly StatusTone[] = [
  "success",
  "warning",
  "danger",
  "info",
  "neutral",
  "muted",
];

export const statusShapes: readonly StatusShape[] = [
  "planned",
  "waiting",
  "progress",
  "done",
  "paused",
  "stopped",
  "failed",
  "level-1",
  "level-2",
  "level-3",
];

const softClass: Record<StatusTone, string> = {
  success: "border-success/20 bg-success-soft text-success",
  warning: "border-warning/25 bg-warning-soft text-warning",
  danger: "border-danger/20 bg-danger-soft text-danger",
  info: "border-info/20 bg-info-soft text-info",
  neutral: "border-border bg-muted/60 text-foreground",
  muted: "border-border border-dashed text-muted-foreground",
};

const iconClass: Record<StatusTone, string> = {
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
  info: "text-info",
  neutral: "text-foreground/70",
  muted: "text-muted-foreground",
};

/** The 12px icon of a status stage, in the current colour. */
export function StatusIcon({
  shape,
  className,
}: {
  shape: StatusShape;
  className?: string;
}) {
  const ring = (
    <circle
      cx="6"
      cy="6"
      r="4.75"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    />
  );
  const knockout = "stroke-background";
  const level = shape.startsWith("level-") ? Number(shape.slice(-1)) : 0;
  return (
    <svg
      viewBox="0 0 12 12"
      aria-hidden
      className={cn("size-3 shrink-0", className)}
    >
      {shape === "planned" && (
        <circle
          cx="6"
          cy="6"
          r="4.75"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray="2 1.73"
        />
      )}
      {shape === "waiting" && (
        <>
          {ring}
          <path
            d="M6 3.6V6l1.7 1"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </>
      )}
      {shape === "progress" && (
        <>
          {ring}
          <path d="M6 3a3 3 0 0 1 0 6Z" fill="currentColor" />
        </>
      )}
      {shape === "paused" && (
        <>
          {ring}
          <path
            d="M4.9 4.3v3.4M7.1 4.3v3.4"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </>
      )}
      {shape === "stopped" && (
        <>
          {ring}
          <path d="m2.7 9.3 6.6-6.6" stroke="currentColor" strokeWidth="1.3" />
        </>
      )}
      {shape === "done" && (
        <>
          <circle cx="6" cy="6" r="5.5" fill="currentColor" />
          <path
            d="m3.8 6.1 1.5 1.5 2.9-3"
            fill="none"
            className={knockout}
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {shape === "failed" && (
        <>
          <circle cx="6" cy="6" r="5.5" fill="currentColor" />
          <path
            d="m4.2 4.2 3.6 3.6m0-3.6-3.6 3.6"
            fill="none"
            className={knockout}
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </>
      )}
      {level > 0 &&
        [0, 1, 2].map((bar) => (
          <rect
            key={bar}
            x={1 + bar * 3.75}
            y={8 - bar * 2.5}
            width="2.5"
            height={3 + bar * 2.5}
            rx="0.6"
            fill="currentColor"
            opacity={bar < level ? 1 : 0.25}
          />
        ))}
    </svg>
  );
}

/**
 * A status badge: a tinted fill for the judgement and an icon for the stage.
 * `plain` drops the fill and border, for a status inside a sentence or a
 * timeline. Without a `shape` it shows a dot.
 */
export function StatusBadge({
  tone,
  shape,
  variant = "soft",
  children,
  className,
}: {
  tone: StatusTone;
  shape?: StatusShape;
  variant?: "soft" | "plain";
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      data-slot="status-badge"
      data-tone={tone}
      className={cn(
        "inline-flex h-5 items-center gap-1 rounded-md text-xs font-medium whitespace-nowrap",
        variant === "soft"
          ? cn("border px-1.5", softClass[tone])
          : cn("text-foreground", tone === "muted" && "text-muted-foreground"),
        className,
      )}
    >
      {shape ? (
        <StatusIcon
          shape={shape}
          className={variant === "plain" ? iconClass[tone] : undefined}
        />
      ) : (
        <span
          className={cn(
            "size-1.5 shrink-0 rounded-full bg-current",
            variant === "plain" && iconClass[tone],
          )}
        />
      )}
      {children}
    </span>
  );
}

/**
 * The change of a metric. A rise is good unless `inverted` (for example
 * refunds), so the tone follows the judgement, not the sign.
 */
export function DeltaBadge({
  value,
  inverted = false,
  className,
}: {
  /** The change as a fraction, for example 0.18 for +18%. */
  value: number;
  inverted?: boolean;
  className?: string;
}) {
  const good = inverted ? value < 0 : value > 0;
  const percent = `${Math.abs(Math.round(value * 100))}%`;
  return (
    <span
      data-slot="delta-badge"
      className={cn(
        "inline-flex items-center gap-0.5 rounded-md border px-1.5 py-px text-xs tabular-nums whitespace-nowrap",
        value === 0
          ? "text-muted-foreground"
          : good
            ? "border-success/40 bg-success-soft text-success"
            : "text-muted-foreground",
        className,
      )}
    >
      {value > 0 ? "↑" : value < 0 ? "↓" : "→"} {percent}
    </span>
  );
}

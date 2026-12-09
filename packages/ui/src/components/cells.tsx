import {
  cloneElement,
  isValidElement,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { Check, Copy } from "lucide-react";
import { programKindLabels, type ProgramKind } from "@refref/types";
import { cn } from "@refref/ui/lib/utils";
import {
  formatAgo,
  formatCount,
  formatDay,
  formatMinor,
  formatRate,
  formatTimestamp,
} from "@refref/ui/lib/format";
import { TwoLineCell } from "@refref/ui/components/cell";

/*
 * Table cells with one treatment for each value type. They take plain props,
 * not API records, so every app can use them. `render` takes a link element
 * without children (for example a router <Link to=…/>); the cell becomes its
 * children, as the Base UI `render` prop does.
 */

function withRender(render: ReactElement | undefined, children: ReactNode) {
  if (!render || !isValidElement(render)) return children;
  return cloneElement(render as ReactElement<{ children?: ReactNode }>, {
    children,
  });
}

/** Two initials of a name. */
export const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase() || "?";

/**
 * The display name of a party: its name, else its external ID, else a short
 * form of its RefRef ID.
 */
export const displayNameOf = ({
  name,
  externalId,
  id,
}: {
  name?: string | null;
  externalId?: string | null;
  id: string;
}): string => name || externalId || `${id.slice(0, 10)}…`;

/** A person or a company. A company has a square avatar. */
export function PersonCell({
  id,
  name,
  email,
  externalId,
  kind = "individual",
  secondary: secondaryOverride,
  render,
}: {
  id: string;
  name?: string | null;
  email?: string | null;
  externalId?: string | null;
  kind?: "individual" | "group";
  /** The second line instead of the email, for example a role. */
  secondary?: ReactNode;
  render?: ReactElement;
}) {
  const label = displayNameOf({ name, externalId, id });
  const secondary =
    secondaryOverride ?? email ?? (kind === "group" ? "Company" : "-");
  return withRender(
    render,
    <span className="flex min-w-0 items-center gap-2">
      <span
        aria-hidden
        className={cn(
          "grid size-7 shrink-0 place-items-center text-[10px] font-semibold",
          kind === "group" ? "rounded-md" : "rounded-full",
          "bg-muted",
        )}
      >
        {initialsOf(label)}
      </span>
      <TwoLineCell
        primary={<span className="truncate">{label}</span>}
        secondary={secondary}
        strong
      />
    </span>,
  );
}

/** A Program, with its kind as the second line where kinds mix. */
export function ProgramCell({
  name,
  kind,
  render,
}: {
  name: string;
  kind?: ProgramKind;
  render?: ReactElement;
}) {
  return withRender(
    render,
    <TwoLineCell
      primary={name}
      secondary={kind === undefined ? undefined : programKindLabels[kind]}
    />,
  );
}

/**
 * An amount of money, right-aligned. A voided amount is struck through. An
 * unknown amount shows "-".
 */
export function MoneyCell({
  amount,
  currency,
  exponent = 2,
  secondary,
  voided = false,
}: {
  amount: bigint | null | undefined;
  currency: string | null | undefined;
  exponent?: number;
  secondary?: ReactNode;
  voided?: boolean;
}) {
  const value =
    amount === null || amount === undefined || !currency
      ? "-"
      : formatMinor(amount, currency, exponent);
  return (
    <TwoLineCell
      align="end"
      primary={
        <span
          className={cn(
            "tabular-nums",
            voided && "text-muted-foreground line-through",
          )}
        >
          {value}
        </span>
      }
      secondary={secondary}
      strong
    />
  );
}

/** A count, right-aligned, with thousands separators. */
export function CountCell({
  value,
  secondary,
}: {
  value: number | null | undefined;
  secondary?: ReactNode;
}) {
  return (
    <TwoLineCell
      align="end"
      primary={
        <span className="tabular-nums">
          {value === null || value === undefined ? "-" : formatCount(value)}
        </span>
      }
      secondary={secondary}
    />
  );
}

/** A rate; "-" below the minimum sample, so a small sample does not mislead. */
export function RateCell({
  numerator,
  denominator,
  minSample,
  secondary,
}: {
  numerator: number;
  denominator: number;
  minSample?: number;
  secondary?: ReactNode;
}) {
  return (
    <TwoLineCell
      align="end"
      primary={
        <span className="tabular-nums">
          {formatRate(numerator, denominator, minSample)}
        </span>
      }
      secondary={secondary}
    />
  );
}

/** A time: relative over the date, the exact time as a tooltip. */
export function TimeCell({
  date,
  align = "end",
}: {
  date: Date | null | undefined;
  align?: "start" | "end";
}) {
  if (!date) return <TwoLineCell align={align} primary="-" />;
  return (
    <span title={formatTimestamp(date)} className="block">
      <TwoLineCell
        align={align}
        primary={formatAgo(date)}
        secondary={formatDay(date)}
      />
    </span>
  );
}

/** A code, link slug, or ID in monospace, with a copy button on hover. */
export function CodeCell({
  value,
  secondary,
}: {
  value: string;
  secondary?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="group/code flex min-w-0 items-center gap-1">
      <TwoLineCell
        primary={<span className="font-mono text-xs">{value}</span>}
        secondary={secondary}
      />
      <button
        type="button"
        aria-label={`Copy ${value}`}
        onClick={(event) => {
          event.stopPropagation();
          void navigator.clipboard.writeText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          });
        }}
        className="text-muted-foreground hover:text-foreground grid size-5 shrink-0 place-items-center rounded opacity-0 group-hover/code:opacity-100 focus-visible:opacity-100"
      >
        {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
      </button>
    </span>
  );
}

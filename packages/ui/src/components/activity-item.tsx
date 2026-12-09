import type { ReactNode } from "react";
import { formatAgo, formatTimestamp } from "@refref/ui/lib/format";
import type { StatusTone } from "@refref/ui/components/status-badge";
import { cn } from "@refref/ui/lib/utils";

const dotClass: Record<StatusTone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
  neutral: "bg-foreground",
  muted: "bg-muted-foreground/50",
};

/** One line of an activity feed: a sentence and a time. */
export function ActivityItem({
  tone = "neutral",
  children,
  at,
}: {
  tone?: StatusTone;
  children: ReactNode;
  at: Date;
}) {
  return (
    <li className="flex items-baseline gap-3 py-2 text-[13px]">
      <span
        aria-hidden
        className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", dotClass[tone])}
      />
      <span className="min-w-0 flex-1">{children}</span>
      <time
        dateTime={at.toISOString()}
        title={formatTimestamp(at)}
        className="text-muted-foreground shrink-0 text-[11px]"
      >
        {formatAgo(at)}
      </time>
    </li>
  );
}

import type { ReactNode } from "react";
import { cn } from "@refref/ui/lib/utils";

/**
 * The one header of a Console page: title, an optional count badge, a short
 * description, and the controls (Program filter, date range, one primary
 * action) at the right.
 */
export function PageHeader({
  title,
  badge,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  badge?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-slot="page-header"
      className={cn("flex flex-wrap items-center gap-2", className)}
    >
      <div className="mr-auto min-w-0">
        <div className="flex items-center gap-2">
          <h1 className="font-heading text-xl font-semibold tracking-tight">
            {title}
          </h1>
          {badge}
        </div>
        {description && (
          <p className="text-muted-foreground text-[13px]">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

/** A small bordered count next to a page title, for example "+312 this month". */
export function CountBadge({ children }: { children: ReactNode }) {
  return (
    <span className="text-muted-foreground rounded-md border px-1.5 py-px text-[11px] tabular-nums">
      {children}
    </span>
  );
}

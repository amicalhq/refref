import type { ReactNode } from "react";
import { cn } from "@refref/ui/lib/utils";

/**
 * An empty page or panel: why it is empty, and the one action that fills
 * it.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-slot="empty-state"
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-6 py-12 text-center",
        className,
      )}
    >
      {icon && (
        <div className="bg-muted text-muted-foreground mb-1 grid size-9 place-items-center rounded-lg [&_svg]:size-4">
          {icon}
        </div>
      )}
      <div className="font-heading text-[15px] font-semibold">{title}</div>
      {description && (
        <p className="text-muted-foreground max-w-sm text-[13px]">
          {description}
        </p>
      )}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

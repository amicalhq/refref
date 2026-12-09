import type { ReactNode } from "react";
import { cn } from "@refref/ui/lib/utils";

/**
 * A table cell value with a muted second line below it. Only the values a
 * row is read by (who, how much) are `strong`; the rest stay regular, so a
 * row has one place the eye lands.
 */
export function TwoLineCell({
  primary,
  secondary,
  monoSecondary = false,
  strong = false,
  align = "start",
  className,
}: {
  primary: ReactNode;
  secondary?: ReactNode;
  strong?: boolean;
  /** Set for codes and IDs. */
  monoSecondary?: boolean;
  align?: "start" | "end";
  className?: string;
}) {
  return (
    <div
      className={cn(
        "min-w-0 leading-tight",
        align === "end" && "text-right",
        className,
      )}
    >
      <div className={cn("truncate", strong && "font-medium")}>{primary}</div>
      {secondary !== undefined && (
        <div
          className={cn(
            "text-muted-foreground truncate text-[11px]",
            monoSecondary && "font-mono",
          )}
        >
          {secondary}
        </div>
      )}
    </div>
  );
}

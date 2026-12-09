import type { ComponentProps, ReactNode } from "react";
import { cn } from "@refref/ui/lib/utils";

/**
 * The bold, editable part of a rule sentence. A native control, so it is
 * keyboard and screen-reader friendly and sizes to its value
 * (`field-sizing: content`).
 */
const inline =
  "field-sizing-content rounded-sm bg-transparent px-0.5 font-semibold text-foreground underline decoration-dotted decoration-muted-foreground/70 underline-offset-[5px] outline-none transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 disabled:no-underline disabled:opacity-100";

export function InlineSelect({
  className,
  ...props
}: ComponentProps<"select"> & { "aria-label": string }) {
  return (
    <select
      {...props}
      className={cn(inline, "cursor-pointer appearance-none", className)}
    />
  );
}

export function InlineInput({
  className,
  ...props
}: ComponentProps<"input"> & { "aria-label": string }) {
  return (
    <input
      {...props}
      className={cn(inline, "min-w-[2ch] tabular-nums", className)}
    />
  );
}

/** A fixed part of a rule sentence: identity that a new version cannot change. */
export function Fixed({ children }: { children: ReactNode }) {
  return <strong className="text-foreground font-semibold">{children}</strong>;
}

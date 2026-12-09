import { cn } from "@refref/ui/lib/utils";

/*
 * The look of the default shadcn tabs (components/ui/tabs, variant
 * "default"): a muted track with the active tab raised. Components that
 * cannot use Tabs itself (status filters, header controls, link-based
 * section tabs) use these classes so every tab in the Console looks the
 * same. The underline variant is not used.
 */
export const tabListClass =
  "bg-muted text-muted-foreground inline-flex h-8 w-fit items-center rounded-lg p-[3px]";

export const tabTriggerClass = (active: boolean) =>
  cn(
    "inline-flex h-[calc(100%-1px)] items-center justify-center gap-1.5 rounded-md border border-transparent px-2 py-0.5 text-sm font-medium whitespace-nowrap transition-all",
    "focus-visible:border-ring focus-visible:ring-ring/50 outline-none focus-visible:ring-[3px]",
    active
      ? "bg-background text-foreground dark:bg-input/30 dark:border-input shadow-sm"
      : "text-foreground/60 hover:text-foreground dark:text-muted-foreground dark:hover:text-foreground",
  );

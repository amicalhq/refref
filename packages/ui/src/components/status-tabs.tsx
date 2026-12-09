import { useRef, type KeyboardEvent } from "react";
import { cn } from "@refref/ui/lib/utils";
import {
  tabListClass,
  tabTriggerClass,
} from "@refref/ui/components/tab-styles";

/**
 * Tabs that filter one list by status, each with its count
 * ("Pending 12 · Approved 4 · All 40"). A light tab list for the toolbar of
 * a data panel: the list below stays the same element, so there is no tab
 * panel to switch. Arrow keys move between tabs and select them.
 */
export function StatusTabs<Value extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: Value;
  options: readonly { value: Value; label: string; count?: number }[];
  onChange: (value: Value) => void;
  /** The name of the tab list, for screen readers. */
  label: string;
  className?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const move = (event: KeyboardEvent, index: number) => {
    const step =
      event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = options[(index + step + options.length) % options.length];
    if (!next) return;
    onChange(next.value);
    list.current
      ?.querySelector<HTMLButtonElement>(`[data-value="${next.value}"]`)
      ?.focus();
  };
  return (
    <div
      ref={list}
      role="tablist"
      aria-label={label}
      data-slot="status-tabs"
      className={cn(tabListClass, className)}
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            data-value={option.value}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => move(event, index)}
            className={tabTriggerClass(selected)}
          >
            {option.label}
            {option.count !== undefined && (
              <span className="text-muted-foreground text-[11px] font-normal tabular-nums">
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

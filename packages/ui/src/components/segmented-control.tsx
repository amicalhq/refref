import { cn } from "@refref/ui/lib/utils";
import {
  tabListClass,
  tabTriggerClass,
} from "@refref/ui/components/tab-styles";

/**
 * A small set of exclusive choices, for a card header control (for example
 * 7d / 30d / 90d). Use Tabs for page sections.
 */
export function SegmentedControl<Value extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: Value;
  options: readonly { value: Value; label: string; disabled?: boolean }[];
  onChange: (value: Value) => void;
  /** The name of the choice, for screen readers. */
  label: string;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(tabListClass, className)}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          disabled={option.disabled}
          onClick={() => onChange(option.value)}
          className={cn(
            tabTriggerClass(value === option.value),
            "disabled:pointer-events-none disabled:opacity-50",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

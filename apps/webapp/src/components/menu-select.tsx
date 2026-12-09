import { useMemo } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@refref/ui/components/ui/select";

/** A toolbar menu that chooses one value. */
export interface MenuSelectProps {
  /** The accessible name of the menu, such as "Delivery". */
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  /** Muted text before the value, such as "Sort:". */
  prefix?: string;
}

/**
 * The base-ui Select of a toolbar menu. `ToolbarSelect` loads this module
 * after the page, so the Select is not in the first load of a list page.
 * `defaultOpen` opens the menu at once: its placeholder was clicked before
 * it loaded. `className` is the trigger's, as the placeholder has it.
 */
export function MenuSelect({
  label,
  value,
  options,
  onChange,
  prefix,
  defaultOpen,
  className,
}: MenuSelectProps & { defaultOpen?: boolean; className?: string }) {
  const items = useMemo(
    () =>
      Object.fromEntries(options.map((option) => [option.value, option.label])),
    [options],
  );
  return (
    <Select
      defaultOpen={defaultOpen}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
      items={items}
    >
      <SelectTrigger size="sm" aria-label={label} className={className}>
        {prefix && <span className="text-muted-foreground">{prefix}</span>}
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

import { lazy, Suspense, useMemo, useState } from "react";
import { ChevronDownIcon } from "lucide-react";
import { selectTriggerClassName } from "@refref/ui/lib/select-trigger";
import { cn } from "@refref/ui/lib/utils";
import type { MenuSelectProps } from "./menu-select";

// The base-ui Select (11 kB gzip) is not in the first load of the list pages
// (the bundle size budget). Its chunk loads with the page, not at the first
// render of a menu, which can come after the data of the page.
const menuSelect = import("./menu-select");
const MenuSelect = lazy(() =>
  menuSelect.then((module) => ({ default: module.MenuSelect })),
);

/** The trigger of a toolbar menu, and of its placeholder until it loads. */
const triggerClassName = "h-7 min-w-32 text-[13px]";

/**
 * A toolbar menu of one value. Until its menu loads, it shows the current
 * option in the same place and size, so nothing moves, and a click on it
 * opens the menu when it loads.
 */
export function ToolbarSelect(props: MenuSelectProps) {
  const current = props.options.find((option) => option.value === props.value);
  const [clicked, setClicked] = useState(false);
  return (
    <Suspense
      fallback={
        <span
          aria-hidden
          data-size="sm"
          onClick={() => setClicked(true)}
          className={cn(selectTriggerClassName, triggerClassName)}
        >
          {props.prefix && (
            <span className="text-muted-foreground">{props.prefix}</span>
          )}
          <span data-slot="select-value" className="flex flex-1 text-left">
            {current?.label}
          </span>
          <ChevronDownIcon className="text-muted-foreground pointer-events-none size-4" />
        </span>
      }
    >
      <MenuSelect
        {...props}
        className={triggerClassName}
        defaultOpen={clicked}
      />
    </Suspense>
  );
}

const allValue = "all";

/** A list filter: "All …" and one option for each value. */
export function FilterSelect({
  label,
  value,
  allLabel,
  options,
  onChange,
}: {
  label: string;
  value: string | undefined;
  allLabel: string;
  options: { value: string; label: string }[];
  onChange: (value: string | undefined) => void;
}) {
  const withAll = useMemo(
    () => [{ value: allValue, label: allLabel }, ...options],
    [allLabel, options],
  );
  return (
    <ToolbarSelect
      label={label}
      value={value ?? allValue}
      options={withAll}
      onChange={(next) => onChange(next === allValue ? undefined : next)}
    />
  );
}

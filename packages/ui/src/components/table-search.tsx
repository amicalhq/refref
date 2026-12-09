import { Search, X } from "lucide-react";
import { cn } from "@refref/ui/lib/utils";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@refref/ui/components/ui/input-group";

/**
 * The text search of a table, first in its toolbar, before the filters. It
 * matches the loaded rows: say what it searches in `placeholder`.
 */
export function TableSearch({
  value,
  onChange,
  placeholder,
  label,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  /** The accessible name, for example "Search referrals". */
  label: string;
  className?: string;
}) {
  return (
    <InputGroup className={cn("h-7 w-60 max-w-full", className)}>
      <InputGroupAddon>
        <Search />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="text-[13px]"
      />
      {value && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label="Clear search"
            onClick={() => onChange("")}
          >
            <X />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}

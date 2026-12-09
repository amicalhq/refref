import { useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@refref/ui/components/ui/button";
import { useConsoleQuery } from "../../lib/console";
import {
  AddUnitDialog,
  RenameUnitDialog,
  type CustomUnit,
} from "../custom-units/unit-dialogs";
import { InlineSelect } from "./inline-controls";
import type { UnitRef } from "./program-model";

const createOption = "__create__";

/**
 * The unit of a custom reward in a rule sentence. The list
 * belongs to the Project, but operators set rewards up in the Program, so
 * the sentence creates and renames units in place.
 */
export function UnitPicker({
  projectId,
  value,
  onChange,
  disabled = false,
}: {
  projectId: string;
  value: UnitRef | null;
  onChange: (unit: UnitRef) => void;
  disabled?: boolean;
}) {
  const units = useConsoleQuery("customUnits.getAll", {}, projectId);
  const [dialog, setDialog] = useState<"create" | CustomUnit>();
  const saved = units.data?.find((unit) => unit.key === value?.key);
  // Archived units stay on the rules that use them; new rules cannot pick
  // them. A template's unit that the Project lacks is created with the rule.
  const options = [
    ...(units.data ?? [])
      .filter((unit) => unit.archivedAt === null || unit.key === value?.key)
      .map((unit) => ({
        key: unit.key,
        label: unit.archivedAt
          ? `${unit.namePlural} (archived)`
          : unit.namePlural,
      })),
    ...(value && !saved && units.data
      ? [{ key: value.key, label: `${value.namePlural} (new)` }]
      : []),
  ];
  const pick = (unit: UnitRef) =>
    onChange({ key: unit.key, name: unit.name, namePlural: unit.namePlural });

  return (
    <>
      <InlineSelect
        aria-label="Custom unit"
        name="customUnit"
        disabled={disabled}
        value={value?.key ?? ""}
        onChange={(event) => {
          if (event.target.value === createOption) return setDialog("create");
          const unit = units.data?.find(
            (row) => row.key === event.target.value,
          );
          if (unit) pick(unit);
        }}
      >
        {!value && (
          <option value="" disabled>
            pick a unit
          </option>
        )}
        {options.map((option) => (
          <option key={option.key} value={option.key}>
            {option.label}
          </option>
        ))}
        <option value={createOption}>Create a unit…</option>
      </InlineSelect>
      {saved && !disabled && (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label="Edit unit"
          className="text-muted-foreground ml-0.5 align-middle"
          onClick={() => setDialog(saved)}
        >
          <Pencil />
        </Button>
      )}
      {dialog === "create" && (
        <AddUnitDialog
          projectId={projectId}
          onClose={() => setDialog(undefined)}
          onSaved={pick}
        />
      )}
      {dialog && dialog !== "create" && (
        <RenameUnitDialog
          projectId={projectId}
          unit={dialog}
          onClose={() => setDialog(undefined)}
          onSaved={pick}
        />
      )}
    </>
  );
}

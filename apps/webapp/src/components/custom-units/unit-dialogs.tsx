import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { toast } from "@refref/ui/components/toast";
import type { ConsoleResponse } from "@refref/api-contracts/apps/v1";
import { customUnitKeyPattern } from "@refref/types";
import { Button } from "@refref/ui/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@refref/ui/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@refref/ui/components/ui/dialog";
import { Input } from "@refref/ui/components/ui/input";
import { Label } from "@refref/ui/components/ui/label";
import { useConsoleMutation } from "../../lib/console";
import { unitKeyFromName } from "../../lib/custom-units";

/**
 * The dialogs that add and rename a custom unit. Project
 * settings and the rule sentence of the Program editor both use them.
 */
export type CustomUnit = ConsoleResponse<"customUnits.getAll">[number];

const invalidates = ["customUnits.getAll" as const];
const maxNameLength = 64;

const plural = (count: number, word: string) =>
  `${count} ${count === 1 ? word : `${word}s`}`;

/** Where the terms of the Project use a unit: "2 rules in 1 Program". */
export const usageText = (unit: CustomUnit) =>
  unit.ruleCount === 0
    ? "Not used"
    : `${plural(unit.ruleCount, "rule")} in ${plural(unit.programCount, "Program")}`;

/** The problem of a unit name, if any. */
function nameProblem(name: string, label: string) {
  if (name.trim() === "") return `${label} is required.`;
  if (name.length > maxNameLength)
    return `${label} has ${maxNameLength} characters at most.`;
  return undefined;
}

/** A dialog with a form: the title, why, the fields, and the submit button. */
function UnitDialog({
  title,
  description,
  submitLabel,
  canSubmit,
  pending,
  onClose,
  onSubmit,
  children,
}: {
  title: string;
  description: string;
  submitLabel: string;
  canSubmit: boolean;
  pending: boolean;
  onClose: () => void;
  onSubmit: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            // A rule sentence opens these dialogs inside its own form; the
            // submit must not reach that form through the portal.
            event.preventDefault();
            event.stopPropagation();
            if (canSubmit && !pending) onSubmit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {children}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit || pending}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The name and plural fields of a unit. */
function NameFields({
  name,
  namePlural,
  onName,
  onNamePlural,
}: {
  name: string;
  namePlural: string;
  onName: (name: string) => void;
  onNamePlural: (namePlural: string) => void;
}) {
  const nameError = name === "" ? undefined : nameProblem(name, "Name");
  const pluralError =
    namePlural.length > maxNameLength
      ? `Plural has ${maxNameLength} characters at most.`
      : undefined;
  return (
    <>
      <div className="grid gap-1.5">
        <Label htmlFor="unit-name">Name</Label>
        <Input
          id="unit-name"
          name="name"
          value={name}
          placeholder="MB of storage"
          autoComplete="off"
          aria-invalid={nameError !== undefined}
          onChange={(event) => onName(event.target.value)}
        />
        {nameError && <p className="text-destructive text-xs">{nameError}</p>}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="unit-name-plural">Plural (optional)</Label>
        <Input
          id="unit-name-plural"
          name="namePlural"
          value={namePlural}
          placeholder={name.trim() || "MB of storage"}
          autoComplete="off"
          aria-invalid={pluralError !== undefined}
          onChange={(event) => onNamePlural(event.target.value)}
        />
        <p
          className={
            pluralError
              ? "text-destructive text-xs"
              : "text-muted-foreground text-xs"
          }
        >
          {pluralError ?? "For quantities other than 1. Empty uses the name."}
        </p>
      </div>
    </>
  );
}

/** Adds a unit: its names, and a key from the name that Advanced can change. */
export function AddUnitDialog({
  projectId,
  onClose,
  onSaved,
}: {
  projectId: string;
  onClose: () => void;
  /** The new unit, for a rule sentence to select. */
  onSaved?: (unit: CustomUnit) => void;
}) {
  const [name, setName] = useState("");
  const [namePlural, setNamePlural] = useState("");
  const [typedKey, setTypedKey] = useState<string | null>(null);
  const key = typedKey ?? unitKeyFromName(name);
  const keyValid = customUnitKeyPattern.test(key);
  const create = useConsoleMutation("customUnits.create", {
    projectId,
    invalidates,
    onSuccess: (unit) => {
      toast.success(`${unit.name} added`);
      onSaved?.(unit);
      onClose();
    },
    onError: (error) => toast.error(error.message),
  });
  return (
    <UnitDialog
      title="Add a custom unit"
      description="Name what your product grants, as people read it in a reward: 500 MB of storage, 1 seat."
      submitLabel="Add unit"
      canSubmit={
        nameProblem(name, "Name") === undefined &&
        namePlural.length <= maxNameLength &&
        keyValid
      }
      pending={create.isPending}
      onClose={onClose}
      onSubmit={() =>
        create.mutate({
          key,
          name: name.trim(),
          ...(namePlural.trim() !== "" && { namePlural: namePlural.trim() }),
        })
      }
    >
      <NameFields
        name={name}
        namePlural={namePlural}
        onName={setName}
        onNamePlural={setNamePlural}
      />
      <Collapsible>
        <CollapsibleTrigger className="text-muted-foreground hover:text-foreground group flex items-center gap-1 text-[13px]">
          <ChevronRight className="size-3.5 transition-transform group-data-[panel-open]:rotate-90" />
          Advanced
        </CollapsibleTrigger>
        <CollapsibleContent className="grid gap-1.5 pt-3">
          <Label htmlFor="unit-key">Key</Label>
          <Input
            id="unit-key"
            name="key"
            value={key}
            className="font-mono"
            autoComplete="off"
            aria-invalid={name !== "" && !keyValid}
            onChange={(event) => setTypedKey(event.target.value)}
          />
          <p className="text-muted-foreground text-xs">
            Your product reads the key to grant the unit. It cannot change
            later.
          </p>
        </CollapsibleContent>
      </Collapsible>
      {(name !== "" || typedKey !== null) && !keyValid && (
        <p role="alert" className="text-destructive text-xs">
          The key needs a lowercase letter first, then lowercase letters,
          digits, or _ (64 characters at most). Change it under Advanced.
        </p>
      )}
    </UnitDialog>
  );
}

/** Renames a unit. The key does not change. */
export function RenameUnitDialog({
  projectId,
  unit,
  onClose,
  onSaved,
}: {
  projectId: string;
  unit: CustomUnit;
  onClose: () => void;
  onSaved?: (unit: CustomUnit) => void;
}) {
  const rename = useConsoleMutation("customUnits.update", {
    projectId,
    // Rule terms carry the names of their unit.
    invalidates: [...invalidates, "benefitRules.terms"],
    onSuccess: (renamed) => {
      toast.success("Unit renamed");
      onSaved?.(renamed);
      onClose();
    },
    onError: (error) => toast.error(error.message),
  });
  const [name, setName] = useState(unit.name);
  // A plural equal to the name stays empty, so that it follows a new name.
  const [namePlural, setNamePlural] = useState(
    unit.namePlural === unit.name ? "" : unit.namePlural,
  );
  const names = {
    name: name.trim(),
    namePlural: namePlural.trim() || name.trim(),
  };
  const changed =
    names.name !== unit.name || names.namePlural !== unit.namePlural;
  return (
    <UnitDialog
      title={`Rename ${unit.name}`}
      description={`${unit.ruleCount === 0 ? "No rule uses this unit yet." : `Used by ${usageText(unit)}.`} The new name shows at once in every rule and list. Earned rewards keep the old name.`}
      submitLabel="Save"
      canSubmit={
        changed &&
        nameProblem(name, "Name") === undefined &&
        namePlural.length <= maxNameLength
      }
      pending={rename.isPending}
      onClose={onClose}
      onSubmit={() => rename.mutate({ key: unit.key, ...names })}
    >
      <NameFields
        name={name}
        namePlural={namePlural}
        onName={setName}
        onNamePlural={setNamePlural}
      />
    </UnitDialog>
  );
}

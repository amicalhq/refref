import { useMemo, useState } from "react";
import { useTable } from "@tanstack/react-table";
import { Package, Plus } from "lucide-react";
import { toast } from "@refref/ui/components/toast";
import { gridColumns } from "@refref/ui/components/columns";
import { DataPanel } from "@refref/ui/components/data-panel";
import { EmptyState } from "@refref/ui/components/empty-state";
import { EntityStatus } from "@refref/ui/components/entity-status";
import {
  DataGrid,
  DataGridContainer,
  dataGridFeatures,
} from "@refref/ui/components/reui/data-grid/data-grid";
import { DataGridTable } from "@refref/ui/components/reui/data-grid/data-grid-table";
import { rowMenuColumn } from "@refref/ui/components/row-menu";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@refref/ui/components/ui/alert-dialog";
import { Button } from "@refref/ui/components/ui/button";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@refref/ui/components/ui/dropdown-menu";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { useConsoleMutation, useConsoleQuery } from "../../lib/console";
import {
  AddUnitDialog,
  RenameUnitDialog,
  usageText,
  type CustomUnit,
} from "../custom-units/unit-dialogs";

const column = gridColumns<CustomUnit>();
const noUnits: CustomUnit[] = [];
const invalidates = ["customUnits.getAll" as const];
const inUseNote = "A unit in use cannot be deleted; archive it instead.";

/**
 * The custom units of the Project: what the operator's
 * product grants as a custom reward. Every Program of the Project picks from
 * this list. An owner or admin adds, renames, archives, restores, and deletes
 * an unused unit; a member reads the list.
 */
export function CustomUnitsCard({ projectId }: { projectId: string }) {
  const isAdmin = useIsWorkspaceAdmin();
  const units = useConsoleQuery("customUnits.getAll", {}, projectId);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<CustomUnit | null>(null);
  const [deleting, setDeleting] = useState<CustomUnit | null>(null);

  const { mutate: archive } = useConsoleMutation("customUnits.update", {
    projectId,
    invalidates,
    onSuccess: (unit, input) =>
      toast.success(`${unit.name} ${input.archived ? "archived" : "restored"}`),
    onError: (error) => toast.error(error.message),
  });
  const remove = useConsoleMutation("customUnits.remove", {
    projectId,
    invalidates,
    onSuccess: () => {
      toast.success("Unit deleted");
      setDeleting(null);
    },
    onError: (error) => {
      toast.error(error.message);
      setDeleting(null);
    },
  });

  const columns = useMemo(
    () => [
      column.text("name", "Name", (unit) => ({
        primary: unit.name,
        strong: true,
      })),
      column.text("plural", "Plural", (unit) => ({
        primary: unit.namePlural,
      })),
      column.text("key", "Key", (unit) => ({
        primary: (
          <span className="text-muted-foreground font-mono text-xs">
            {unit.key}
          </span>
        ),
      })),
      column.text("usage", "Used by", (unit) => ({
        primary: (
          <span className="text-muted-foreground">{usageText(unit)}</span>
        ),
      })),
      column.text("status", "Status", (unit) => ({
        primary: (
          <EntityStatus
            kind="customUnit"
            value={unit.archivedAt === null ? "active" : "archived"}
          />
        ),
      })),
      rowMenuColumn<CustomUnit>(
        (unit) => unit.name,
        (unit) =>
          isAdmin && (
            <UnitActions
              unit={unit}
              onRename={() => setRenaming(unit)}
              onArchive={(archived) => archive({ key: unit.key, archived })}
              onDelete={() => setDeleting(unit)}
            />
          ),
      ),
    ],
    [isAdmin, archive],
  );
  const table = useTable({
    features: dataGridFeatures,
    columns,
    data: units.data ?? noUnits,
    getRowId: (unit) => unit.key,
  });

  const addButton = isAdmin && (
    <Button size="sm" className="h-7" onClick={() => setAdding(true)}>
      <Plus /> Add unit
    </Button>
  );

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground text-[13px]">
        A custom unit is something your product grants as a reward, such as
        seats or credits. All Programs of this Project share these units: a
        reward rule picks a unit and a quantity. A new name shows everywhere at
        once, but earned rewards keep the names of their time. Archiving keeps
        the unit on existing rules and hides it from new ones.
      </p>
      {isAdmin === false && (
        <p className="text-muted-foreground text-[13px]">
          Only a Workspace owner or admin can change custom units.
        </p>
      )}
      {units.data?.length === 0 ? (
        <EmptyState
          icon={<Package />}
          title="No custom units yet"
          description="Add a unit to give rewards in your product's own terms, such as 500 MB of storage."
          action={addButton}
        />
      ) : (
        <DataPanel
          title="Custom units"
          description={isAdmin ? inUseNote : undefined}
          actions={addButton}
        >
          {units.error && (
            <p role="alert" className="text-danger p-3 text-[13px]">
              {units.error.message}
            </p>
          )}
          <DataGrid
            table={table}
            recordCount={units.data?.length ?? 0}
            isLoading={units.isLoading}
            loadingMessage="Loading custom units…"
            tableLayout={{ width: "auto", headerBorder: true, rowBorder: true }}
            tableClassNames={{ base: "text-[13px]" }}
          >
            <DataGridContainer>
              <DataGridTable />
            </DataGridContainer>
          </DataGrid>
        </DataPanel>
      )}

      {adding && (
        <AddUnitDialog projectId={projectId} onClose={() => setAdding(false)} />
      )}
      {renaming && (
        <RenameUnitDialog
          projectId={projectId}
          unit={renaming}
          onClose={() => setRenaming(null)}
        />
      )}

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              No rule uses this unit, so it goes from the list for good.{" "}
              {inUseNote}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              variant="secondary"
              onClick={() => setDeleting(null)}
              disabled={remove.isPending}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => deleting && remove.mutate({ key: deleting.key })}
            >
              Delete unit
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** The menu items of one unit for an owner or admin. */
function UnitActions({
  unit,
  onRename,
  onArchive,
  onDelete,
}: {
  unit: CustomUnit;
  onRename: () => void;
  onArchive: (archived: boolean) => void;
  onDelete: () => void;
}) {
  const archived = unit.archivedAt !== null;
  const used = unit.ruleCount > 0;
  return (
    <>
      <DropdownMenuItem onClick={onRename}>Rename</DropdownMenuItem>
      <DropdownMenuItem onClick={() => onArchive(!archived)}>
        {archived ? "Restore" : "Archive"}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        variant="destructive"
        disabled={used}
        onClick={onDelete}
      >
        Delete
      </DropdownMenuItem>
      {used && (
        <p className="text-muted-foreground max-w-48 px-1.5 py-1 text-[11px]">
          {inUseNote}
        </p>
      )}
    </>
  );
}

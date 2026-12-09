import type { ReactNode } from "react";
import { createColumnHelper } from "@tanstack/react-table";
import { X } from "lucide-react";
import type { DataGridFeatures } from "@refref/ui/components/reui/data-grid/data-grid";
import {
  DataGridTableRowSelect,
  DataGridTableRowSelectAll,
} from "@refref/ui/components/reui/data-grid/data-grid-table";
import { cn } from "@refref/ui/lib/utils";

/**
 * The checkbox column of a list with bulk actions; only pages with bulk
 * actions have selection checkboxes. The header checkbox selects the visible
 * rows.
 */
export function selectColumn<Row extends object>() {
  return createColumnHelper<DataGridFeatures, Row>().display({
    id: "select",
    size: 36,
    header: () => <DataGridTableRowSelectAll />,
    cell: ({ row }) => <DataGridTableRowSelect row={row} />,
  });
}

/**
 * The bar of a selection: how many rows, what they add up to, the bulk
 * actions, and a way to clear the selection. Destructive actions go last.
 */
export function BulkActionBar({
  count,
  noun,
  summary,
  onClear,
  children,
  className,
}: {
  count: number;
  /** The selected thing, singular and plural: ["reward", "rewards"]. */
  noun: readonly [string, string];
  /** What the selection adds up to, for example a money total. */
  summary?: ReactNode;
  onClear: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Bulk actions"
      data-slot="bulk-action-bar"
      className={cn(
        "flex min-h-9 flex-wrap items-center gap-2 text-[13px]",
        className,
      )}
    >
      <span className="font-medium tabular-nums">
        {count} {count === 1 ? noun[0] : noun[1]} selected
      </span>
      {summary !== undefined && (
        <span className="text-muted-foreground tabular-nums">· {summary}</span>
      )}
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        {children}
        <button
          type="button"
          onClick={onClear}
          aria-label="Clear the selection"
          className="text-muted-foreground hover:text-foreground grid size-7 place-items-center rounded-md"
        >
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

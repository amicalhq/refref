import type { ReactNode } from "react";
import { createColumnHelper } from "@tanstack/react-table";
import { MoreHorizontal } from "lucide-react";
import type { DataGridFeatures } from "@refref/ui/components/reui/data-grid/data-grid";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@refref/ui/components/ui/dropdown-menu";

/**
 * The row menu (⋯) at the right of a table row. `label` names the row
 * for screen readers; `items` are `DropdownMenuItem`s. A row without items
 * shows no menu.
 */
export function rowMenuColumn<Row extends object>(
  label: (row: Row) => string,
  items: (row: Row) => ReactNode,
) {
  return createColumnHelper<DataGridFeatures, Row>().display({
    id: "menu",
    size: 44,
    meta: { cellClassName: "text-right" },
    cell: ({ row }) => {
      const content = items(row.original);
      if (!content) return null;
      return (
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`Actions for ${label(row.original)}`}
            onClick={(event) => event.stopPropagation()}
            className="text-muted-foreground hover:text-foreground hover:bg-muted data-popup-open:bg-muted grid size-7 place-items-center rounded-md"
          >
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-44">
            {content}
          </DropdownMenuContent>
        </DropdownMenu>
      );
    },
  });
}

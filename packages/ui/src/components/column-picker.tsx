import type { Table } from "@tanstack/react-table";
import { Columns3 } from "lucide-react";
import {
  getColumnHeaderLabel,
  type DataGridFeatures,
} from "@refref/ui/components/reui/data-grid/data-grid";
import { Button } from "@refref/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@refref/ui/components/ui/dropdown-menu";

/**
 * The "Columns" menu of a data grid: a checkbox for each column a person may
 * hide, and a reset when the choice differs from the defaults. A column
 * without a text header (expand, select, row menu) or with
 * `enableHiding: false` (the row's identity) is not listed.
 */
export function ColumnPicker<Row extends object>({
  table,
  isDefault = true,
  onReset,
}: {
  table: Table<DataGridFeatures, Row>;
  isDefault?: boolean;
  onReset?: () => void;
}) {
  const columns = table
    .getAllLeafColumns()
    .filter(
      (column) =>
        column.getCanHide() && typeof column.columnDef.header === "string",
    );
  if (columns.length === 0) return null;
  const hidden = columns.filter((column) => !column.getIsVisible()).length;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button size="sm" variant="outline" className="text-[13px]">
            <Columns3 />
            Columns
            {hidden > 0 && (
              <span className="text-muted-foreground tabular-nums">
                {columns.length - hidden}/{columns.length}
              </span>
            )}
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Show columns</DropdownMenuLabel>
          {columns.map((column) => (
            <DropdownMenuCheckboxItem
              key={column.id}
              checked={column.getIsVisible()}
              closeOnClick={false}
              onCheckedChange={(checked) => column.toggleVisibility(checked)}
            >
              {getColumnHeaderLabel(column)}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
        {!isDefault && onReset && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onReset}>
              Reset to default
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

import { useMemo, useState } from "react";
import type { Updater, ColumnVisibilityState } from "@tanstack/react-table";

const storageKey = (tableId: string) => `refref:columns:${tableId}`;

function readStored(tableId: string): ColumnVisibilityState | null {
  try {
    const raw = localStorage.getItem(storageKey(tableId));
    return raw ? (JSON.parse(raw) as ColumnVisibilityState) : null;
  } catch {
    return null;
  }
}

function writeStored(tableId: string, value: ColumnVisibilityState | null) {
  try {
    if (value === null) localStorage.removeItem(storageKey(tableId));
    else localStorage.setItem(storageKey(tableId), JSON.stringify(value));
  } catch {
    // Storage can be blocked; the choice then lasts for the visit.
  }
}

/**
 * The shown columns of one table, remembered for this viewer in this
 * browser. `defaults` hides the columns few people need (`{ clicks: false }`);
 * a column it does not name is shown. Pass the result to `useTable` as
 * `state.columnVisibility` and `onColumnVisibilityChange`, and to
 * `ColumnPicker`.
 */
export function useColumnVisibility(
  tableId: string,
  defaults: ColumnVisibilityState = {},
) {
  const [state, setState] = useState(() => ({
    tableId,
    stored: readStored(tableId),
  }));
  // Another table loads its own choice; this adjusts the state during
  // render, not in an effect.
  if (state.tableId !== tableId)
    setState({ tableId, stored: readStored(tableId) });
  const { stored } = state;
  const setStored = (next: ColumnVisibilityState | null) =>
    setState({ tableId, stored: next });
  // One object for each choice: the table syncs its state when the
  // reference changes, so a new object on each render would loop.
  const defaultsKey = JSON.stringify(defaults);
  const columnVisibility = useMemo<ColumnVisibilityState>(
    () => ({
      ...(JSON.parse(defaultsKey) as ColumnVisibilityState),
      ...stored,
    }),
    [defaultsKey, stored],
  );
  const isDefault = Object.entries(stored ?? {}).every(
    ([id, shown]) => shown === (defaults[id] ?? true),
  );
  const onColumnVisibilityChange = (
    updater: Updater<ColumnVisibilityState>,
  ) => {
    const next =
      typeof updater === "function" ? updater(columnVisibility) : updater;
    setStored(next);
    writeStored(tableId, next);
  };
  const reset = () => {
    setStored(null);
    writeStored(tableId, null);
  };
  return { columnVisibility, onColumnVisibilityChange, reset, isDefault };
}

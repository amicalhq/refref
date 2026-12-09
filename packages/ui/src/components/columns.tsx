import type { ComponentProps, ReactNode } from "react";
import { createColumnHelper } from "@tanstack/react-table";
import type { DataGridFeatures } from "@refref/ui/components/reui/data-grid/data-grid";
import { DataGridTableRowExpand } from "@refref/ui/components/reui/data-grid/data-grid-table";
import { TwoLineCell } from "@refref/ui/components/cell";
import {
  CodeCell,
  CountCell,
  MoneyCell,
  PersonCell,
  ProgramCell,
  RateCell,
  TimeCell,
} from "@refref/ui/components/cells";
import { EntityStatus } from "@refref/ui/components/entity-status";
import type {
  StatusKind,
  StatusValue,
} from "@refref/ui/components/status-vocabulary";

const right = { headerClassName: "text-right", cellClassName: "text-right" };

/**
 * Column builders for the ReUI data grid, one per value type, so every table
 * aligns, labels, and renders the same value the same way. Each builder
 * takes the column id, the header, and a function from the row to the
 * cell's props.
 *
 *   const column = gridColumns<ReferralRow>();
 *   const columns = [column.person("referrer", "Referrer", (row) => ({ … }))];
 */
export function gridColumns<Row extends object>() {
  const helper = createColumnHelper<DataGridFeatures, Row>();
  return {
    /** The expand chevron; `content` is the expanded row. */
    expand: (content: (row: Row) => ReactNode) =>
      helper.display({
        id: "expand",
        size: 36,
        cell: ({ row }) => <DataGridTableRowExpand row={row} />,
        meta: { expandedContent: content },
      }),
    text: (
      id: string,
      header: string,
      get: (row: Row) => ComponentProps<typeof TwoLineCell>,
      { align = "start" }: { align?: "start" | "end" } = {},
    ) =>
      helper.display({
        id,
        header,
        ...(align === "end" && { meta: right }),
        cell: ({ row }) => <TwoLineCell {...get(row.original)} />,
      }),
    person: (
      id: string,
      header: string,
      get: (row: Row) => ComponentProps<typeof PersonCell>,
    ) =>
      helper.display({
        id,
        header,
        cell: ({ row }) => <PersonCell {...get(row.original)} />,
      }),
    program: (
      id: string,
      header: string,
      get: (row: Row) => ComponentProps<typeof ProgramCell>,
    ) =>
      helper.display({
        id,
        header,
        cell: ({ row }) => <ProgramCell {...get(row.original)} />,
      }),
    status: <Kind extends StatusKind>(
      id: string,
      header: string,
      kind: Kind,
      get: (row: Row) => StatusValue<Kind>,
    ) =>
      helper.display({
        id,
        header,
        cell: ({ row }) => (
          <EntityStatus kind={kind} value={get(row.original)} />
        ),
      }),
    money: (
      id: string,
      header: string,
      get: (row: Row) => ComponentProps<typeof MoneyCell>,
    ) =>
      helper.display({
        id,
        header,
        meta: right,
        cell: ({ row }) => <MoneyCell {...get(row.original)} />,
      }),
    count: (
      id: string,
      header: string,
      get: (row: Row) => ComponentProps<typeof CountCell>,
    ) =>
      helper.display({
        id,
        header,
        meta: right,
        cell: ({ row }) => <CountCell {...get(row.original)} />,
      }),
    rate: (
      id: string,
      header: string,
      get: (row: Row) => ComponentProps<typeof RateCell>,
    ) =>
      helper.display({
        id,
        header,
        meta: right,
        cell: ({ row }) => <RateCell {...get(row.original)} />,
      }),
    time: (id: string, header: string, get: (row: Row) => Date | null) =>
      helper.display({
        id,
        header,
        meta: right,
        cell: ({ row }) => <TimeCell date={get(row.original)} />,
      }),
    code: (
      id: string,
      header: string,
      get: (row: Row) => ComponentProps<typeof CodeCell>,
    ) =>
      helper.display({
        id,
        header,
        cell: ({ row }) => <CodeCell {...get(row.original)} />,
      }),
  };
}

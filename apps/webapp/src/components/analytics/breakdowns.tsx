import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { useTable, type ColumnDef } from "@tanstack/react-table";
import { Download } from "lucide-react";
import { displayNameOf } from "@refref/ui/components/cells";
import { ColumnPicker } from "@refref/ui/components/column-picker";
import { gridColumns } from "@refref/ui/components/columns";
import {
  DataGrid,
  DataGridContainer,
  dataGridFeatures,
  type DataGridFeatures,
} from "@refref/ui/components/reui/data-grid/data-grid";
import { DataGridTable } from "@refref/ui/components/reui/data-grid/data-grid-table";
import { Button } from "@refref/ui/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@refref/ui/components/ui/tabs";
import { useColumnVisibility } from "@refref/ui/hooks/use-column-visibility";
import { formatCount, formatRate, type Money } from "@refref/ui/lib/format";
import {
  formatReturn,
  moneyText,
  returnRatios,
  type AnalyticsData,
  type BreakdownTotals,
  type ProgramBreakdown,
  type ReferrerBreakdown,
} from "../../lib/analytics-data";
import { breakdowns, type Breakdown } from "../../lib/search-values";
import { projectHref, useUrlWorkspaceId } from "../../lib/console";
import { csvMoney, downloadCsv } from "../../lib/csv";
import { ReportCard } from "./report-card";

/*
 * The breakdowns of the Analytics page. They sit below the fold, so the
 * page loads them, with the data grid, in their own chunk.
 */

const breakdownTitle: Record<Breakdown, string> = {
  programs: "Which Programs bring referred customers?",
  referrers: "Who drives revenue?",
};

/**
 * The share of `items` in the revenue of the period, in the currency of the
 * chart; undefined when the period has no revenue in it.
 */
function shareOf(items: Money[], data: AnalyticsData) {
  const currency = data.revenue.currency?.code;
  const inCurrency = (money: Money[]) =>
    money
      .filter((item) => item.currency === currency)
      .reduce((total, item) => total + Number(item.amount), 0);
  const total = inCurrency(data.revenue.money ?? []);
  return total === 0 ? undefined : inCurrency(items) / total;
}

/** The breakdown tabs, each a compact grid, with a CSV export. */
export function Breakdowns({
  data,
  breakdown,
  days,
  projectId,
  onBreakdown,
  showPrograms,
}: {
  data: AnalyticsData;
  breakdown: Breakdown;
  days: number;
  projectId: string;
  onBreakdown: (value: Breakdown) => void;
  /** False with one Program: a breakdown by Program says nothing then. */
  showPrograms: boolean;
}) {
  const tabs = breakdowns.filter(
    (item) => showPrograms || item.value !== "programs",
  );
  const share = (row: BreakdownTotals) => shareOf(row.revenue, data);
  const shareText = (row: BreakdownTotals) => {
    const value = share(row);
    return value === undefined ? "-" : `${Math.round(value * 100)}%`;
  };
  const footnote = {
    programs: `Sums of the last ${days} days. Enrolled counts today's enrollments.`,
    referrers: `The top ${Math.min(50, data.byReferrer.length)} referrers by revenue in the last ${days} days. Rewards earned are the referrer's own.`,
  }[breakdown];

  const exportCsv = () => {
    const rate = (row: BreakdownTotals) => formatRate(row.paid, row.known);
    const rows: (string | number)[][] =
      breakdown === "programs"
        ? [
            [
              "Program",
              "Kind",
              "Enrolled now",
              "Referred signups",
              "Paid",
              "Signup to paid",
              "Purchases",
              "Revenue",
              "Rewards",
              "Return on rewards",
            ],
            ...data.byProgram.map((row) => [
              row.name,
              row.kind,
              row.enrolled,
              row.signups,
              row.paid,
              rate(row),
              row.purchases,
              csvMoney(row.revenue),
              csvMoney(row.rewards),
              formatReturn(returnRatios(row.revenue, row.referralRewards)),
            ]),
          ]
        : [
            [
              "Referrer",
              "Email",
              "Referred signups",
              "Paid",
              "Signup to paid",
              "Purchases",
              "Revenue",
              "Share of revenue",
              "Rewards earned",
            ],
            ...data.byReferrer.map((row) => [
              displayNameOf({
                id: row.id,
                name: row.participant?.name,
                externalId: row.participant?.externalId,
              }),
              row.participant?.email ?? "",
              row.signups,
              row.paid,
              rate(row),
              row.purchases,
              csvMoney(row.revenue),
              shareText(row),
              csvMoney(row.rewards),
            ]),
          ];
    downloadCsv(`analytics-${breakdown}-${days}d.csv`, rows);
  };

  return (
    <ReportCard
      title={breakdownTitle[breakdown]}
      control={
        <Tabs
          value={breakdown}
          onValueChange={(value) =>
            onBreakdown(
              tabs.find((item) => item.value === value)?.value ??
                tabs[0]?.value ??
                "referrers",
            )
          }
        >
          <TabsList aria-label="Breakdown">
            {tabs.map((item) => (
              <TabsTrigger
                key={item.value}
                value={item.value}
                className="h-7 px-2 text-[13px]"
              >
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      }
      footer={
        <>
          <span className="text-muted-foreground text-[11px]">{footnote}</span>
          <Button size="sm" variant="outline" onClick={exportCsv}>
            <Download /> Export CSV
          </Button>
        </>
      }
    >
      {breakdown === "programs" ? (
        <ProgramGrid rows={data.byProgram} />
      ) : (
        <ReferrerGrid
          rows={data.byReferrer}
          shareText={shareText}
          share={share}
          days={days}
          projectId={projectId}
        />
      )}
    </ReportCard>
  );
}

/**
 * A compact grid of breakdown rows that scrolls inside its card, with a
 * Columns menu; the `identity` column (who or what a row is) stays shown.
 */
function BreakdownGrid<Row extends { id: string }>({
  tableId,
  identity,
  rows,
  columns,
  emptyMessage,
}: {
  tableId: string;
  identity: string;
  rows: Row[];
  columns: ColumnDef<DataGridFeatures, Row>[];
  emptyMessage: string;
}) {
  const lockedColumns = useMemo(
    () =>
      columns.map((column) =>
        column.id === identity ? { ...column, enableHiding: false } : column,
      ),
    [columns, identity],
  );
  const columnView = useColumnVisibility(tableId);
  const table = useTable({
    features: dataGridFeatures,
    columns: lockedColumns,
    data: rows,
    state: { columnVisibility: columnView.columnVisibility },
    onColumnVisibilityChange: columnView.onColumnVisibilityChange,
    getRowId: (row) => row.id,
    manualPagination: true,
  });
  return (
    <>
      <div className="flex justify-end border-b px-2 py-1.5">
        <ColumnPicker
          table={table}
          isDefault={columnView.isDefault}
          onReset={columnView.reset}
        />
      </div>
      <DataGrid
        table={table}
        recordCount={rows.length}
        emptyMessage={emptyMessage}
        tableLayout={{
          width: "auto",
          dense: true,
          headerBorder: true,
          rowBorder: true,
          headerSticky: true,
        }}
        tableClassNames={{ base: "text-[13px]" }}
      >
        <DataGridContainer className="max-h-[26rem] overflow-auto">
          <DataGridTable />
        </DataGridContainer>
      </DataGrid>
    </>
  );
}

/** Revenue with the purchase count as the second line. */
const revenueCell = (row: BreakdownTotals) => ({
  align: "end" as const,
  strong: true,
  primary: moneyText(row.revenue),
  secondary: `${formatCount(row.purchases)} ${row.purchases === 1 ? "purchase" : "purchases"}`,
});

/** A share of revenue: the percent over a thin bar. */
const shareCell =
  (
    shareText: (row: BreakdownTotals) => string,
    share: (row: BreakdownTotals) => number | undefined,
  ) =>
  (row: BreakdownTotals) => ({
    align: "end" as const,
    primary: shareText(row),
    secondary: (
      <span className="bg-muted ml-auto block h-1 w-16 overflow-hidden rounded-full">
        <span
          className="bg-chart-1 block h-1 rounded-full"
          style={{ width: `${(share(row) ?? 0) * 100}%` }}
        />
      </span>
    ),
  });

const programColumn = gridColumns<ProgramBreakdown>();

function ProgramGrid({ rows }: { rows: ProgramBreakdown[] }) {
  const columns = useMemo(
    () => [
      programColumn.program("program", "Program", (row) => ({
        name: row.name,
        kind: row.kind,
      })),
      programColumn.count("enrolled", "Enrolled now", (row) => ({
        value: row.enrolled,
      })),
      programColumn.count("signups", "Referred signups", (row) => ({
        value: row.signups,
      })),
      programColumn.rate("rate", "Signup → paid", (row) => ({
        numerator: row.paid,
        denominator: row.signups,
        secondary: `${formatCount(row.paid)} paid`,
      })),
      programColumn.text("revenue", "Revenue", revenueCell, { align: "end" }),
      programColumn.text(
        "rewards",
        "Rewards",
        (row) => ({ align: "end", primary: moneyText(row.rewards) }),
        { align: "end" },
      ),
      programColumn.text(
        "return",
        "Return",
        (row) => ({
          align: "end",
          primary: formatReturn(returnRatios(row.revenue, row.referralRewards)),
        }),
        { align: "end" },
      ),
    ],
    [],
  );
  return (
    <BreakdownGrid
      tableId="analytics.programs"
      identity="program"
      rows={rows}
      columns={columns}
      emptyMessage="No Programs match the filter."
    />
  );
}

const referrerColumn = gridColumns<ReferrerBreakdown>();

function ReferrerGrid({
  rows,
  shareText,
  share,
  days,
  projectId,
}: {
  rows: ReferrerBreakdown[];
  shareText: (row: BreakdownTotals) => string;
  share: (row: BreakdownTotals) => number | undefined;
  days: number;
  projectId: string;
}) {
  const workspaceId = useUrlWorkspaceId();
  const columns = useMemo(
    () => [
      referrerColumn.person("referrer", "Referrer", (row) => ({
        id: row.id,
        name: row.participant?.name,
        email: row.participant?.email,
        externalId: row.participant?.externalId,
        kind: row.participant?.kind,
        render: (
          <Link
            to={projectHref(workspaceId, projectId, `participants/${row.id}`)}
          />
        ),
      })),
      referrerColumn.count("signups", "Referred signups", (row) => ({
        value: row.signups,
      })),
      referrerColumn.rate("rate", "Signup → paid", (row) => ({
        numerator: row.paid,
        denominator: row.signups,
        secondary: `${formatCount(row.paid)} paid`,
      })),
      referrerColumn.text("revenue", "Revenue", revenueCell, { align: "end" }),
      referrerColumn.text("share", "Share", shareCell(shareText, share), {
        align: "end",
      }),
      referrerColumn.text(
        "rewards",
        "Rewards earned",
        (row) => ({ align: "end", primary: moneyText(row.rewards) }),
        { align: "end" },
      ),
    ],
    [workspaceId, projectId, shareText, share],
  );
  return (
    <BreakdownGrid
      tableId="analytics.referrers"
      identity="referrer"
      rows={rows}
      columns={columns}
      emptyMessage={`No referrals in the last ${days} days.`}
    />
  );
}

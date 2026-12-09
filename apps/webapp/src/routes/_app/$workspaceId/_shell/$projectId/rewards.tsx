import { lazy, Suspense, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  createColumnHelper,
  useTable,
  type RowSelectionState,
  type Updater,
} from "@tanstack/react-table";
import { Ban, CalendarDays, Gift, Undo2 } from "lucide-react";
import {
  BulkActionBar,
  selectColumn,
} from "@refref/ui/components/bulk-actions";
import { TwoLineCell } from "@refref/ui/components/cell";
import {
  displayNameOf,
  initialsOf,
  MoneyCell,
} from "@refref/ui/components/cells";
import { ColumnPicker } from "@refref/ui/components/column-picker";
import { gridColumns } from "@refref/ui/components/columns";
import { DataPanel } from "@refref/ui/components/data-panel";
import { EmptyState } from "@refref/ui/components/empty-state";
import { EntityStatus } from "@refref/ui/components/entity-status";
import { KpiStrip } from "@refref/ui/components/kpi-strip";
import { MoneyTotal } from "@refref/ui/components/money-total";
import { CountBadge, PageHeader } from "@refref/ui/components/page-header";
import {
  DataGrid,
  DataGridContainer,
  dataGridFeatures,
  type DataGridFeatures,
} from "@refref/ui/components/reui/data-grid/data-grid";
import { DataGridTable } from "@refref/ui/components/reui/data-grid/data-grid-table";
import { StatusTabs } from "@refref/ui/components/status-tabs";
import { fulfillmentStatuses, type FulfillmentStatus } from "@refref/types";
import { FilterSelect } from "../../../../../components/filter-select";
import { deliveryStatusLabels } from "../../../../../lib/delivery-status";
import { TableSearch } from "@refref/ui/components/table-search";
import { Button } from "@refref/ui/components/ui/button";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import { useColumnVisibility } from "@refref/ui/hooks/use-column-visibility";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { formatMinor, type Money } from "@refref/ui/lib/format";
import { cn } from "@refref/ui/lib/utils";
import { DeliveryCell } from "../../../../../components/rewards/delivery-status";
import { useHasManyPrograms } from "../../../../../lib/program-dimension";
import { projectHref, useUrlWorkspaceId } from "../../../../../lib/console";
import {
  benefitLabel,
  earnedMoney,
  forLabel,
  netMoney,
  nonCashLabel,
  roleLabel,
  useRewardRows,
  voidedNetMoney,
  type RewardRow,
} from "../../../../../lib/reward-rows";

/** A status tab. */
type RewardTab = "earned" | "voided" | "all";
const tabs: readonly RewardTab[] = ["earned", "voided", "all"];

interface RewardsSearch {
  /** The Program filter of the page header. */
  program?: string;
  status?: RewardTab;
  /** A status of the Reward's delivery. */
  delivery?: FulfillmentStatus;
  q?: string;
}

export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/rewards",
)({
  validateSearch: (search: Record<string, unknown>): RewardsSearch => ({
    ...(typeof search.program === "string" && { program: search.program }),
    ...(typeof search.status === "string" && {
      status: tabs.find((tab) => tab === search.status),
    }),
    ...(typeof search.delivery === "string" && {
      delivery: fulfillmentStatuses.find((value) => value === search.delivery),
    }),
    ...(typeof search.q === "string" && search.q && { q: search.q }),
  }),
  component: RewardsPage,
});

/** The status of a row. */
type RowStatus = "earned" | "voided";
const statusOf = (row: RewardRow): RowStatus =>
  row.reward.void ? "voided" : "earned";

const tabLabels: Record<RewardTab, string> = {
  earned: "Earned",
  voided: "Voided",
  all: "All",
};
const inTab = (tab: RewardTab, status: RowStatus) =>
  tab === "all" || tab === status;

const day = 86_400_000;

/**
 * A daily trend of the last 30 days, or undefined when the amounts have
 * more than one currency: a line must not add currencies either.
 */
function dailyTrend(items: { at: Date; money: Money }[], now: number) {
  if (new Set(items.map((item) => item.money.currency)).size > 1)
    return undefined;
  const days = Array.from({ length: 30 }, () => 0);
  for (const item of items) {
    const index = 29 - Math.floor((now - item.at.getTime()) / day);
    if (index >= 0 && index < 30)
      days[index] = (days[index] ?? 0) + Number(item.money.amount);
  }
  return days;
}

// The void dialog loads on first use, which keeps the first load of the
// page inside the bundle budget.
// The calculation loads when the first row expands.
const Calculation = lazy(() =>
  import("../../../../../components/rewards/reward-calculation").then(
    (module) => ({ default: module.Calculation }),
  ),
);
const VoidRewards = lazy(() =>
  import("../../../../../components/rewards/reward-actions").then((module) => ({
    default: module.VoidRewards,
  })),
);

const noSelection: RowSelectionState = {};
const deliveryOptions = fulfillmentStatuses.map((value) => ({
  value,
  label: deliveryStatusLabels[value],
}));
const helper = createColumnHelper<DataGridFeatures, RewardRow>();
const column = gridColumns<RewardRow>();

function RewardsPage() {
  const workspaceId = useUrlWorkspaceId();
  const { projectId } = Route.useParams();
  // One Program: no Program filter.
  const manyPrograms = useHasManyPrograms(projectId);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const isAdmin = useIsWorkspaceAdmin() === true;
  const { rows, programs, truncated, isLoading, error } =
    useRewardRows(projectId);
  const [now] = useState(() => Date.now());
  const [voidTargets, setVoidTargets] = useState<RewardRow[] | null>(null);

  const tab = tabs.find((value) => value === search.status) ?? tabs[0] ?? "all";
  const setSearch = (next: Partial<RewardsSearch>) =>
    void navigate({ search: (previous) => ({ ...previous, ...next }) });

  const needle = (search.q ?? "").trim().toLowerCase();
  // The grid resets its expanded rows when its data changes identity, so
  // the derived lists keep theirs until an input changes.
  const inProgram = useMemo(
    () =>
      (rows ?? []).filter(
        (row) => !search.program || row.reward.programId === search.program,
      ),
    [rows, search.program],
  );
  const counts = new Map(
    tabs.map((value) => [
      value,
      inProgram.filter((row) => inTab(value, statusOf(row))).length,
    ]),
  );
  const visible = useMemo(
    () =>
      inProgram.filter(
        (row) =>
          inTab(tab, statusOf(row)) &&
          (!search.delivery ||
            row.reward.fulfillmentStatus === search.delivery) &&
          (!needle ||
            [
              row.beneficiary?.name,
              row.beneficiary?.email,
              row.beneficiary?.externalId,
            ]
              .filter(Boolean)
              .some((value) => value?.toLowerCase().includes(needle))),
      ),
    [inProgram, tab, needle, search.delivery],
  );
  // Selection belongs to one view; another tab, Program, or search clears it.
  const viewKey = `${tab}|${search.program ?? ""}|${search.delivery ?? ""}|${needle}`;
  const [selection, setSelection] = useState<{
    view: string;
    rows: RowSelectionState;
  }>({ view: viewKey, rows: {} });
  const rowSelection =
    selection.view === viewKey ? selection.rows : noSelection;
  const changeSelection = (updater: Updater<RowSelectionState>) =>
    setSelection((previous) => {
      const current = previous.view === viewKey ? previous.rows : noSelection;
      return {
        view: viewKey,
        rows: typeof updater === "function" ? updater(current) : updater,
      };
    });
  const clearSelection = () => setSelection({ view: viewKey, rows: {} });
  const selected = visible.filter((row) => rowSelection[row.reward.id]);

  const kpis = rewardKpis(inProgram, now);
  const allowanceUse = useMemo(() => {
    const uses = new Map<string, number>();
    for (const row of rows ?? [])
      if (row.reward.allowanceId)
        uses.set(
          row.reward.allowanceId,
          (uses.get(row.reward.allowanceId) ?? 0) + 1,
        );
    return uses;
  }, [rows]);

  const columns = useMemo(
    () => [
      ...(isAdmin ? [selectColumn<RewardRow>()] : []),
      column.expand((row) => (
        <div className="p-2 pt-0">
          <Suspense fallback={<Skeleton className="h-48 rounded-lg" />}>
            <Calculation
              row={row}
              projectId={projectId}
              allowanceUsed={
                row.reward.allowanceId
                  ? (allowanceUse.get(row.reward.allowanceId) ?? 0)
                  : undefined
              }
              onVoid={
                isAdmin && !row.reward.void
                  ? () => setVoidTargets([row])
                  : undefined
              }
              canFulfill={isAdmin}
            />
          </Suspense>
        </div>
      )),
      helper.display({
        id: "beneficiary",
        header: "Beneficiary",
        enableHiding: false,
        cell: ({ row }) => (
          <Beneficiary row={row.original} projectId={projectId} />
        ),
      }),
      helper.display({
        id: "reward",
        header: "Reward",
        meta: { headerClassName: "text-right", cellClassName: "text-right" },
        cell: ({ row }) => <RewardAmount reward={row.original.reward} />,
      }),
      column.text("for", "For", (row) => ({
        primary: forLabel(row),
        // One Program: its name would repeat on every row.
        secondary: manyPrograms ? row.programName : undefined,
      })),
      helper.display({
        id: "status",
        header: "Status",
        cell: ({ row }) => (
          <EntityStatus kind="reward" value={statusOf(row.original)} />
        ),
      }),
      helper.display({
        id: "delivery",
        header: "Delivery",
        cell: ({ row }) => <DeliveryCell reward={row.original.reward} />,
      }),
      column.time("earned", "Earned", (row) => row.reward.createdAt),
    ],
    [projectId, isAdmin, allowanceUse, manyPrograms],
  );
  const columnView = useColumnVisibility("rewards");
  const table = useTable({
    features: dataGridFeatures,
    columns,
    data: visible,
    getRowId: (row) => row.reward.id,
    getRowCanExpand: () => true,
    enableRowSelection: (row) => row.original.reward.void === null,
    state: { rowSelection, columnVisibility: columnView.columnVisibility },
    onColumnVisibilityChange: columnView.onColumnVisibilityChange,
    onRowSelectionChange: changeSelection,
    manualPagination: true,
  });

  const selectedNet = selected.flatMap((row) => {
    const money = netMoney(row.reward);
    return money ? [money] : [];
  });
  const actions = (
    <BulkActionBar
      count={selected.length}
      noun={["reward", "rewards"]}
      summary={
        selectedNet.length > 0 ? <MoneyTotal items={selectedNet} /> : undefined
      }
      onClear={clearSelection}
      className="w-full"
    >
      <Button
        size="sm"
        variant="destructive"
        className="h-7"
        onClick={() => setVoidTargets(selected)}
      >
        <Ban /> Void…
      </Button>
    </BulkActionBar>
  );

  const toolbar = (
    <>
      <TableSearch
        label="Search rewards"
        placeholder="Search beneficiaries"
        value={search.q ?? ""}
        onChange={(value) => setSearch({ q: value || undefined })}
      />
      <StatusTabs
        label="Reward status"
        value={tab}
        onChange={(value) =>
          setSearch({ status: value === tabs[0] ? undefined : value })
        }
        options={tabs.map((value) => ({
          value,
          label: tabLabels[value],
          count: rows ? (counts.get(value) ?? 0) : undefined,
        }))}
      />
      {(inProgram.length > 0 || search.delivery) && (
        <FilterSelect
          label="Delivery"
          allLabel="Any delivery"
          value={search.delivery}
          options={deliveryOptions}
          onChange={(value) =>
            setSearch({
              delivery: fulfillmentStatuses.find((item) => item === value),
            })
          }
        />
      )}
    </>
  );

  return (
    <div className="flex-1 space-y-3 overflow-auto p-5">
      <PageHeader
        title="Rewards"
        badge={
          rows && (
            <CountBadge>
              {inProgram.length}
              {truncated ? "+" : ""} rewards
            </CountBadge>
          )
        }
        description="What you promised, to whom, and what needs fixing."
        actions={
          manyPrograms && (
            <FilterSelect
              label="Program"
              allLabel="All programs"
              value={search.program}
              options={programs.map((program) => ({
                value: program.id,
                label: program.name,
              }))}
              onChange={(program) => setSearch({ program })}
            />
          )
        }
      />

      {rows?.length === 0 ? (
        <EmptyState
          icon={<Gift />}
          title="No rewards yet"
          description="Rewards appear when a referred customer meets a reward rule. Set rules in Programs."
          action={
            <Button
              size="sm"
              render={
                <Link to={projectHref(workspaceId, projectId, "programs")} />
              }
              nativeButton={false}
            >
              Go to Programs
            </Button>
          }
        />
      ) : (
        <>
          {rows ? (
            <KpiStrip items={kpis} />
          ) : (
            <Skeleton className="h-[118px] rounded-xl" />
          )}
          <DataPanel
            title="Which rewards did we promise?"
            description={
              truncated
                ? "The newest 250 rewards; counts and totals cover these only. Expand a row for the calculation and the delivery."
                : "Expand a row for the calculation and the delivery."
            }
            toolbar={selected.length > 0 ? actions : toolbar}
            toolbarEnd={
              <ColumnPicker
                table={table}
                isDefault={columnView.isDefault}
                onReset={columnView.reset}
              />
            }
          >
            {error && (
              <p role="alert" className="text-danger p-3 text-[13px]">
                {error.message}
              </p>
            )}
            <DataGrid
              table={table}
              recordCount={visible.length}
              isLoading={isLoading}
              loadingMessage="Loading rewards…"
              emptyMessage={
                needle
                  ? "No beneficiary matches the search."
                  : `No ${tabLabels[tab].toLowerCase()} rewards.`
              }
              tableLayout={{
                width: "auto",
                headerBorder: true,
                rowBorder: true,
              }}
              tableClassNames={{ base: "text-[13px]" }}
            >
              <DataGridContainer>
                <DataGridTable />
              </DataGridContainer>
            </DataGrid>
          </DataPanel>
        </>
      )}

      {voidTargets && (
        <Suspense fallback={null}>
          <VoidRewards
            projectId={projectId}
            targets={voidTargets}
            onDone={() => {
              setVoidTargets(null);
              clearSelection();
            }}
            onCancel={() => setVoidTargets(null)}
            onPartial={setVoidTargets}
          />
        </Suspense>
      )}
    </div>
  );
}

type Dated = { at: Date; money: Money };

/** A snapshot total: one amount per currency, with the trend of the last 30 days. */
const total = (items: Dated[], now: number) => ({
  value: <MoneyTotal items={items.map((item) => item.money)} />,
  trend: dailyTrend(items, now),
});

/**
 * The total of the last 30 days, its daily trend, and the change against
 * the 30 days before. The change needs one currency: it is a ratio of sums.
 */
function lastThirtyDays(items: Dated[], now: number) {
  const age = (item: Dated) => now - item.at.getTime();
  const current = items.filter((item) => age(item) <= 30 * day);
  const previous = items.filter(
    (item) => age(item) > 30 * day && age(item) <= 60 * day,
  );
  const size = (list: Dated[]) =>
    Math.abs(list.reduce((sum, item) => sum + Number(item.money.amount), 0));
  const oneCurrency =
    new Set(items.map((item) => item.money.currency)).size <= 1;
  return {
    ...total(current, now),
    change:
      oneCurrency && size(previous) > 0
        ? (size(current) - size(previous)) / size(previous)
        : undefined,
    count: current.length,
  };
}

/** The KPI strip: money per currency, never added across currencies. */
function rewardKpis(rows: RewardRow[], now: number) {
  const net = (row: RewardRow): Dated[] => {
    const money = netMoney(row.reward);
    return money ? [{ at: row.reward.createdAt, money }] : [];
  };
  // The net that each void took away, as the void dialog says: a refund
  // before the void is in the refund adjustments, so it is not counted
  // twice.
  const voids = lastThirtyDays(
    rows.flatMap((row) => {
      const money = voidedNetMoney(row);
      return row.reward.void && money
        ? [{ at: row.reward.void.voidedAt, money }]
        : [];
    }),
    now,
  );
  const voided = {
    id: "voided",
    label: "Voided",
    hint: `Last 30 days · ${voids.count} voided, net at the void`,
    icon: <Ban />,
    accent: "chart-4" as const,
    invertChange: true,
    ...voids,
  };
  const live = rows.filter((row) => !row.reward.void);
  // Discounts and custom rewards have no money amount to add up.
  const nonCash = live.filter((row) => row.reward.amountMinor === null).length;
  const earned = lastThirtyDays(live.flatMap(net), now);
  const refunds = lastThirtyDays(
    rows.flatMap((row) =>
      row.adjustments.map((adjustment) => ({
        at: adjustment.createdAt,
        money: {
          amount: adjustment.signedAmountMinor,
          currency: adjustment.currency,
          exponent: row.reward.currencyExponent ?? 2,
        },
      })),
    ),
    now,
  );
  return [
    {
      id: "net",
      label: "Earned, net",
      hint:
        nonCash > 0
          ? `${nonCash} ${nonCash === 1 ? "discount or custom reward" : "discounts and custom rewards"} not counted`
          : "Loaded rewards, voids excluded",
      icon: <Gift />,
      accent: "chart-1" as const,
      ...total(live.flatMap(net), now),
    },
    {
      id: "earned",
      label: "Earned",
      hint: `Last 30 days · ${earned.count} rewards`,
      icon: <CalendarDays />,
      accent: "chart-2" as const,
      ...earned,
    },
    {
      id: "refunds",
      label: "Refund adjustments",
      hint: `Last 30 days · ${refunds.count} of the newest refunds`,
      icon: <Undo2 />,
      accent: "chart-3" as const,
      invertChange: true,
      ...refunds,
    },
    voided,
  ];
}

/** The beneficiary: avatar, name, and the role as the second line. */
function Beneficiary({
  row,
  projectId,
}: {
  row: RewardRow;
  projectId: string;
}) {
  const workspaceId = useUrlWorkspaceId();
  const { reward, beneficiary } = row;
  const label = displayNameOf({
    name: beneficiary?.name,
    externalId: beneficiary?.externalId,
    id: reward.beneficiaryParticipantId,
  });
  return (
    <Link
      to={projectHref(
        workspaceId,
        projectId,
        `participants/${reward.beneficiaryParticipantId}`,
      )}
      onClick={(event) => event.stopPropagation()}
      className="flex min-w-0 items-center gap-2 hover:underline"
    >
      <span
        aria-hidden
        className={cn(
          "grid size-7 shrink-0 place-items-center text-[10px] font-semibold",
          "bg-muted",
          beneficiary?.kind === "group" ? "rounded-md" : "rounded-full",
        )}
      >
        {initialsOf(label)}
      </span>
      <TwoLineCell
        primary={label}
        secondary={roleLabel(reward.beneficiaryRole)}
      />
    </Link>
  );
}

/** The amount, or the non-cash benefit; the benefit kind below. */
function RewardAmount({ reward }: { reward: RewardRow["reward"] }) {
  const earned = earnedMoney(reward);
  if (!earned)
    return (
      <TwoLineCell
        align="end"
        primary={
          <span
            className={cn(reward.void && "text-muted-foreground line-through")}
          >
            {nonCashLabel(reward)}
          </span>
        }
        secondary={benefitLabel(reward.benefitKind)}
      />
    );
  const net = netMoney(reward);
  const adjusted = !reward.void && net && net.amount !== earned.amount;
  return (
    <MoneyCell
      amount={earned.amount}
      currency={earned.currency}
      exponent={earned.exponent}
      voided={reward.void !== null}
      secondary={
        adjusted
          ? `Net ${formatMinor(net.amount, net.currency, net.exponent)}`
          : benefitLabel(reward.benefitKind)
      }
    />
  );
}

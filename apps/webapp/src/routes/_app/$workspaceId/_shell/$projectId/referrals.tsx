import { lazy, Suspense, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useTable } from "@tanstack/react-table";
import { ColumnPicker } from "@refref/ui/components/column-picker";
import { TableSearch } from "@refref/ui/components/table-search";
import { useColumnVisibility } from "@refref/ui/hooks/use-column-visibility";
import { Ban, Plus, Share2, X } from "lucide-react";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { Button } from "@refref/ui/components/ui/button";
import { DataPanel } from "@refref/ui/components/data-panel";
import { CountBadge, PageHeader } from "@refref/ui/components/page-header";
import { StatCard } from "@refref/ui/components/stat-card";
import { gridColumns } from "@refref/ui/components/columns";
import { EmptyState } from "@refref/ui/components/empty-state";
import { EntityStatus } from "@refref/ui/components/entity-status";
import { StatusBadge } from "@refref/ui/components/status-badge";
import { RecordPager } from "@refref/ui/components/records-table";
import { FilterSelect } from "../../../../../components/filter-select";
import {
  DataGrid,
  DataGridContainer,
  dataGridFeatures,
} from "@refref/ui/components/reui/data-grid/data-grid";
import { DataGridTable } from "@refref/ui/components/reui/data-grid/data-grid-table";
import {
  createFilterQuery,
  createFilterRule,
  flattenFilterConditions,
} from "@refref/ui/components/reui/filters/filters-query";
import { DEFAULT_FILTER_OPERATORS } from "@refref/ui/components/reui/filters/filters-operators";
import type {
  FilterField,
  FilterQuery,
} from "@refref/ui/components/reui/filters/filters-types";
import { projectHref, useUrlWorkspaceId } from "../../../../../lib/console";
import {
  formatMinor,
  formatTotals,
  sumByCurrency,
  type Money,
} from "@refref/ui/lib/format";
import { useHasManyPrograms } from "../../../../../lib/program-dimension";
import { nonCashLabel, voidReasons } from "../../../../../lib/reward-rows";
import {
  paidShare,
  participantName,
  purchaseLimit,
  unknownStageNote,
  useReferralRows,
  type ReferralRow,
  type ReferralStage,
} from "../../../../../lib/referral-rows";

interface ReferralsSearch {
  /** The Program filter of the page header. */
  program?: string;
  stage?: ReferralStage;
  /** The text search of the table. */
  q?: string;
}

export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/referrals",
)({
  validateSearch: (search: Record<string, unknown>): ReferralsSearch => {
    const stage = stages.find((item) => item === search.stage);
    return {
      ...(typeof search.program === "string" && { program: search.program }),
      ...(stage && { stage }),
      ...(typeof search.q === "string" && search.q && { q: search.q }),
    };
  },
  component: ReferralsPage,
});

/** Money totals as text, one per currency; undefined for none. */
function sumMoney(items: Money[]) {
  return items.length === 0 ? undefined : formatTotals(sumByCurrency(items));
}

const revenueOf = (row: ReferralRow) =>
  sumMoney(
    row.purchases.map((p) => ({
      amount: p.paidAmountMinor,
      currency: p.currency,
      exponent: p.currencyExponent,
    })),
  );

/**
 * The reward of the referrer for this referral, in words: the net money,
 * the discount ("20% off reward"), or "Reward voided"; undefined for none.
 */
function referrerRewardOf(row: ReferralRow): string | undefined {
  const own = row.rewards.filter(
    (reward) =>
      reward.beneficiaryParticipantId === row.referral.referrerParticipantId,
  );
  const live = own.filter((reward) => reward.void === null);
  const money = sumMoney(
    live.flatMap((reward) =>
      reward.netAmountMinor !== null && reward.currency !== null
        ? [
            {
              amount: reward.netAmountMinor,
              currency: reward.currency,
              exponent: reward.currencyExponent ?? 2,
            },
          ]
        : [],
    ),
  );
  const parts = [
    money && `${money} reward`,
    ...live
      .filter((reward) => reward.amountMinor === null)
      .map((reward) => `${nonCashLabel(reward)} reward`),
  ].filter(Boolean);
  if (parts.length > 0) return parts.join(" + ");
  return own.length > 0 ? "Reward voided" : undefined;
}

const stages: readonly ReferralStage[] = [
  "Signed up",
  "Signed up or later",
  "Purchased",
];

/** The filter bar: the stage, which the `stage` search parameter keeps. */
const filterFields: FilterField[] = [
  {
    id: "stage",
    label: "Stage",
    type: "select",
    options: stages.map((stage) => ({
      value: stage,
      label:
        stage === "Signed up or later"
          ? "Signed up or later (older purchases not loaded)"
          : stage,
    })),
    operators: DEFAULT_FILTER_OPERATORS.select.filter(
      (operator) => operator.value === "is",
    ),
  },
];

/**
 * The text value of the first complete rule on `field` with `operator`. A
 * negated rule, or one with another operator, does not filter the page.
 */
function filterValue(
  query: FilterQuery,
  field: string,
  operator: string,
): string | undefined {
  const value = flattenFilterConditions(query).find(
    (condition) =>
      condition.field === field &&
      condition.operator === operator &&
      !condition.negated,
  )?.values[0];
  return typeof value === "string" ? value : undefined;
}

const stageOf = (query: FilterQuery) =>
  stages.find((stage) => stage === filterValue(query, "stage", "is"));

/** The query with its stage rule set to `stage`, or without one. */
function withStage(query: FilterQuery, stage: ReferralStage | undefined) {
  if (stageOf(query) === stage) return query;
  const rules = query.rules.filter(
    (rule) => rule.type !== "rule" || rule.path[0] !== "stage",
  );
  return createFilterQuery(
    stage
      ? [
          ...rules,
          createFilterRule({
            id: "stage-from-url",
            path: ["stage"],
            operator: "is",
            value: stage,
          }),
        ]
      : rules,
  );
}

const column = gridColumns<ReferralRow>();

// The filter bar is its own chunk, so the page's first load stays inside
// the bundle budget; the helpers above come from the small filter modules.
const Filters = lazy(() =>
  import("@refref/ui/components/reui/filters/filters").then((module) => ({
    default: module.Filters,
  })),
);

// The void dialog is its own chunk: it loads when first opened.
const VoidReferral = lazy(() =>
  import("../../../../../components/void-referral").then((module) => ({
    default: module.VoidReferral,
  })),
);

// The sheet is its own chunk: it loads when first opened.
const RecordReferralSheet = lazy(() =>
  import("../../../../../components/record-referral-sheet").then((module) => ({
    default: module.RecordReferralSheet,
  })),
);

function ReferralsPage() {
  const workspaceId = useUrlWorkspaceId();
  const { projectId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [offset, setOffset] = useState(0);
  const [filters, setFilters] = useState(() =>
    withStage(createFilterQuery(), search.stage),
  );
  // The stage of the URL that `filters` holds. A new URL stage, for example
  // after Back, replaces the stage rule.
  const [filtersStage, setFiltersStage] = useState(search.stage);
  if (filtersStage !== search.stage) {
    setFiltersStage(search.stage);
    setFilters(withStage(filters, search.stage));
  }
  const { rows, programs, isLoading, error } = useReferralRows(
    projectId,
    offset,
  );

  const needle = (search.q ?? "").trim().toLowerCase();
  const visible = useMemo(
    () =>
      (rows ?? []).filter(
        (row) =>
          (!search.program || row.referral.programId === search.program) &&
          (!search.stage || row.stage === search.stage) &&
          (!needle ||
            [
              row.referrer?.name,
              row.referrer?.email,
              row.referee?.name,
              row.referee?.email,
            ]
              .filter(Boolean)
              .some((value) => value?.toLowerCase().includes(needle))),
      ),
    [rows, search.program, search.stage, needle],
  );
  // A voided referral is not counted as converted.
  const counted = visible.filter((row) => row.referral.void === null);
  const purchased = counted.filter((row) => row.stage === "Purchased");
  // Signup to paid over the referrals whose stage is known.
  const share = paidShare(counted);
  const unknownStage = counted.length - share.known;
  const revenue = sumMoney(
    purchased.flatMap((row) =>
      row.purchases.map((p) => ({
        amount: p.paidAmountMinor,
        currency: p.currency,
        exponent: p.currencyExponent,
      })),
    ),
  );
  const rewardsTotal = sumMoney(
    visible.flatMap((row) =>
      row.rewards
        .filter((r) => r.void === null && r.currency !== null)
        .map((r) => ({
          amount: r.netAmountMinor ?? 0n,
          currency: r.currency ?? "USD",
          exponent: r.currencyExponent ?? 2,
        })),
    ),
  );
  const activeReferrers = new Set(
    counted.map((row) => row.referral.referrerParticipantId),
  ).size;
  const setSearch = (next: Partial<ReferralsSearch>) =>
    void navigate({ search: (previous) => ({ ...previous, ...next }) });
  const changeFilters = (next: FilterQuery) => {
    const stage = stageOf(next);
    setFilters(next);
    setFiltersStage(stage);
    if (stage !== search.stage) setSearch({ stage });
  };

  const isAdmin = useIsWorkspaceAdmin() === true;
  const [voiding, setVoiding] = useState<ReferralRow | null>(null);
  const [recording, setRecording] = useState(false);
  // The sheet loads on first use, to keep the page's first load small.
  const [recordUsed, setRecordUsed] = useState(false);
  // One Program: no Program filter, column, or Program card.
  const manyPrograms = useHasManyPrograms(projectId);
  const columns = useMemo(
    () => [
      column.expand((row) => (
        <div className="p-2 pt-0">
          <Journey
            row={row}
            manyPrograms={manyPrograms}
            onVoid={isAdmin ? () => setVoiding(row) : undefined}
          />
        </div>
      )),
      {
        ...column.person("referrer", "Referrer", (row) => ({
          id: row.referral.referrerParticipantId,
          name: row.referrer?.name,
          email: row.referrer?.email,
          externalId: row.referrer?.externalId,
          kind: row.referrer?.kind,
          render: (
            <Link
              to={projectHref(
                workspaceId,
                projectId,
                `participants/${row.referral.referrerParticipantId}`,
              )}
            />
          ),
        })),
        enableHiding: false,
      },
      column.person("referred", "Referred", (row) => ({
        id: row.referral.refereeParticipantId,
        name: row.referee?.name,
        email: row.referee?.email,
        externalId: row.referee?.externalId,
        kind: row.referee?.kind,
      })),
      ...(manyPrograms
        ? [
            column.program("program", "Program", (row) => ({
              name: row.programName,
            })),
          ]
        : []),
      {
        ...column.status("stage", "Stage", "referral", (row) =>
          row.stage === "Purchased" ? "purchased" : "signed_up",
        ),
        cell: ({ row }: { row: { original: ReferralRow } }) => (
          <StageCell
            stage={row.original.stage}
            voided={row.original.referral.void !== null}
          />
        ),
      },
      column.text(
        "revenue",
        "Revenue",
        (row) => {
          const reward = referrerRewardOf(row);
          return {
            align: "end",
            strong: true,
            primary: revenueOf(row) ?? "-",
            secondary: reward ? `${reward} reward` : "No reward yet",
          };
        },
        { align: "end" },
      ),
      column.time("when", "When", (row) => row.referral.bindingOccurredAt),
    ],
    [workspaceId, projectId, manyPrograms, isAdmin],
  );
  const columnView = useColumnVisibility("referrals");
  const table = useTable({
    features: dataGridFeatures,
    columns,
    data: visible,
    state: { columnVisibility: columnView.columnVisibility },
    onColumnVisibilityChange: columnView.onColumnVisibilityChange,
    getRowId: (row) => row.referral.id,
    getRowCanExpand: () => true,
    // The page shows every loaded row; RecordPager pages through core.
    manualPagination: true,
  });

  return (
    <div className="flex-1 space-y-4 overflow-auto p-5">
      <PageHeader
        title="Referrals"
        badge={rows && <CountBadge>{visible.length} shown</CountBadge>}
        description="Who referred whom, in which Program, and how far they got."
        actions={
          <>
            {manyPrograms && (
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
            )}
            {isAdmin && (
              <Button
                size="sm"
                className="h-7"
                onClick={() => {
                  setRecordUsed(true);
                  setRecording(true);
                }}
              >
                <Plus />
                Record referral
              </Button>
            )}
          </>
        }
      />
      {voiding && (
        <Suspense fallback={null}>
          <VoidReferral
            projectId={projectId}
            referralId={voiding.referral.id}
            referrerName={participantName(
              voiding.referrer,
              voiding.referral.referrerParticipantId,
            )}
            onClose={() => setVoiding(null)}
          />
        </Suspense>
      )}
      {recordUsed && (
        <Suspense fallback={null}>
          <RecordReferralSheet
            open={recording}
            onOpenChange={setRecording}
            projectId={projectId}
          />
        </Suspense>
      )}

      {rows?.length === 0 && offset === 0 ? (
        <EmptyState
          icon={<Share2 />}
          title="No referrals yet"
          description="A referral appears when someone signs up through a referral link or code, or when your team records one. Embed the Widget in a Program to give your customers their links."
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
          <div
            className={
              manyPrograms
                ? "grid gap-3 lg:grid-cols-3"
                : "grid gap-3 lg:grid-cols-2"
            }
          >
            <StatCard
              loading={isLoading}
              title="Referred signups"
              description="People who joined through a referral"
              value={counted.length}
              caption="loaded rows"
              progress={share.known ? share.paid / share.known : 0}
              stats={[
                { label: "Purchased", value: purchased.length },
                {
                  label: "Signup to paid",
                  value: share.known
                    ? `${Math.round((share.paid / share.known) * 100)}%${unknownStage > 0 ? ` of ${share.known}` : ""}`
                    : "-",
                },
                { label: "Active referrers", value: activeReferrers },
              ]}
            />
            <StatCard
              loading={isLoading}
              title="Attributed revenue"
              description="Paid by referred customers"
              value={revenue ?? "-"}
              caption="newest purchases"
              stats={[
                { label: "Referrals that bought", value: purchased.length },
                {
                  label: "Rewards earned",
                  value: rewardsTotal ?? "-",
                },
                ...(manyPrograms
                  ? [{ label: "Programs", value: programs.length }]
                  : []),
              ]}
            />
            {manyPrograms && (
              <StatCard
                loading={isLoading}
                title="Programs"
                description="Referral and loyalty Programs in this Project"
                value={programs.length}
                stats={programs.slice(0, 3).map((program) => ({
                  label: program.name,
                  value: program.referralCount,
                }))}
              />
            )}
          </div>

          <DataPanel
            title="All referrals"
            description={
              unknownStage > 0
                ? `One row for each referred person. ${unknownStage} older ${unknownStage === 1 ? "referral shows" : "referrals show"} "Signed up or later": purchases older than the ${purchaseLimit} newest are not loaded.`
                : "One row for each referred person. Expand a row for the journey."
            }
            toolbarEnd={
              <ColumnPicker
                table={table}
                isDefault={columnView.isDefault}
                onReset={columnView.reset}
              />
            }
            toolbar={
              <>
                <TableSearch
                  label="Search referrals"
                  placeholder="Search names and emails"
                  value={search.q ?? ""}
                  onChange={(value) =>
                    void navigate({
                      search: (previous) => ({
                        ...previous,
                        q: value || undefined,
                      }),
                      replace: true,
                    })
                  }
                />
                <Suspense fallback={<div className="h-7 w-24" />}>
                  <Filters
                    fields={filterFields}
                    query={filters}
                    onQueryChange={changeFilters}
                    size="sm"
                  />
                </Suspense>
                {(search.program || search.stage || needle) && (
                  <button
                    type="button"
                    onClick={() => {
                      changeFilters(createFilterQuery());
                      setSearch({
                        program: undefined,
                        stage: undefined,
                        q: undefined,
                      });
                    }}
                    className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-[13px]"
                  >
                    <X className="size-3.5" /> Clear
                  </button>
                )}
              </>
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
              loadingMessage="Loading referrals…"
              emptyMessage="No referrals match. Clear the filters, or share a referral link to get the first one."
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
          <RecordPager
            offset={offset}
            count={rows?.length ?? 0}
            onChange={setOffset}
          />
        </>
      )}
    </div>
  );
}

/** The stage badge; an unknown stage says why beside it. */
function StageCell({
  stage,
  voided,
}: {
  stage: ReferralStage;
  voided: boolean;
}) {
  if (voided)
    return (
      <StatusBadge tone="danger" variant="plain" className="w-fit">
        <span className="font-medium">Voided</span>
      </StatusBadge>
    );
  return (
    <span className="inline-flex items-center gap-1.5">
      <EntityStatus
        kind="referral"
        value={stage === "Purchased" ? "purchased" : "signed_up"}
      />
      {stage === "Signed up or later" && (
        <span
          title={unknownStageNote}
          className="text-muted-foreground text-[11px] whitespace-nowrap"
        >
          or later
        </span>
      )}
    </span>
  );
}

const reasonLabel = (code: string) =>
  voidReasons.find((reason) => reason.value === code)?.label ?? code;

/**
 * The journey of one referral: binding, purchases, rewards, and its void, in
 * order. `onVoid` (admins only) offers to void a referral that has no void.
 */
function Journey({
  row,
  manyPrograms,
  onVoid,
}: {
  row: ReferralRow;
  manyPrograms: boolean;
  onVoid?: () => void;
}) {
  const voided = row.referral.void;
  const steps = [
    {
      at: row.referral.bindingOccurredAt,
      // A recorded referral has no signup or purchase behind it.
      title: row.referral.touchKind === "recorded" ? "Recorded" : "Referred",
      detail: `${row.referral.touchKind === "recorded" ? "Recorded for" : "Bound to"} ${participantName(row.referrer, row.referral.referrerParticipantId)}${manyPrograms ? ` in ${row.programName}` : ""}`,
      amount: undefined as string | undefined,
      tone: "neutral" as const,
    },
    ...row.purchases.map((purchase) => ({
      at: purchase.paidAt,
      title: "Purchased",
      detail: `${purchase.resourceType} ${purchase.externalResourceId}`,
      amount: formatMinor(
        purchase.paidAmountMinor,
        purchase.currency,
        purchase.currencyExponent,
      ),
      tone: "success" as const,
    })),
    ...row.rewards.map((reward) => {
      // A voided reward's net is 0: show what it was for.
      const amount = reward.void ? reward.amountMinor : reward.netAmountMinor;
      return {
        at: reward.createdAt,
        title: reward.void ? "Reward voided" : "Reward earned",
        detail:
          reward.beneficiaryParticipantId === row.referral.referrerParticipantId
            ? `For the referrer, ${participantName(row.referrer, reward.beneficiaryParticipantId)}`
            : "For the referred customer",
        amount:
          amount !== null && reward.currency
            ? formatMinor(amount, reward.currency, reward.currencyExponent ?? 2)
            : nonCashLabel(reward),
        tone: reward.void ? ("danger" as const) : ("success" as const),
      };
    }),
    ...(voided
      ? [
          {
            at: voided.voidedAt,
            title: "Referral voided",
            detail: `${reasonLabel(voided.reasonCode)}: ${voided.reason}`,
            amount: undefined,
            tone: "danger" as const,
          },
        ]
      : []),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());

  return (
    <div className="bg-frame rounded-lg border">
      <div className="flex items-center justify-between px-3 py-2 text-[13px] font-medium">
        Journey
        {onVoid && !voided && (
          <Button
            size="sm"
            variant="destructive"
            className="h-7"
            onClick={onVoid}
          >
            <Ban /> Void referral…
          </Button>
        )}
      </div>
      {steps.map((step, index) => (
        <div
          key={index}
          className="grid grid-cols-[10rem_1fr_auto_6rem] items-center gap-4 border-t px-3 py-2 text-[13px]"
        >
          <StatusBadge tone={step.tone} variant="plain" className="w-fit">
            <span className="font-medium">{step.title}</span>
          </StatusBadge>
          <span className="text-muted-foreground truncate">{step.detail}</span>
          <span className="text-muted-foreground text-[11px]">
            {step.at.toLocaleString(undefined, {
              month: "short",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
          <span className="text-right tabular-nums">{step.amount ?? "-"}</span>
        </div>
      ))}
    </div>
  );
}

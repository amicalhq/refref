import { lazy, Suspense } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Banknote,
  BarChart3,
  Gift,
  Info,
  Repeat,
  ShoppingBag,
  UserPlus,
} from "lucide-react";
import { EmptyState } from "@refref/ui/components/empty-state";
import { KpiStrip } from "@refref/ui/components/kpi-strip";
import { MetricChart } from "@refref/ui/components/metric-chart";
import { MoneyTotal } from "@refref/ui/components/money-total";
import { PageHeader } from "@refref/ui/components/page-header";
import { SegmentedControl } from "@refref/ui/components/segmented-control";
import { Button } from "@refref/ui/components/ui/button";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import { Switch } from "@refref/ui/components/ui/switch";
import { formatCount, formatDay, sumByCurrency } from "@refref/ui/lib/format";
import { ReportCard } from "../../../../../../components/analytics/report-card";
import { FilterSelect } from "../../../../../../components/filter-select";
import { PageSkeleton } from "@refref/ui/components/page-states";
import { useHasManyPrograms } from "../../../../../../lib/program-dimension";
import {
  formatReturn,
  moneyText,
  peopleLimit,
  purchaseLimit,
  referralLimit,
  rewardLimit,
  useAnalyticsData,
  type AnalyticsData,
  type MetricData,
} from "../../../../../../lib/analytics-data";
import {
  breakdowns,
  type Breakdown,
} from "../../../../../../lib/search-values";
import {
  consoleQuery,
  projectHref,
  projectLoadError,
  useUrlWorkspaceId,
} from "../../../../../../lib/console";

const periods = [
  { value: "7", label: "7d" },
  { value: "30", label: "30d" },
  { value: "90", label: "90d" },
] as const;
type Period = (typeof periods)[number]["value"];

const metrics = [
  { value: "signups", label: "Signups" },
  { value: "purchases", label: "Purchases" },
  { value: "revenue", label: "Revenue" },
  { value: "rewards", label: "Rewards" },
] as const;
type Metric = (typeof metrics)[number]["value"];

interface AnalyticsSearch {
  /** The Program filter of the page header. */
  program?: string;
  period?: Exclude<Period, "30">;
  /** The previous period in the chart; unset follows the default. */
  compare?: boolean;
  metric?: Exclude<Metric, "signups">;
  breakdown?: Exclude<Breakdown, "programs">;
}

const oneOf = <Value extends string>(
  options: readonly { value: Value }[],
  value: unknown,
) => options.find((option) => option.value === value)?.value;

export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/analytics/",
)({
  validateSearch: (search: Record<string, unknown>): AnalyticsSearch => {
    const period = oneOf(periods, search.period);
    const metric = oneOf(metrics, search.metric);
    const breakdown = oneOf(breakdowns, search.breakdown);
    return {
      ...(typeof search.program === "string" && { program: search.program }),
      ...(period && period !== "30" && { period }),
      ...(typeof search.compare === "boolean" && { compare: search.compare }),
      ...(metric && metric !== "signups" && { metric }),
      ...(breakdown && breakdown !== "programs" && { breakdown }),
    };
  },
  // A Project of another Workspace shows the not-found view, and a stale
  // Program list loads again before the page reads it.
  loader: async ({
    context: { queryClient, workspaceId },
    params: { projectId },
  }) => {
    await queryClient
      .fetchQuery(consoleQuery(workspaceId, "program.getAll", {}, projectId))
      .catch(projectLoadError);
  },
  component: AnalyticsPage,
});

/** What the chart asks for each metric. */
const metricCopy: Record<Metric, { title: string; label: string }> = {
  signups: {
    title: "How many people signed up through a referral?",
    label: "Referred signups",
  },
  purchases: {
    title: "How often do referred customers buy?",
    label: "Purchases",
  },
  revenue: {
    title: "How much did referred customers pay?",
    label: "Attributed revenue",
  },
  rewards: {
    title: "How much did your Programs reward?",
    label: "Rewards earned",
  },
};

/**
 * A money amount in major units: exact for the readout ("$1,240.50"), or
 * short for the axis ("$1.5K").
 */
const moneyFormat = (
  currency: string,
  style: "exact" | "axis",
  exponent = 2,
): ((value: number) => string) => {
  const format = new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    // As formatMinor: a bare "$" is only the currency of the locale.
    currencyDisplay: "symbol",
    ...(style === "axis"
      ? { notation: "compact", maximumFractionDigits: 1 }
      : { minimumFractionDigits: exponent, maximumFractionDigits: exponent }),
  });
  return (value) => format.format(value);
};

// The breakdowns, with the data grid, load after the page, below the fold.
const Breakdowns = lazy(() =>
  import("../../../../../../components/analytics/breakdowns").then(
    (module) => ({
      default: module.Breakdowns,
    }),
  ),
);

function AnalyticsPage() {
  const workspaceId = useUrlWorkspaceId();
  const { projectId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const period: Period = search.period ?? "30";
  const days = Number(period);
  // Weekly points read as a trend over 90 days.
  const grain = days === 90 ? "week" : "day";
  const metric: Metric = search.metric ?? "signups";
  // One Program: no Program filter and no breakdown by Program.
  const manyPrograms = useHasManyPrograms(projectId);
  const breakdown: Breakdown =
    search.breakdown ?? (manyPrograms ? "programs" : "referrers");
  const compare = search.compare ?? true;
  const data = useAnalyticsData(projectId, {
    days,
    program: search.program,
    grain,
  });
  const setSearch = (next: Partial<AnalyticsSearch>) =>
    void navigate({ search: (previous) => ({ ...previous, ...next }) });

  if (data.isLoading) return <PageSkeleton />;
  if (data.error) throw data.error;

  const header = (
    <PageHeader
      title="Analytics"
      description="Is the program growing, and what drives it?"
      actions={
        data.programs.length > 0 && (
          <>
            {manyPrograms && (
              <FilterSelect
                label="Program"
                allLabel="All programs"
                value={data.programId}
                options={data.programs.map((program) => ({
                  value: program.id,
                  label: program.name,
                }))}
                onChange={(program) => setSearch({ program })}
              />
            )}
            <SegmentedControl
              label="Date range"
              value={period}
              options={periods}
              onChange={(value) =>
                setSearch({ period: value === "30" ? undefined : value })
              }
            />
            <label className="text-muted-foreground flex h-7 items-center gap-2 text-[12px]">
              <Switch
                size="sm"
                checked={compare}
                onCheckedChange={(checked) => setSearch({ compare: checked })}
              />
              Compare to previous
            </label>
          </>
        )
      }
    />
  );

  // A Project of loyalty Programs has rewards but no referrals: it shows
  // its rewards rather than the referral empty state.
  if (data.programs.length === 0 || (!data.hasReferrals && !data.hasRewards))
    return (
      <div className="flex-1 space-y-3 overflow-auto p-5">
        {header}
        <EmptyState
          icon={<BarChart3 />}
          title={
            data.programs.length === 0
              ? "Analytics starts with your first Program"
              : "Analytics starts with the first referral"
          }
          description={
            data.programs.length === 0
              ? "Create a Program, then embed its Widget so your customers can refer. Signups, purchases, revenue, and rewards show here."
              : "Signups, purchases, revenue, and rewards show here once people refer through your Programs. Embed the Widget to give your customers their links."
          }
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
      </div>
    );

  const hint = (item: MetricData, complete: string) =>
    item.since ? `Since ${formatDay(item.since)} only` : complete;
  const selected = data[metric];
  const sameLength = `${days} days`;
  const bucketLabels = data.buckets.map((bucket) =>
    grain === "week"
      ? `${formatDay(bucket.start)} - ${formatDay(new Date(bucket.end.getTime() - 1))}`
      : formatDay(bucket.start),
  );
  const isMoney = metric === "revenue" || metric === "rewards";
  const currency = selected.currency;
  const format = isMoney
    ? moneyFormat(currency?.code ?? "USD", "exact", currency?.exponent)
    : formatCount;
  const axisFormat = isMoney
    ? moneyFormat(currency?.code ?? "USD", "axis")
    : formatCount;
  const otherCurrencies =
    isMoney &&
    sumByCurrency(selected.money ?? []).some(
      (total) => total.currency !== currency?.code,
    );
  const showPrevious = compare && selected.previousSeries !== undefined;
  const chartDescription = [
    `${grain === "week" ? "By week" : "By day"}, last ${sameLength}`,
    otherCurrencies &&
      `in ${currency?.code}; other currencies are in the totals`,
    compare &&
      (showPrevious
        ? `dashed: the ${sameLength} before`
        : "the previous period is not loaded"),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="flex-1 space-y-3 overflow-auto p-5">
      {header}

      <PartialNote data={data} />

      {/* No sparklines: the chart below is the one trend of the page. */}
      <KpiStrip
        compare={compare}
        className="lg:grid-cols-3 xl:grid-cols-5"
        items={[
          {
            id: "signups",
            label: "Referred signups",
            hint: hint(data.signups, `Last ${sameLength}`),
            icon: <UserPlus />,
            accent: "chart-1",
            value: formatCount(data.signups.count),
            change: data.signups.change,
          },
          {
            id: "purchases",
            label: "Purchases",
            hint: hint(data.purchases, "By referred customers"),
            icon: <ShoppingBag />,
            accent: "chart-2",
            value: formatCount(data.purchases.count),
            change: data.purchases.change,
          },
          {
            id: "revenue",
            label: "Attributed revenue",
            hint: hint(data.revenue, "Paid by referred customers"),
            icon: <Banknote />,
            accent: "chart-3",
            value: <MoneyTotal items={data.revenue.money ?? []} />,
            change: data.revenue.change,
          },
          {
            id: "rewards",
            label: "Rewards earned",
            hint: hint(data.rewards, "Net of voids"),
            icon: <Gift />,
            accent: "chart-4",
            value: <MoneyTotal items={data.rewards.money ?? []} />,
            change: data.rewards.change,
          },
          {
            id: "return",
            label: "Return on rewards",
            hint: data.returnOnRewards.complete
              ? "Revenue ÷ referral rewards"
              : "From the loaded records",
            icon: <Repeat />,
            accent: "chart-2",
            value: formatReturn(data.returnOnRewards.ratios),
            change: data.returnOnRewards.change,
          },
        ]}
      />

      <ReportCard
        title={metricCopy[metric].title}
        description={chartDescription}
        control={
          <SegmentedControl
            label="Chart metric"
            value={metric}
            options={metrics}
            onChange={(value) =>
              setSearch({ metric: value === "signups" ? undefined : value })
            }
          />
        }
      >
        <div className="p-4">
          <MetricChart
            label={metricCopy[metric].label}
            values={selected.series}
            {...(showPrevious && {
              previous: selected.previousSeries,
              previousLabel: `Previous ${sameLength}`,
              previousTotal: totalText(selected, metric, true),
            })}
            total={totalText(selected, metric, false)}
            labels={bucketLabels}
            format={format}
            axisFormat={axisFormat}
            color={
              metric === "signups"
                ? "chart-1"
                : metric === "purchases"
                  ? "chart-2"
                  : metric === "revenue"
                    ? "chart-3"
                    : "chart-4"
            }
          />
        </div>
      </ReportCard>

      <Suspense fallback={<Skeleton className="h-80 rounded-xl" />}>
        <Breakdowns
          data={data}
          breakdown={breakdown}
          days={days}
          projectId={projectId}
          onBreakdown={(value) =>
            setSearch({ breakdown: value === "programs" ? undefined : value })
          }
          showPrograms={manyPrograms}
        />
      </Suspense>
    </div>
  );
}

/** The legend total of the chart: the current or the previous period. */
function totalText(item: MetricData, metric: Metric, previous: boolean) {
  const count = previous ? item.previousCount : item.count;
  const money = previous ? item.previousMoney : item.money;
  if (metric === "revenue" || metric === "rewards")
    return money ? moneyText(money) : undefined;
  return count === undefined ? undefined : formatCount(count);
}

/**
 * One line when the loaded records do not cover the period: which metric,
 * from when, and why. Changes stay hidden for those metrics.
 */
function PartialNote({ data }: { data: AnalyticsData }) {
  const notes = [
    data.signups.since &&
      `referred signups count from ${formatDay(data.signups.since)} (the ${referralLimit} newest referrals)`,
    data.purchases.since &&
      `purchases and revenue count from ${formatDay(data.purchases.since)} (the ${purchaseLimit} newest purchases)`,
    data.rewards.since &&
      `rewards count from ${formatDay(data.rewards.since)} (the ${rewardLimit} newest rewards)`,
  ].filter(Boolean);
  const unresolved = data.unresolvedReferrers;
  if (notes.length === 0 && unresolved === 0) return null;
  return (
    <div className="text-muted-foreground space-y-1 text-[12px]">
      {notes.length > 0 && (
        <p className="flex items-start gap-2">
          <Info className="mt-0.5 size-3.5 shrink-0" />
          <span>
            Partial period: {notes.join("; ")}. Older days show as gaps, and
            their changes are hidden.
          </span>
        </p>
      )}
      {/* Names resolve from the newest people only. */}
      {unresolved > 0 && (
        <p className="flex items-start gap-2">
          <Info className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {unresolved === 1
              ? "1 referrer is"
              : `${formatCount(unresolved)} referrers are`}{" "}
            not among the {peopleLimit} newest people, so Top referrers shows
            them without a name.
          </span>
        </p>
      )}
    </div>
  );
}

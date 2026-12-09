import { useState, type ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowRight,
  BarChart3,
  Banknote,
  Gift,
  ShoppingBag,
  UserPlus,
} from "lucide-react";
import { ActivityItem } from "@refref/ui/components/activity-item";
import { PersonCell } from "@refref/ui/components/cells";
import { DonutChart } from "@refref/ui/components/donut-chart";
import { EmptyState } from "@refref/ui/components/empty-state";
import { KpiStrip } from "@refref/ui/components/kpi-strip";
import { MoneyTotal } from "@refref/ui/components/money-total";
import { PageHeader } from "@refref/ui/components/page-header";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@refref/ui/components/reui/frame";
import { SegmentedControl } from "@refref/ui/components/segmented-control";
import { TrendChart } from "@refref/ui/components/trend-chart";
import { Button } from "@refref/ui/components/ui/button";
import {
  formatCount,
  formatDay,
  formatMinor,
  formatRate,
  sumByCurrency,
  type Money,
} from "@refref/ui/lib/format";
import { PageSkeleton } from "@refref/ui/components/page-states";
import { SetupChecklist } from "../../../../../components/setup-checklist";
import { projectHref, useUrlWorkspaceId } from "../../../../../lib/console";
import {
  useHomeData,
  type HomeData,
  type PeriodMetric,
} from "../../../../../lib/home-data";
import { useHasManyPrograms } from "../../../../../lib/program-dimension";

const periods = [
  { value: "7", label: "7d" },
  { value: "30", label: "30d" },
  { value: "90", label: "90d" },
] as const;
type Period = (typeof periods)[number]["value"];

export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/home",
)({
  validateSearch: (search: Record<string, unknown>): { period?: Period } =>
    search.period === "7" || search.period === "90"
      ? { period: search.period }
      : {},
  component: HomePage,
});

const change = (metric: PeriodMetric) =>
  metric.previous === undefined || metric.previous === 0
    ? undefined
    : (metric.count - metric.previous) / metric.previous;

/** The hint of a KPI: `complete` when the loaded records cover the period. */
const hint = (metric: PeriodMetric, complete: string) =>
  metric.since ? `Since ${formatDay(metric.since)} only` : complete;

/** A card of a dashboard row: header with a question and one control. */
function Card({
  title,
  description,
  control,
  footer,
  children,
  className,
}: {
  title: string;
  description?: ReactNode;
  control?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Frame spacing="sm" className={className ?? "h-full"}>
      <FrameHeader className="flex-row items-center justify-between gap-3">
        <div className="min-w-0">
          <FrameTitle className="text-[13px] font-medium">{title}</FrameTitle>
          {description && (
            <FrameDescription className="truncate text-[11px]">
              {description}
            </FrameDescription>
          )}
        </div>
        {control}
      </FrameHeader>
      <FramePanel className="flex min-h-0 flex-col p-0">
        <div className="min-h-0 flex-1">{children}</div>
        {footer && (
          <div className="mt-auto flex items-center justify-end gap-2 border-t px-3 py-2">
            {footer}
          </div>
        )}
      </FramePanel>
    </Frame>
  );
}

function HomePage() {
  const workspaceId = useUrlWorkspaceId();
  const { projectId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const period: Period = search.period ?? "30";
  const data = useHomeData(projectId, Number(period));
  // With one Program, a split by Program says nothing: Home shows the
  // funnel by stage and what a referral is worth instead.
  const manyPrograms = useHasManyPrograms(projectId);
  const [funnelMode, setFunnelMode] = useState<"program" | "combined">(
    "program",
  );
  const href = (page: string) => projectHref(workspaceId, projectId, page);

  if (data.isLoading) return <PageSkeleton />;
  if (data.error) throw data.error;

  // A Project of loyalty Programs has rewards but no referrals.
  const showReports = data.checklist.referral || data.hasRewards;
  const totalSignups = data.funnel.reduce((sum, item) => sum + item.signups, 0);
  const totalPaid = data.funnel.reduce((sum, item) => sum + item.paid, 0);
  // Signups whose stage is known: an older referral may have bought before
  // the newest loaded purchases.
  const totalKnown = data.funnel.reduce((sum, item) => sum + item.known, 0);

  return (
    <div className="flex-1 space-y-3 overflow-auto p-5">
      <PageHeader
        title="Home"
        description="How your programs are doing."
        actions={
          <SegmentedControl
            label="Period"
            value={period}
            options={periods}
            onChange={(value) =>
              void navigate({
                search: { period: value === "30" ? undefined : value },
              })
            }
          />
        }
      />

      <SetupChecklist projectId={projectId} steps={data.checklist} />

      {showReports ? (
        <KpiStrip
          items={[
            {
              id: "signups",
              label: "Referred signups",
              hint: hint(data.signups, `Last ${period} days`),
              icon: <UserPlus />,
              accent: "chart-1",
              value: formatCount(data.signups.count),
              change: change(data.signups),
              trend: data.signups.daily,
            },
            {
              id: "purchases",
              label: "Purchases",
              hint: hint(data.purchases, "By referred customers"),
              icon: <ShoppingBag />,
              accent: "chart-2",
              value: formatCount(data.purchases.count),
              change: change(data.purchases),
              trend: data.purchases.daily,
            },
            {
              id: "revenue",
              label: "Attributed revenue",
              hint: hint(data.revenue, "Paid by referred customers"),
              icon: <Banknote />,
              accent: "chart-3",
              value: <MoneyTotal items={data.revenue.money ?? []} />,
              trend: data.revenue.daily,
            },
            {
              id: "rewards",
              label: "Rewards earned",
              hint: hint(data.rewards, "Net of voids"),
              icon: <Gift />,
              accent: "chart-4",
              value: <MoneyTotal items={data.rewards.money ?? []} />,
              trend: data.rewards.daily,
            },
          ]}
        />
      ) : null}

      <div className="grid grid-cols-1 items-stretch gap-3 xl:grid-cols-3">
        {showReports ? (
          <Card
            className="h-full xl:col-span-2"
            title="Where do referred signups convert?"
            description={`Signed up through a referral, then paid, in the last ${period} days`}
            control={
              manyPrograms && (
                <SegmentedControl
                  label="Funnel grouping"
                  value={funnelMode}
                  options={[
                    { value: "program", label: "By Program" },
                    { value: "combined", label: "Combined" },
                  ]}
                  onChange={setFunnelMode}
                />
              )
            }
            footer={
              <>
                <Button
                  size="sm"
                  variant="outline"
                  render={<Link to={href("analytics")} />}
                  nativeButton={false}
                >
                  Open Analytics
                </Button>
                <Button
                  size="sm"
                  render={<Link to={href("referrals")} />}
                  nativeButton={false}
                >
                  View referrals <ArrowRight />
                </Button>
              </>
            }
          >
            <div className="flex h-full flex-col gap-5 p-4">
              <div className="flex items-end gap-6">
                <div>
                  <div className="text-muted-foreground text-[11px]">
                    Signup to paid
                  </div>
                  <div className="font-heading text-[32px] leading-none font-semibold tabular-nums">
                    {formatRate(totalPaid, totalKnown)}
                  </div>
                </div>
                <div className="text-muted-foreground pb-1 text-[12px]">
                  <span className="text-foreground font-medium tabular-nums">
                    {formatCount(totalPaid)}
                  </span>{" "}
                  of{" "}
                  <span className="text-foreground font-medium tabular-nums">
                    {formatCount(totalKnown)}
                  </span>{" "}
                  referred signups paid
                  {totalKnown < totalSignups &&
                    `; ${formatCount(totalSignups - totalKnown)} older ones may have paid before the newest loaded purchases`}
                </div>
              </div>
              {manyPrograms ? (
                <FunnelBars
                  items={
                    funnelMode === "combined"
                      ? [
                          {
                            programId: "all",
                            name: "All Programs",
                            signups: totalSignups,
                            paid: totalPaid,
                            known: totalKnown,
                          },
                        ]
                      : data.funnel
                  }
                />
              ) : (
                <StageBars
                  stages={[
                    {
                      id: "signed-up",
                      label: "Signed up",
                      count: totalSignups,
                    },
                    {
                      id: "paid",
                      label: "Paid",
                      count: totalPaid,
                      base: totalKnown,
                    },
                    {
                      id: "repeat",
                      label: "Bought again",
                      count: data.repeatBuyers,
                    },
                  ]}
                />
              )}
              <TrendChart
                className="mt-auto border-t pt-4"
                startLabel={formatDay(data.periodStart)}
                endLabel="Today"
                series={[
                  {
                    id: "signups",
                    label: "Referred signups",
                    values: data.signups.daily,
                    color: "chart-1",
                  },
                  {
                    id: "purchases",
                    label: "Purchases",
                    values: data.purchases.daily,
                    color: "chart-3",
                  },
                ]}
              />
            </div>
          </Card>
        ) : (
          <EmptyState
            className="xl:col-span-3"
            icon={<BarChart3 />}
            title="Reports start with the first referral"
            description="Signups, purchases, revenue, and rewards show here once people refer through your Programs."
          />
        )}

        <div className="flex flex-col gap-3">
          {showReports && !manyPrograms && (
            <Card
              className="flex-1"
              title="What is a referral worth?"
              description={`Last ${period} days`}
            >
              <ReferralWorth
                revenue={data.revenue.money ?? []}
                rewards={data.rewards.money ?? []}
                purchases={data.purchases.count}
                signups={data.signups.count}
              />
            </Card>
          )}
          {showReports && manyPrograms && (
            <Card
              className="flex-1"
              title="Where do referrals come from?"
              description={`By Program, last ${period} days`}
            >
              <div className="flex h-full items-center p-4">
                {data.funnel.length === 0 ? (
                  <p className="text-muted-foreground text-[13px]">
                    No referrals in this period.
                  </p>
                ) : (
                  <DonutChart
                    centerLabel="Referrals"
                    slices={data.funnel.map((item) => ({
                      id: item.programId,
                      label: item.name,
                      value: item.signups,
                    }))}
                  />
                )}
              </div>
            </Card>
          )}
        </div>
      </div>

      {showReports && (
        <div className="grid grid-cols-1 items-stretch gap-3 xl:grid-cols-2">
          <Card
            title="Who drives revenue?"
            description={`Top referrers, last ${period} days`}
            footer={
              <Button
                size="sm"
                variant="ghost"
                render={<Link to={href("participants")} />}
                nativeButton={false}
              >
                All customers <ArrowRight />
              </Button>
            }
          >
            <TopReferrers
              referrers={data.topReferrers}
              href={(id) => href(`participants/${id}`)}
            />
          </Card>
          <Card
            title="What just happened?"
            description="Referrals, purchases, and rewards, newest first"
            footer={
              <Button
                size="sm"
                variant="ghost"
                render={<Link to={href("referrals")} />}
                nativeButton={false}
              >
                All referrals <ArrowRight />
              </Button>
            }
          >
            {data.activity.length === 0 ? (
              <p className="text-muted-foreground p-4 text-[13px]">
                Activity shows here when the first referral arrives.
              </p>
            ) : (
              <ul className="h-[18rem] divide-y overflow-y-auto px-4">
                {data.activity.map((item) => (
                  <ActivityItem key={item.id} tone={item.tone} at={item.at}>
                    {item.text}
                  </ActivityItem>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

/**
 * The funnel of one Program by stage: each bar is a share of the signups,
 * and each stage shows how many of the stage before it went on.
 */
function StageBars({
  stages,
}: {
  /** `base` is what the rate of a stage counts from: the stage before by default. */
  stages: { id: string; label: string; count: number; base?: number }[];
}) {
  const first = stages[0]?.count ?? 0;
  if (first === 0)
    return (
      <p className="text-muted-foreground text-[13px]">
        No referred signups in this period.
      </p>
    );
  return (
    <div className="space-y-4">
      {stages.map((stage, index) => {
        const before = stage.base ?? stages[index - 1]?.count;
        return (
          <div key={stage.id} className="space-y-1.5 text-[13px]">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate font-medium">{stage.label}</span>
              <span className="text-muted-foreground shrink-0 text-[12px] tabular-nums">
                <span className="text-foreground font-medium">
                  {formatCount(stage.count)}
                </span>
                {before !== undefined &&
                  ` · ${formatRate(stage.count, before)} of the stage before`}
              </span>
            </div>
            <div className="bg-muted relative h-2.5 overflow-hidden rounded-full">
              <div
                className="bg-brand-gradient absolute inset-y-0 left-0 rounded-full"
                style={{ width: `${(stage.count / first) * 100}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Signups and paid customers per Program: a bar each, paid on top. */
function FunnelBars({
  items,
}: {
  items: {
    programId: string;
    name: string;
    signups: number;
    paid: number;
    known: number;
  }[];
}) {
  if (items.length === 0 || items.every((item) => item.signups === 0))
    return (
      <p className="text-muted-foreground text-[13px]">
        No referred signups in this period.
      </p>
    );
  const max = Math.max(...items.map((item) => item.signups), 1);
  return (
    <div className="space-y-4">
      {items.map((item) => (
        <div key={item.programId} className="space-y-1.5 text-[13px]">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate font-medium">{item.name}</span>
            <span className="text-muted-foreground shrink-0 text-[12px] tabular-nums">
              <span className="text-foreground font-medium">{item.paid}</span>{" "}
              of {item.signups} paid · {formatRate(item.paid, item.known)}
            </span>
          </div>
          <div className="bg-muted relative h-2.5 overflow-hidden rounded-full">
            <div
              className="bg-foreground/20 absolute inset-y-0 left-0 rounded-full"
              style={{ width: `${(item.signups / max) * 100}%` }}
            />
            <div
              className="bg-brand-gradient absolute inset-y-0 left-0 rounded-full"
              style={{ width: `${(item.paid / max) * 100}%` }}
            />
          </div>
        </div>
      ))}
      <div className="text-muted-foreground flex items-center gap-4 pt-1 text-[11px]">
        <span className="flex items-center gap-1.5">
          <span className="bg-brand-gradient size-2 rounded-full" /> Paid
        </span>
        <span className="flex items-center gap-1.5">
          <span className="bg-foreground/20 size-2 rounded-full" /> Signed up
        </span>
      </div>
    </div>
  );
}

/**
 * Revenue and reward cost per referral, and what each unit of reward brings
 * back. The ratios need one currency; mixed totals show a note instead.
 */
function ReferralWorth({
  revenue,
  rewards,
  purchases,
  signups,
}: {
  revenue: Money[];
  rewards: Money[];
  purchases: number;
  signups: number;
}) {
  const revenueTotals = sumByCurrency(revenue);
  const rewardTotals = sumByCurrency(rewards);
  const income = revenueTotals[0];
  const cost = rewardTotals[0];
  if (
    revenueTotals.length > 1 ||
    rewardTotals.length > 1 ||
    (income && cost && income.currency !== cost.currency)
  )
    return (
      <p className="text-muted-foreground p-4 text-[13px]">
        Shown when revenue and rewards are in one currency.
      </p>
    );
  const per = (total: Money | undefined, count: number) =>
    total && count > 0
      ? formatMinor(
          total.amount / BigInt(count),
          total.currency,
          total.exponent,
        )
      : "-";
  const rows = [
    {
      id: "revenue",
      label: "Revenue per purchase",
      hint: `${formatCount(purchases)} purchases by referred customers`,
      value: per(income, purchases),
    },
    {
      id: "cost",
      label: "Reward cost per signup",
      hint: `${formatCount(signups)} referred signups`,
      value: per(cost, signups),
    },
    {
      id: "return",
      label: "Return on rewards",
      hint: "Revenue for each unit paid in rewards",
      value:
        income && cost && cost.amount > 0n
          ? `${(Number(income.amount) / Number(cost.amount)).toFixed(1)}x`
          : "-",
    },
  ];
  return (
    <dl className="divide-y px-4">
      {rows.map((row) => (
        <div
          key={row.id}
          className="flex items-center justify-between gap-3 py-3"
        >
          <div className="min-w-0">
            <dt className="text-[13px] font-medium">{row.label}</dt>
            <dd className="text-muted-foreground truncate text-[11px]">
              {row.hint}
            </dd>
          </div>
          <dd className="font-heading shrink-0 text-[20px] font-semibold tabular-nums">
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The top referrers with their share of the revenue. */
function TopReferrers({
  referrers,
  href,
}: {
  referrers: HomeData["topReferrers"];
  href: (id: string) => string;
}) {
  if (referrers.length === 0)
    return (
      <p className="text-muted-foreground p-4 text-[13px]">
        No referrals in this period.
      </p>
    );
  // The bars compare revenue in the main currency only.
  const top = Math.max(...referrers.map((r) => r.mainRevenue), 1);
  return (
    <ul className="h-[18rem] divide-y overflow-y-auto">
      {referrers.map((referrer) => (
        <li key={referrer.id} className="space-y-1.5 px-4 py-2.5 text-[13px]">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <PersonCell
                id={referrer.id}
                name={referrer.name}
                email={referrer.email}
                render={<Link to={href(referrer.id)} />}
              />
            </div>
            <div className="text-right leading-tight">
              <MoneyTotal items={referrer.revenue} className="font-medium" />
              <div className="text-muted-foreground text-[11px]">
                {referrer.referred} referred · {referrer.paid} paid
              </div>
            </div>
          </div>
          <div className="bg-muted ml-9 h-1 overflow-hidden rounded-full">
            <div
              className="bg-chart-1 h-1 rounded-full"
              style={{
                width: `${(referrer.mainRevenue / top) * 100}%`,
              }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

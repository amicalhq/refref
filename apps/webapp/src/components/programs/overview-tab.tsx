import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  Banknote,
  Check,
  Gift,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { KpiStrip } from "@refref/ui/components/kpi-strip";
import { MoneyTotal } from "@refref/ui/components/money-total";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@refref/ui/components/reui/frame";
import { SegmentedControl } from "@refref/ui/components/segmented-control";
import { Button } from "@refref/ui/components/ui/button";
import {
  formatCount,
  formatDay,
  formatRate,
  quantityText,
  type Money,
} from "@refref/ui/lib/format";
import { cn } from "@refref/ui/lib/utils";
import type { ConsoleResponse } from "@refref/api-contracts/apps/v1";
import { useConsoleQuery, useUrlWorkspaceId } from "../../lib/console";
import { useProgramActivity } from "./program-activity";
import { ruleSentence, type BenefitRule, type Program } from "./program-model";

const periods = [
  { value: "30", label: "30d" },
  { value: "90", label: "90d" },
  { value: "all", label: "All" },
] as const;
type Period = (typeof periods)[number]["value"];

const change = (current: number, previous: number | undefined) =>
  previous ? (current - previous) / previous : undefined;

const money = (items: Money[]) =>
  items.length === 0 ? "0" : <MoneyTotal items={items} />;

/**
 * The period of a count: `period`, or "Since <day> only" when the loaded
 * records stop inside it, as on Analytics.
 */
const periodHint = (since: Date | undefined, period: string) =>
  since ? `Since ${formatDay(since)} only` : period;

/** A card of the overview: a question as its title, one control, actions at the bottom. */
function Card({
  title,
  description,
  control,
  footer,
  children,
  className,
}: {
  title: string;
  description?: string;
  control?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Frame spacing="sm" className={cn("h-full min-w-0", className)}>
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

/**
 * Is the Program working? Its counts and trend, where referrals stop (or
 * which rules pay, for loyalty), and what it pays now. The counts come from
 * `analytics.summary`; trends and money from the newest loaded records.
 */
export function OverviewTab({
  projectId,
  program,
}: {
  projectId: string;
  program: Program;
}) {
  const workspaceId = useUrlWorkspaceId();
  const [period, setPeriod] = useState<Period>("30");
  const summary = useConsoleQuery(
    "analytics.summary",
    { programId: program.id },
    projectId,
  );
  const rules = useConsoleQuery(
    "benefitRules.getByProgram",
    { programId: program.id },
    projectId,
  );
  const last30 = useProgramActivity(projectId, 30);
  const inPeriod = useProgramActivity(
    projectId,
    period === "all" ? undefined : Number(period),
  );
  const loaded = !last30.isLoading && !last30.error;
  const month = last30.activity(program.id);
  const recent = inPeriod.activity(program.id);
  const counts = summary.data;
  const loyalty = program.kind === "loyalty";
  // A breakdown counts only what every list it reads covers.
  const cutOff = (
    loyalty
      ? [recent.since.rewards]
      : [recent.since.purchases, recent.since.rewards]
  )
    .filter((date) => date !== undefined)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  const periodText = cutOff
    ? `since ${formatDay(cutOff)} only`
    : period === "all"
      ? "all loaded records"
      : `the last ${period} days`;
  const tab = (name: "rules" | "widget" | "tracking") => ({
    tab: name,
  });
  const params = { workspaceId, projectId, id: program.id };

  // The setup checklist shows until the Program has earned its first
  // reward, so a new Program always says what to do next.
  const setup =
    counts && rules.data && program.status === "active"
      ? [
          {
            id: "rules",
            label: "Set the rewards",
            hint: "Who earns what, as sentences.",
            done: rules.data.length > 0,
            link: tab("rules"),
          },
          {
            id: "install",
            label: loyalty
              ? "Enroll your members"
              : "Install the Widget and enroll customers",
            hint: "From your server, or one at a time on a customer's page.",
            done: counts.enrollments > 0,
            link: tab(loyalty ? "tracking" : "widget"),
          },
          ...(loyalty
            ? []
            : [
                {
                  id: "referral",
                  label: "Get the first referral",
                  hint: "Someone joins through a shared link or code.",
                  done: counts.referrals > 0,
                  link: undefined,
                },
              ]),
          {
            id: "reward",
            label: "See the first reward earned",
            hint: "Your server sends the event that a rule rewards.",
            done: counts.earnedRewards > 0,
            link: undefined,
          },
        ]
      : undefined;
  const setupDone = setup?.filter((item) => item.done).length ?? 0;
  const showSetup = setup !== undefined && setupDone < setup.length;

  return (
    <div className="space-y-3">
      {showSetup && (
        <section
          aria-label="Setup"
          className="bg-card overflow-hidden rounded-xl border"
        >
          <div className="flex items-center justify-between gap-3 border-b px-4 py-2.5">
            <div>
              <div className="text-[13px] font-medium">
                Get this Program live
              </div>
              <div className="text-muted-foreground text-[11px]">
                {setupDone} of {setup.length} done
              </div>
            </div>
            <div className="bg-muted h-1.5 w-32 overflow-hidden rounded-full">
              <div
                className="bg-brand-gradient h-full rounded-full transition-[width]"
                style={{ width: `${(setupDone / setup.length) * 100}%` }}
              />
            </div>
          </div>
          <ol className="divide-y">
            {setup.map((item) => (
              <li
                key={item.id}
                className="flex items-center gap-3 px-4 py-2.5 text-[13px]"
              >
                <span
                  aria-hidden
                  className={cn(
                    "grid size-5 shrink-0 place-items-center rounded-full border",
                    item.done && "border-success bg-success-soft text-success",
                  )}
                >
                  {item.done && <Check className="size-3" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      "block",
                      item.done && "text-muted-foreground line-through",
                    )}
                  >
                    {item.label}
                    <span className="sr-only">
                      {item.done ? " (done)" : " (to do)"}
                    </span>
                  </span>
                  {!item.done && (
                    <span className="text-muted-foreground block text-[11px]">
                      {item.hint}
                    </span>
                  )}
                </span>
                {!item.done && item.link && (
                  <Button
                    size="sm"
                    variant="outline"
                    nativeButton={false}
                    render={
                      <Link
                        to="/$workspaceId/$projectId/programs/$id"
                        params={params}
                        search={item.link}
                      />
                    }
                  >
                    Open <ArrowRight />
                  </Button>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
      {summary.error && (
        <p role="alert" className="text-danger text-[13px]">
          {summary.error.message}
        </p>
      )}
      <KpiStrip
        items={
          loyalty
            ? [
                {
                  id: "members",
                  label: "Members",
                  hint: "Enrollments in all",
                  icon: <Users />,
                  accent: "chart-1",
                  value: counts ? formatCount(counts.enrollments) : "-",
                },
                {
                  id: "rewards",
                  label: "Rewards earned",
                  hint: `${periodHint(month.since.rewards, "Last 30 days")}, voids excluded`,
                  icon: <Gift />,
                  accent: "chart-2",
                  value: loaded ? formatCount(month.rewards) : "-",
                  change: change(month.rewards, month.previous.rewards),
                  trend: loaded ? month.rewardsDaily : undefined,
                },
                {
                  id: "value",
                  label: "Reward value",
                  hint: periodHint(month.since.rewards, "Last 30 days"),
                  icon: <Banknote />,
                  accent: "chart-3",
                  value: loaded ? money(month.rewardValue) : "-",
                },
                {
                  id: "rewarded",
                  label: "Members rewarded",
                  hint: periodHint(month.since.rewards, "Last 30 days"),
                  icon: <UserCheck />,
                  accent: "chart-4",
                  value: loaded ? formatCount(month.beneficiaries) : "-",
                },
              ]
            : [
                {
                  id: "referrals",
                  label: "Referred signups",
                  hint: periodHint(month.since.referrals, "Last 30 days"),
                  icon: <UserPlus />,
                  accent: "chart-1",
                  value: loaded ? formatCount(month.referrals) : "-",
                  change: change(month.referrals, month.previous.referrals),
                  trend: loaded ? month.referralsDaily : undefined,
                },
                {
                  id: "enrolled",
                  label: "Customers enrolled",
                  hint: "Can share a link",
                  icon: <Users />,
                  accent: "chart-2",
                  value: counts ? formatCount(counts.enrollments) : "-",
                },
                {
                  id: "revenue",
                  label: "Attributed revenue",
                  hint: periodHint(month.since.purchases, "Last 30 days"),
                  icon: <Banknote />,
                  accent: "chart-3",
                  value: loaded ? money(month.revenue) : "-",
                },
                {
                  id: "rewards",
                  label: "Rewards earned",
                  hint: `${periodHint(month.since.rewards, "Last 30 days")}${counts ? ` · ${formatCount(counts.earnedRewards)} in all` : ""}`,
                  icon: <Gift />,
                  accent: "chart-4",
                  value: loaded ? formatCount(month.rewards) : "-",
                  change: change(month.rewards, month.previous.rewards),
                  trend: loaded ? month.rewardsDaily : undefined,
                },
              ]
        }
      />
      {counts && counts.customTotals.length > 0 && (
        <CustomTotals totals={counts.customTotals} />
      )}
      <div className="grid grid-cols-1 items-stretch gap-3 xl:grid-cols-3">
        <Card
          className="xl:col-span-2"
          title={loyalty ? "Which rules pay out?" : "Where do referrals stop?"}
          description={
            loyalty
              ? `Rewards earned by rule, ${periodText}`
              : `Referred signups, then a purchase, then the referrer's reward, ${periodText}`
          }
          control={
            <SegmentedControl
              label="Period"
              value={period}
              options={periods}
              onChange={setPeriod}
            />
          }
          footer={
            <Button
              size="sm"
              variant="ghost"
              nativeButton={false}
              render={
                loyalty ? (
                  <Link
                    to="/$workspaceId/$projectId/rewards"
                    params={{ workspaceId, projectId }}
                  />
                ) : (
                  <Link
                    to="/$workspaceId/$projectId/referrals"
                    params={{ workspaceId, projectId }}
                    search={{ program: program.id }}
                  />
                )
              }
            >
              {loyalty ? "Open rewards" : "View referrals"} <ArrowRight />
            </Button>
          }
        >
          <div className="p-4">
            {!loaded ? (
              <div className="bg-muted h-40 animate-pulse rounded-lg" />
            ) : loyalty ? (
              <RuleBars rules={rules.data ?? []} byRule={recent.byRule} />
            ) : (
              <Funnel
                stages={[
                  { label: "Referred signups", count: recent.referrals },
                  { label: "Purchased", count: recent.purchased },
                  { label: "Referrer rewarded", count: recent.rewarded },
                ]}
              />
            )}
          </div>
        </Card>
        <Card
          title="What does it pay?"
          description="The rules in effect now"
          footer={
            <Button
              size="sm"
              variant="ghost"
              nativeButton={false}
              render={
                <Link
                  to="/$workspaceId/$projectId/programs/$id"
                  params={params}
                  search={tab("rules")}
                />
              }
            >
              Edit rules <ArrowRight />
            </Button>
          }
        >
          {rules.data?.length === 0 ? (
            <p className="text-muted-foreground p-4 text-[13px]">
              No reward rules yet.
            </p>
          ) : (
            <ul className="max-h-[17rem] divide-y overflow-y-auto">
              {rules.data?.map((rule) => (
                <RuleSummary
                  key={rule.id}
                  projectId={projectId}
                  program={program}
                  rule={rule}
                />
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

/** Each stage as a bar, with the share of the stage before it. */
function Funnel({ stages }: { stages: { label: string; count: number }[] }) {
  const first = stages[0]?.count ?? 0;
  if (first === 0)
    return (
      <p className="text-muted-foreground py-10 text-center text-[13px]">
        No referred signups in this period.
      </p>
    );
  return (
    <ol className="space-y-4">
      {stages.map((stage, index) => {
        const before = stages[index - 1]?.count;
        return (
          <li key={stage.label} className="space-y-1.5 text-[13px]">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-medium">{stage.label}</span>
              <span className="text-muted-foreground text-[12px] tabular-nums">
                <span className="text-foreground font-medium">
                  {formatCount(stage.count)}
                </span>
                {before !== undefined &&
                  formatRate(stage.count, before) !== "-" &&
                  ` · ${formatRate(stage.count, before)} of the step before`}
              </span>
            </div>
            <div className="bg-muted h-2.5 overflow-hidden rounded-full">
              <div
                className="bg-brand-gradient h-full rounded-full"
                style={{ width: `${(stage.count / first) * 100}%` }}
              />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Rewards earned per rule, largest first. */
function RuleBars({
  rules,
  byRule,
}: {
  rules: BenefitRule[];
  byRule: Map<string, { count: number; value: Money[] }>;
}) {
  const rows = rules
    .map((rule) => ({
      rule,
      ...(byRule.get(rule.id) ?? { count: 0, value: [] }),
    }))
    .sort((a, b) => b.count - a.count);
  const top = Math.max(...rows.map((row) => row.count), 0);
  if (top === 0)
    return (
      <p className="text-muted-foreground py-10 text-center text-[13px]">
        No rewards earned in this period.
      </p>
    );
  return (
    <ol className="space-y-4">
      {rows.map((row) => (
        <li key={row.rule.id} className="space-y-1.5 text-[13px]">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate font-medium">{row.rule.name}</span>
            <span className="text-muted-foreground shrink-0 text-[12px] tabular-nums">
              <span className="text-foreground font-medium">
                {formatCount(row.count)}
              </span>{" "}
              · {money(row.value)}
            </span>
          </div>
          <div className="bg-muted h-2.5 overflow-hidden rounded-full">
            <div
              className="bg-brand-gradient h-full rounded-full"
              style={{ width: `${(row.count / top) * 100}%` }}
            />
          </div>
        </li>
      ))}
    </ol>
  );
}

/** A rule in effect as one sentence, from its newest terms. */
function RuleSummary({
  projectId,
  program,
  rule,
}: {
  projectId: string;
  program: Program;
  rule: BenefitRule;
}) {
  const terms = useConsoleQuery(
    "benefitRules.terms",
    { ruleId: rule.id },
    projectId,
  );
  const latest = terms.data?.[0];
  return (
    <li className="space-y-0.5 px-4 py-3 text-[13px]">
      <div className="flex items-center gap-2">
        <span className="font-medium">{rule.name}</span>
        {latest && !latest.enabled && (
          <span className="text-muted-foreground text-[11px]">Paused</span>
        )}
      </div>
      <p className="text-muted-foreground text-[12px] leading-snug">
        {latest ? ruleSentence(rule, latest, program.kind) : "Loading…"}
      </p>
    </li>
  );
}

/**
 * The custom rewards of the Program by unit: quantities of
 * one unit add up, and units never add up with each other or with money.
 */
function CustomTotals({
  totals,
}: {
  totals: ConsoleResponse<"analytics.summary">["customTotals"];
}) {
  const quantity = (value: number, unit: (typeof totals)[number]) =>
    quantityText(value, { name: unit.name, namePlural: unit.namePlural });
  return (
    <section
      aria-label="Custom rewards"
      className="bg-card rounded-xl border text-[13px]"
    >
      <h2 className="font-heading border-b px-4 py-2.5 text-[13px] font-semibold">
        Custom rewards
      </h2>
      <ul className="divide-y">
        {totals.map((unit) => (
          <li
            key={unit.customUnitId}
            className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-2.5"
          >
            <span className="font-medium">
              {quantity(unit.earnedQuantity, unit)}
            </span>
            <span className="text-muted-foreground">
              {formatCount(unit.rewardCount)}{" "}
              {unit.rewardCount === 1 ? "reward" : "rewards"} ·{" "}
              {quantity(unit.fulfilledQuantity, unit)} granted ·{" "}
              {quantity(unit.pendingQuantity, unit)} not granted yet ·{" "}
              {quantity(unit.voidedQuantity, unit)} voided
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

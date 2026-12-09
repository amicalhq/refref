import { Link } from "@tanstack/react-router";
import { ArrowRight, TriangleAlert } from "lucide-react";
import { AreaSparkline } from "@refref/ui/components/area-sparkline";
import { EntityStatus } from "@refref/ui/components/entity-status";
import { MoneyTotal } from "@refref/ui/components/money-total";
import {
  Frame,
  FrameHeader,
  FramePanel,
} from "@refref/ui/components/reui/frame";
import { Button } from "@refref/ui/components/ui/button";
import { formatCount, formatDay, type Money } from "@refref/ui/lib/format";
import type { ProgramKind } from "@refref/types";
import type { ProgramActivity } from "./program-activity";
import { useUrlWorkspaceId } from "../../lib/console";
import { kindLabels, type Program } from "./program-model";

const accents = [
  "text-chart-1",
  "text-chart-2",
  "text-chart-3",
  "text-chart-4",
] as const;

const money = (items: Money[]) =>
  items.length === 0 ? "0" : <MoneyTotal items={items} />;

/**
 * One Program in the grid: the name, kind, and status; one focal number with its 30-day trend; a
 * warning while the Program is not set up; the action at the bottom.
 */
export function ProgramCard({
  projectId,
  program,
  activity,
  index,
}: {
  projectId: string;
  program: Program & {
    kind: ProgramKind;
    enrollmentCount: number;
    referralCount: number;
  };
  /** Undefined while the records load. */
  activity: ProgramActivity | undefined;
  index: number;
}) {
  const workspaceId = useUrlWorkspaceId();

  const { status } = program;
  const loyalty = program.kind === "loyalty";
  // No contract reports a Widget load; an enrollment is the closest
  // sign that the Widget or the API is in use.
  const notInstalled = status === "active" && program.enrollmentCount === 0;
  const trend = loyalty ? activity?.rewardsDaily : activity?.referralsDaily;
  const focal = loyalty ? activity?.rewards : activity?.referrals;
  // The loaded records can stop inside the 30 days (a full page); the
  // counts are then since that day only, as on Analytics.
  const focalSince = loyalty
    ? activity?.since.rewards
    : activity?.since.referrals;
  // The second line: revenue from referred customers, or for a loyalty
  // Program the value of the rewards earned.
  const detailSince = !loyalty
    ? activity?.since.purchases
    : activity?.since.rewards;
  const sinceText = (date: Date | undefined) =>
    date ? ` since ${formatDay(date)}` : "";
  const params = { workspaceId, projectId, id: program.id };

  return (
    <Frame spacing="sm" className="h-full">
      <FrameHeader className="flex-row items-start justify-between gap-3">
        <div className="min-w-0 leading-tight">
          <Link
            to="/$workspaceId/$projectId/programs/$id"
            params={params}
            className="block truncate text-[13px] font-medium hover:underline"
          >
            {program.name}
          </Link>
          <div className="text-muted-foreground text-[11px]">
            {kindLabels[program.kind]}
          </div>
        </div>
        <EntityStatus kind="program" value={status} />
      </FrameHeader>
      <FramePanel className="flex flex-col p-0">
        <div className="flex items-end justify-between gap-3 px-4 pt-4">
          <div className="min-w-0">
            <div className="text-muted-foreground text-[11px]">
              {loyalty ? "Rewards earned" : "Referred signups"},{" "}
              {focalSince ? `since ${formatDay(focalSince)}` : "last 30 days"}
            </div>
            <div className="font-heading mt-1 text-[26px] leading-none font-semibold tabular-nums">
              {focal === undefined ? "-" : formatCount(focal)}
            </div>
          </div>
          {trend && (
            <AreaSparkline
              values={trend}
              label={`${loyalty ? "Rewards" : "Referred signups"} per day, last 30 days`}
              className={`h-10 w-32 shrink-0 ${accents[index % accents.length]}`}
            />
          )}
        </div>
        <p className="text-muted-foreground px-4 pt-2 pb-4 text-[12px] tabular-nums">
          {formatCount(program.enrollmentCount)}{" "}
          {loyalty ? "members" : "enrolled"}
          {activity && (
            <>
              {" · "}
              {!loyalty ? (
                <>
                  {money(activity.revenue)} revenue{sinceText(detailSince)}
                </>
              ) : (
                <>
                  {money(activity.rewardValue)} in rewards
                  {sinceText(detailSince)}
                </>
              )}
            </>
          )}
        </p>
        <div className="mt-auto flex items-center gap-2 border-t px-3 py-2">
          {status === "draft" ? (
            <span className="text-muted-foreground truncate text-[12px]">
              Not live yet
            </span>
          ) : notInstalled ? (
            <span className="text-warning flex min-w-0 items-center gap-1.5 text-[12px]">
              <TriangleAlert className="size-3.5 shrink-0" />
              <span className="truncate">No customer enrolled yet</span>
            </span>
          ) : loyalty ? (
            <span className="text-muted-foreground truncate text-[12px]">
              Since {formatDay(program.startDate ?? program.createdAt)}
            </span>
          ) : (
            <span className="text-muted-foreground truncate text-[12px] tabular-nums">
              {formatCount(program.referralCount)}{" "}
              {program.referralCount === 1 ? "referral" : "referrals"} in all
            </span>
          )}
          <Button
            size="sm"
            variant={notInstalled || status === "draft" ? "outline" : "ghost"}
            className="ml-auto"
            nativeButton={false}
            render={
              <Link
                to="/$workspaceId/$projectId/programs/$id"
                params={params}
                search={notInstalled ? { tab: "tracking" } : {}}
              />
            }
          >
            {status === "draft"
              ? "Continue setup"
              : notInstalled
                ? "Install"
                : "Open"}
            <ArrowRight />
          </Button>
        </div>
      </FramePanel>
    </Frame>
  );
}

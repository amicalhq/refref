import { useMemo, type ReactNode } from "react";
import { AlertCircle, Gift, RotateCw, UserRound } from "lucide-react";
import type {
  WidgetReferral,
  WidgetReward,
  WidgetRewardsSummary,
} from "@refref/api-contracts/v1";
import type { WidgetRewardStatus } from "@refref/types";
import {
  customRewardPhrase,
  formatDay,
  formatMinor,
  percent,
} from "@refref/ui/lib/format";
import { cn } from "@refref/ui/lib/utils";
import { reopenHint, type WidgetInApp } from "@refref/ui/lib/widget-app";

/**
 * What the Rewards tab shows: the first pages loading, the lists, a failed
 * load with a retry, or a session that ended (the lists that loaded stay).
 */
export type WidgetRewardsState = "loading" | "ready" | "error" | "ended";

export interface ReferralWidgetRewardsProps {
  state: WidgetRewardsState;
  summary: WidgetRewardsSummary | null;
  referrals: WidgetReferral[];
  rewards: WidgetReward[];
  /** Loads the next page of a list; absent on the last page. */
  onMoreReferrals?: () => void;
  onMoreRewards?: () => void;
  onRetry?: () => void;
  /** Opens the Share tab; absent when the participant cannot share. */
  onShare?: () => void;
  /** The offer in one line ("Give 20% off, get $50"), for the empty state. */
  offerText?: string | null;
  /**
   * The app page of a WebView: a reload has no token, so a session that
   * ended asks to open the screen again.
   */
  app?: WidgetInApp;
}

/** The English label of each status. */
const statusLabels: Record<WidgetRewardStatus, string> = {
  pending: "Pending",
  completed: "Paid",
  cancelled: "Cancelled",
};

/** The label of a Reward's status, in the words of its kind. */
function rewardStatusLabel(reward: WidgetReward) {
  if (reward.status === "completed" && reward.benefitKind !== "cash")
    return reward.benefitKind === "custom" ? "Granted" : "Applied";
  return statusLabels[reward.status];
}

/** The text color of a status. */
const tones: Record<WidgetRewardStatus, string> = {
  pending: "text-muted-foreground",
  completed: "text-success",
  cancelled: "text-muted-foreground",
};

/** "$50.00 cash", "$20.00 credit", "20% off", "1 free month". */
function rewardValue(reward: WidgetReward) {
  if (reward.money) {
    const amount = formatMinor(
      BigInt(
        reward.status === "cancelled"
          ? reward.money.amountMinor
          : reward.money.netAmountMinor,
      ),
      reward.money.currency,
      reward.money.currencyExponent,
    );
    return `${amount} ${reward.benefitKind === "cash" ? "cash" : "credit"}`;
  }
  if (reward.discount) return `${percent(reward.discount.rateBps)} off`;
  if (reward.custom)
    return customRewardPhrase(reward.custom.quantity, {
      name: reward.custom.unitName,
      namePlural: reward.custom.unitNamePlural,
    });
  return "Reward";
}

/** One row of the referrals list. */
interface ActivityRow {
  key: string;
  /** Sorts the rows, newest first. */
  date: string;
  icon: ReactNode;
  title: string;
  detail: string;
  value?: string;
  status: string;
  tone: string;
  struck?: boolean;
}

/** "MR" for "Maya R.". */
function initials(label: string) {
  return label
    .split(/\s+/)
    .map((part) => part.charAt(0))
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

/**
 * One list of the participant's referrals: each friend with its Rewards, a
 * friend without a Reward yet, the participant's own welcome Rewards, and
 * the Rewards whose friend is on a page that did not load.
 */
export function activityRows(
  referrals: WidgetReferral[],
  rewards: WidgetReward[],
): ActivityRow[] {
  const rewardRow = (
    reward: WidgetReward,
    icon: ReactNode,
    title: string,
    detail: string,
  ): ActivityRow => ({
    key: reward.id,
    date: reward.date,
    icon,
    title,
    detail,
    value: rewardValue(reward),
    status: rewardStatusLabel(reward),
    tone: tones[reward.status],
    struck: reward.status === "cancelled",
  });
  const byReferral = new Map<string, WidgetReward[]>();
  for (const reward of rewards)
    if (reward.role === "referrer" && reward.referralId) {
      const own = byReferral.get(reward.referralId);
      if (own) own.push(reward);
      else byReferral.set(reward.referralId, [reward]);
    }
  const shown = new Set(referrals.map((referral) => referral.id));
  const rows: ActivityRow[] = referrals.flatMap((referral) => {
    const name = referral.label ?? "Friend";
    const icon = referral.label ? (
      initials(referral.label)
    ) : (
      <UserRound className="size-4" />
    );
    const detail = `Joined ${formatDay(new Date(referral.date))}`;
    const own = byReferral.get(referral.id);
    if (!own)
      return [
        {
          key: referral.id,
          date: referral.date,
          icon,
          title: name,
          detail,
          status:
            referral.status === "cancelled" ? "Cancelled" : "No reward yet",
          tone: "text-muted-foreground",
        },
      ];
    return own.map((reward) => rewardRow(reward, icon, name, detail));
  });
  // The participant's own Rewards, and those whose friend did not load.
  for (const reward of rewards) {
    const welcome = reward.role === "referee";
    if (!welcome && reward.referralId && shown.has(reward.referralId)) continue;
    const day = formatDay(new Date(reward.date));
    rows.push(
      rewardRow(
        reward,
        <Gift className="size-4" />,
        welcome ? "Welcome reward" : "Friend",
        welcome ? day : `For referring a friend · ${day}`,
      ),
    );
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

function Row({ row }: { row: ActivityRow }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <span
        aria-hidden="true"
        className="bg-muted text-muted-foreground grid size-8 shrink-0 place-items-center rounded-full text-xs font-semibold"
      >
        {row.icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{row.title}</p>
        <p className="text-muted-foreground truncate text-xs">{row.detail}</p>
      </div>
      <div className="shrink-0 text-right">
        {row.value && (
          <p
            className={cn(
              "text-sm font-medium tabular-nums",
              row.struck && "line-through decoration-1",
            )}
          >
            {row.value}
          </p>
        )}
        <p className={cn("text-xs", row.tone)}>{row.status}</p>
      </div>
    </li>
  );
}

/** A notice of why the lists stopped. */
function Notice({
  children,
  action,
}: {
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role="status"
      className="border-border flex items-start gap-2.5 rounded-[min(var(--radius),12px)] border px-3 py-2.5 text-sm"
    >
      <AlertCircle
        className="text-primary mt-0.5 size-4 shrink-0"
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="leading-snug">{children}</p>
        {action}
      </div>
    </div>
  );
}

function Loading() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading your rewards"
      className="space-y-3"
    >
      <div className="bg-muted h-24 animate-pulse rounded-[min(var(--radius),12px)]" />
      {[0, 1, 2].map((key) => (
        <div key={key} className="flex items-center gap-3 py-1">
          <div className="bg-muted size-8 animate-pulse rounded-full" />
          <div className="flex-1 space-y-1.5">
            <div className="bg-muted h-3 w-2/3 animate-pulse rounded" />
            <div className="bg-muted h-2.5 w-1/3 animate-pulse rounded" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** The totals: what the participant earned, and how many friends joined. */
function EarningsCard({ summary }: { summary: WidgetRewardsSummary }) {
  const [main, ...others] = summary.earned;
  const friends = `${summary.referralCount} ${summary.referralCount === 1 ? "friend" : "friends"} joined`;
  return (
    <div className="bg-muted/60 rounded-[min(var(--radius),12px)] p-3">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-muted-foreground text-xs">
            {main ? "Total earned" : "Rewards"}
          </p>
          <p className="truncate text-2xl leading-tight font-semibold tabular-nums">
            {main
              ? formatMinor(
                  BigInt(main.netAmountMinor),
                  main.currency,
                  main.currencyExponent,
                )
              : summary.rewardCount}
          </p>
          {others.map((other) => (
            <p
              key={other.currency}
              className="text-muted-foreground text-xs tabular-nums"
            >
              +{" "}
              {formatMinor(
                BigInt(other.netAmountMinor),
                other.currency,
                other.currencyExponent,
              )}
            </p>
          ))}
        </div>
        <p className="text-muted-foreground shrink-0 pb-1 text-xs">{friends}</p>
      </div>
    </div>
  );
}

/**
 * The Rewards tab of the Widget: the earnings card and one list of the
 * participant's referrals with their Rewards. A Reward names its referee
 * only by the short name of its referral.
 */
export function ReferralWidgetRewards({
  state,
  summary,
  referrals,
  rewards,
  onMoreReferrals,
  onMoreRewards,
  onRetry,
  onShare,
  offerText,
  app,
}: ReferralWidgetRewardsProps) {
  const rows = useMemo(
    () => activityRows(referrals, rewards),
    [referrals, rewards],
  );
  if (state === "loading") return <Loading />;
  if (state === "error" && rewards.length === 0 && referrals.length === 0)
    return (
      <Notice
        action={
          onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="text-primary inline-flex items-center gap-1 text-sm font-medium hover:underline"
            >
              <RotateCw className="size-3.5" aria-hidden="true" />
              Try again
            </button>
          )
        }
      >
        Your rewards could not load.
      </Notice>
    );

  const empty = rewards.length === 0 && referrals.length === 0;
  const more =
    onMoreReferrals || onMoreRewards
      ? () => {
          onMoreReferrals?.();
          onMoreRewards?.();
        }
      : undefined;

  return (
    <div className="flex flex-col gap-(--widget-space)">
      {state === "ended" && (
        <Notice>
          Your session ended. {app ? reopenHint : "Reload the page"} to see new
          rewards.
        </Notice>
      )}
      {empty ? (
        <div className="flex flex-col items-center gap-2 py-6 text-center">
          <span
            aria-hidden="true"
            className="bg-muted text-muted-foreground grid size-11 place-items-center rounded-full"
          >
            <Gift className="size-5" />
          </span>
          <p className="text-sm font-semibold">No rewards yet</p>
          <p className="text-muted-foreground max-w-64 text-sm text-pretty">
            {offerText && `${offerText}. `}When friends join with your link,
            they show here with your rewards.
          </p>
          {onShare && (
            <button
              type="button"
              onClick={onShare}
              className="bg-primary text-primary-foreground focus-visible:ring-ring focus-visible:ring-offset-background mt-1 rounded-[min(var(--radius),10px)] px-4 py-2 text-sm font-medium outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-offset-2"
            >
              Share your link
            </button>
          )}
        </div>
      ) : (
        <>
          <EarningsCard
            summary={
              summary ?? {
                referralCount: referrals.length,
                rewardCount: rewards.length,
                earned: [],
                latestRewardAt: null,
              }
            }
          />
          <section className="space-y-1">
            <h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              Referrals
            </h3>
            <ul className="divide-border divide-y">
              {rows.map((row) => (
                <Row key={row.key} row={row} />
              ))}
            </ul>
            {more && (
              <button
                type="button"
                onClick={more}
                className="text-muted-foreground hover:text-foreground focus-visible:ring-ring w-full rounded-md py-1.5 text-xs font-medium outline-none focus-visible:ring-2"
              >
                Show more
              </button>
            )}
          </section>
        </>
      )}
    </div>
  );
}

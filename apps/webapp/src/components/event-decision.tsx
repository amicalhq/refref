import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { StatusBadge } from "@refref/ui/components/status-badge";
import { formatAgo, formatCount, formatTimestamp } from "@refref/ui/lib/format";
import {
  projectHref,
  useConsoleQuery,
  useUrlWorkspaceId,
} from "../lib/console";
import {
  attributionReasonLabels,
  evaluationReasonLabel,
  processingReasonLabels,
  touchKindLabels,
} from "../lib/event-status";

/**
 * Why an Event got its decision, from core's `diagnoseEvent` (the same
 * service as `/v1`): credited or not, the reason, the winning touch
 * and its referrer, the touches that the decision compared, and the reward
 * evaluations. It loads when it shows.
 */
export function EventDecision({
  projectId,
  eventId,
  nameOf,
}: {
  projectId: string;
  eventId: string;
  /** The display name of a participant, when the page has loaded it. */
  nameOf?: (participantId: string) => string;
}) {
  const workspaceId = useUrlWorkspaceId();
  const diagnosis = useConsoleQuery("events.diagnosis", { eventId }, projectId);
  const decision = diagnosis.data?.attribution[0];
  const referral = useConsoleQuery(
    "referrals.getById",
    { id: decision?.referralId ?? "" },
    projectId,
    { enabled: Boolean(decision?.referralId) },
  );
  const programs = useConsoleQuery("program.getAll", {}, projectId);

  if (diagnosis.isPending)
    return <p className="text-muted-foreground text-[12px]">Loading why…</p>;
  if (diagnosis.error)
    return (
      <p role="alert" className="text-danger text-[12px]">
        {diagnosis.error.message}
      </p>
    );
  const { event, evaluations } = diagnosis.data;
  const programName = (id: string | null) =>
    programs.data?.find((program) => program.id === id)?.name;
  const referrerId = referral.data?.referrerParticipantId;
  const earned = evaluations.filter((row) => row.outcome === "earned").length;
  const notEarned = evaluations.filter((row) => row.outcome === "no_reward");

  const rows: [string, ReactNode][] = [];
  if (decision?.touch)
    rows.push([
      "Winning touch",
      <span key="touch">
        {touchKindLabels[decision.touch.kind]}{" "}
        <span
          className="text-muted-foreground"
          title={formatTimestamp(decision.touch.occurredAt)}
        >
          {formatAgo(decision.touch.occurredAt)}
        </span>
      </span>,
    ]);
  if (decision?.referralId)
    rows.push([
      "Referrer",
      referrerId ? (
        <Link
          key="referrer"
          to={projectHref(workspaceId, projectId, `participants/${referrerId}`)}
          className="hover:underline"
        >
          {nameOf?.(referrerId) ?? referrerId}
        </Link>
      ) : (
        "Loading…"
      ),
    ]);
  if (decision?.programId)
    rows.push(["Program", programName(decision.programId) ?? "Program"]);
  if (decision?.touchCounts && decision.outcome === "unattributed")
    rows.push([
      "Touches",
      `${formatCount(decision.touchCounts.candidate)} found · ${formatCount(decision.touchCounts.eligible)} eligible · ${formatCount(decision.touchCounts.selfExcluded)} their own`,
    ]);
  if (evaluations.length > 0)
    rows.push([
      "Rewards",
      <span key="rewards">
        {formatCount(earned)} earned
        {notEarned.length > 0 && (
          <span className="text-muted-foreground">
            {" "}
            · {formatCount(notEarned.length)} not earned:{" "}
            {[
              ...new Set(
                notEarned.map((row) => evaluationReasonLabel(row.reason)),
              ),
            ].join("; ")}
          </span>
        )}
      </span>,
    ]);

  return (
    <div className="space-y-2 text-[12px]">
      <div className="flex flex-wrap items-center gap-2">
        {decision ? (
          decision.outcome === "attributed" ? (
            <StatusBadge tone="success" shape="done">
              Credited
            </StatusBadge>
          ) : (
            <StatusBadge tone="muted" shape="stopped">
              Not credited
            </StatusBadge>
          )
        ) : (
          <StatusBadge tone="info" shape="waiting">
            No decision yet
          </StatusBadge>
        )}
        <span>
          {decision
            ? attributionReasonLabels[decision.reason]
            : event.processingReason
              ? `${processingReasonLabels[event.processingReason]}. A waiting event is not a missed referral.`
              : "RefRef has not decided this event yet."}
        </span>
      </div>
      {rows.length > 0 && (
        <dl className="divide-y rounded-md border">
          {rows.map(([label, value]) => (
            <div
              key={label}
              className="grid grid-cols-[6.5rem_1fr] items-center gap-2 px-3 py-1.5"
            >
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

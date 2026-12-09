import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { EntityStatus } from "@refref/ui/components/entity-status";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@refref/ui/components/reui/frame";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import { formatAgo, formatTimestamp } from "@refref/ui/lib/format";
import {
  projectHref,
  useConsoleQuery,
  useUrlWorkspaceId,
} from "../../lib/console";
import { serverEventsSummary } from "../../lib/event-status";

/** The pages of the Developers tabs, as search parameters. */
export type DeveloperTab =
  "overview" | "events" | "api-keys" | "secrets" | "webhooks";

/**
 * Is the integration working? One row per source with its status, and the
 * setup steps while nothing has arrived. Core reports no last-event or
 * error-rate summary, so the server row reads the newest
 * page of events, and the Widget has no signal at all.
 */
export function DevelopersOverview({
  projectId,
  tabLink,
}: {
  projectId: string;
  tabLink: (tab: DeveloperTab) => ReactNode;
}) {
  const workspaceId = useUrlWorkspaceId();
  const events = useConsoleQuery("events.getAll", { offset: 0 }, projectId);
  const summary = events.data ? serverEventsSummary(events.data) : undefined;
  const showQuickstart = summary?.status === "not_set_up";

  return (
    <div className="max-w-3xl space-y-3">
      <Frame spacing="sm">
        <FrameHeader>
          <FrameTitle className="text-[13px] font-medium">
            Is the integration working?
          </FrameTitle>
          <FrameDescription className="text-[11px]">
            Each source that sends RefRef data, and when it last did.
          </FrameDescription>
        </FrameHeader>
        <FramePanel className="divide-y p-0">
          <SourceRow
            title="Server events"
            detail={
              events.error ? (
                <span role="alert" className="text-danger">
                  {events.error.message}
                </span>
              ) : !summary ? (
                <Skeleton className="h-3 w-48" />
              ) : summary.last ? (
                <>
                  Last event{" "}
                  <span title={formatTimestamp(summary.last)}>
                    {formatAgo(summary.last)}
                  </span>
                  {" · "}
                  {summary.errors === 0
                    ? `no errors in the ${summary.total} newest`
                    : `${summary.errors} of the ${summary.total} newest hit a processing error`}
                </>
              ) : (
                "No event received yet. Your server sends signups and purchases with a Workspace API key."
              )
            }
            status={
              summary && <EntityStatus kind="tracking" value={summary.status} />
            }
            action={tabLink("events")}
          />
          <SourceRow
            title="Widget"
            detail="RefRef does not report Widget loads yet. Each referral Program's Widget tab has its snippet."
            status={
              <span
                className="text-muted-foreground text-[12px]"
                title="Unknown: no Widget signal is recorded"
              >
                -
              </span>
            }
            action={
              <Link
                to={projectHref(workspaceId, projectId, "programs")}
                className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-[12px]"
              >
                Programs <ArrowRight className="size-3" />
              </Link>
            }
          />
        </FramePanel>
      </Frame>

      {showQuickstart && (
        <Frame spacing="sm">
          <FrameHeader>
            <FrameTitle className="text-[13px] font-medium">
              Connect your product
            </FrameTitle>
            <FrameDescription className="text-[11px]">
              Three steps; start in Sandbox.
            </FrameDescription>
          </FrameHeader>
          <FramePanel className="p-0">
            <ol className="divide-y text-[13px]">
              <Step
                index={1}
                title="Create a Sandbox API key"
                detail="Your server authenticates with it. Keep it out of browser code."
                action={tabLink("api-keys")}
              />
              <Step
                index={2}
                title="Send a signup event from your server"
                detail="Name the participant with your own user ID, and send the refref_handle cookie as identify.handle. The event then shows in the Event log."
                action={tabLink("events")}
              />
              <Step
                index={3}
                title="Install a Program"
                detail="Its Tracking tab has the landing script, which captures referral clicks; a referral Program's Widget tab has the Widget, which gives customers their link and code."
                action={
                  <Link
                    to={projectHref(workspaceId, projectId, "programs")}
                    className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-[12px]"
                  >
                    Programs <ArrowRight className="size-3" />
                  </Link>
                }
              />
            </ol>
          </FramePanel>
        </Frame>
      )}
    </div>
  );
}

function SourceRow({
  title,
  detail,
  status,
  action,
}: {
  title: string;
  detail: ReactNode;
  status: ReactNode;
  action: ReactNode;
}) {
  return (
    <div className="flex items-center gap-4 px-3 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-[13px] font-medium">
          {title}
          {status}
        </div>
        <div className="text-muted-foreground mt-0.5 text-[12px]">{detail}</div>
      </div>
      <div className="shrink-0">{action}</div>
    </div>
  );
}

function Step({
  index,
  title,
  detail,
  action,
}: {
  index: number;
  title: string;
  detail: string;
  action: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 px-3 py-3">
      <span
        aria-hidden
        className="bg-muted text-muted-foreground grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-medium tabular-nums"
      >
        {index}
      </span>
      <div className="min-w-0 flex-1">
        <div className="font-medium">{title}</div>
        <div className="text-muted-foreground text-[12px]">{detail}</div>
      </div>
      <div className="shrink-0">{action}</div>
    </li>
  );
}

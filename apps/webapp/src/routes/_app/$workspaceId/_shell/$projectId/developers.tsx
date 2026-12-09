import { lazy, Suspense } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { PageHeader } from "@refref/ui/components/page-header";
import { Tabs, TabsList, TabsTrigger } from "@refref/ui/components/ui/tabs";
import type { EventLogFilters } from "../../../../../components/developers/event-log";
import {
  DevelopersOverview,
  type DeveloperTab,
} from "../../../../../components/developers/overview";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import { eventStatuses } from "../../../../../lib/search-values";

// Each tool tab is its own chunk, so the first load stays inside the bundle
// budget; the Overview, the landing tab, is in the route chunk.
const EventLog = lazy(() =>
  import("../../../../../components/developers/event-log").then((module) => ({
    default: module.EventLog,
  })),
);
const ApiKeysPanel = lazy(() =>
  import("../../../../../components/developers/api-keys-panel").then(
    (module) => ({
      default: module.ApiKeysPanel,
    }),
  ),
);
const SecretsPanel = lazy(() =>
  import("../../../../../components/developers/secrets-panel").then(
    (module) => ({
      default: module.SecretsPanel,
    }),
  ),
);
const WebhooksPanel = lazy(() =>
  import("../../../../../components/developers/webhooks-panel").then(
    (module) => ({
      default: module.WebhooksPanel,
    }),
  ),
);

const tabs: readonly { value: DeveloperTab; label: string }[] = [
  { value: "overview", label: "Overview" },
  { value: "events", label: "Event log" },
  { value: "api-keys", label: "API keys" },
  { value: "secrets", label: "Secrets" },
  { value: "webhooks", label: "Webhooks" },
];

interface DevelopersSearch extends EventLogFilters {
  tab?: Exclude<DeveloperTab, "overview">;
}

export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/developers",
)({
  validateSearch: (search: Record<string, unknown>): DevelopersSearch => {
    const tab = tabs.find(
      (option) => option.value !== "overview" && option.value === search.tab,
    )?.value;
    const status = eventStatuses.find((value) => value === search.status);
    return {
      ...(tab && tab !== "overview" && { tab }),
      ...(typeof search.type === "string" &&
        search.type && { type: search.type }),
      ...(status && { status }),
    };
  },
  component: DevelopersPage,
});

/**
 * Developers: is the integration working, and why did an
 * event fail? One task per tab; the tab and the event filters are search
 * parameters, so a view can be shared.
 */
function DevelopersPage() {
  const { projectId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const tab: DeveloperTab = search.tab ?? "overview";
  const tabSearch = (value: DeveloperTab) => ({
    tab: value === "overview" ? undefined : value,
  });
  const tabLink = (value: DeveloperTab) => (
    <Link
      to="."
      search={tabSearch(value)}
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-[12px]"
    >
      {tabs.find((option) => option.value === value)?.label}
      <ArrowRight className="size-3" />
    </Link>
  );

  return (
    <div className="flex-1 space-y-4 overflow-auto p-5">
      <PageHeader
        title="Developers"
        description="Is the integration working, and why did an event fail?"
      />
      <Tabs value={tab}>
        <TabsList
          className="h-8 max-w-full justify-start overflow-x-auto"
          aria-label="Developer tools"
        >
          {tabs.map((option) => (
            <TabsTrigger
              key={option.value}
              value={option.value}
              className="px-2 text-[13px]"
              render={<Link to="." search={tabSearch(option.value)} />}
              nativeButton={false}
            >
              {option.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {tab === "overview" && (
        <DevelopersOverview projectId={projectId} tabLink={tabLink} />
      )}
      <Suspense fallback={<Skeleton className="h-64 rounded-xl" />}>
        {tab === "events" && (
          <EventLog
            projectId={projectId}
            filters={{ type: search.type, status: search.status }}
            onFiltersChange={(filters) =>
              void navigate({
                search: { tab: "events", ...filters },
                replace: true,
              })
            }
          />
        )}
        {tab === "api-keys" && <ApiKeysPanel />}
        {tab === "secrets" && <SecretsPanel projectId={projectId} />}
        {tab === "webhooks" && <WebhooksPanel projectId={projectId} />}
      </Suspense>
    </div>
  );
}

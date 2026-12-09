import { createFileRoute, Link, Outlet } from "@tanstack/react-router";
import { PageHeader } from "@refref/ui/components/page-header";
import { cn } from "@refref/ui/lib/utils";
import {
  tabListClass,
  tabTriggerClass,
} from "@refref/ui/components/tab-styles";
import { useUrlWorkspaceId } from "../../../../../lib/console";

const pages = [
  { label: "General", path: "general" },
  { label: "Secrets", path: "secrets" },
  { label: "Custom units", path: "custom-units" },
] as const;

/**
 * The settings of the Project of the URL: General (with the brand),
 * Secrets, and Custom units.
 */
export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/settings",
)({
  component: function ProjectSettingsLayout() {
    const workspaceId = useUrlWorkspaceId();
    const { projectId } = Route.useParams();
    return (
      <div className="mx-auto w-full max-w-(--content-max-width) min-w-0 flex-1 space-y-4 overflow-auto p-5">
        <PageHeader
          title="Project settings"
          description="The name, website, brand, referral events, credentials, and custom reward units of this Project."
        />
        <nav
          aria-label="Project settings"
          className={cn(
            tabListClass,
            "h-auto min-h-8 max-w-full flex-wrap gap-y-1",
          )}
        >
          {pages.map((page) => (
            <Link
              key={page.path}
              to={`/$workspaceId/$projectId/settings/${page.path}`}
              params={{ workspaceId, projectId }}
              activeOptions={{ exact: true }}
              activeProps={{ className: tabTriggerClass(true) }}
              inactiveProps={{ className: tabTriggerClass(false) }}
            >
              {page.label}
            </Link>
          ))}
        </nav>
        <Outlet />
      </div>
    );
  },
});

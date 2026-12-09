import { createFileRoute, Outlet } from "@tanstack/react-router";
import { GlobalSearch } from "../../../../components/global-search";
import { NotFound } from "../../../../components/not-found";
import { PageSkeleton } from "@refref/ui/components/page-states";
import { PageError } from "../../../../components/page-states";
import { consoleQuery, projectLoadError } from "../../../../lib/console";

// The URL names the Project. An unknown Project, or one of
// another Workspace, shows the not-found view; the Workspace does not
// change.
export const Route = createFileRoute("/_app/$workspaceId/_shell/$projectId")({
  loader: async ({
    context: { queryClient, workspaceId },
    params: { projectId },
  }) => {
    await queryClient
      .ensureQueryData(consoleQuery(workspaceId, "project.get", {}, projectId))
      .catch(projectLoadError);
  },
  component: function ProjectLayout() {
    const { projectId } = Route.useParams();
    return (
      <>
        <GlobalSearch projectId={projectId} />
        <Outlet />
      </>
    );
  },
  notFoundComponent: NotFound,
  // Loading and failure keep the shell, so the operator can move on.
  pendingComponent: PageSkeleton,
  pendingMs: 300,
  errorComponent: PageError,
});

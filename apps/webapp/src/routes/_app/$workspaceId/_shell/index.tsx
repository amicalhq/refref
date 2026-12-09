import { createFileRoute, redirect } from "@tanstack/react-router";
import {
  consoleQuery,
  projectHref,
  projectLoadError,
} from "../../../../lib/console";
import { activeWorkspaceQuery } from "../../../../lib/query-client";

// A Workspace URL opens the Home of its default Project: the first Live
// Project of `project.getAll`. With no Project, the Projects page, where an
// owner or admin creates the first one.
export const Route = createFileRoute("/_app/$workspaceId/_shell/")({
  beforeLoad: async ({ context: { queryClient, workspaceId } }) => {
    // Core answers 404 for a Workspace the user has left since the
    // bootstrap; that shows the not-found view, and the bootstrap reloads.
    const [project] = await queryClient
      .ensureQueryData(consoleQuery(workspaceId, "project.getAll", {}))
      .catch((error: unknown) => {
        queryClient.removeQueries({ queryKey: activeWorkspaceQuery.queryKey });
        return projectLoadError(error);
      });
    if (!project)
      redirect({
        to: "/$workspaceId/projects",
        params: { workspaceId },
        replace: true,
        throw: true,
      });
    else
      redirect({
        href: projectHref(workspaceId, project.id, "home"),
        replace: true,
        throw: true,
      });
  },
});

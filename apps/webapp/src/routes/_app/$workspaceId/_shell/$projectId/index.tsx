import { createFileRoute, redirect } from "@tanstack/react-router";
import { projectHref } from "../../../../../lib/console";

// A Project URL without a section opens the Project's Home. An unknown
// or foreign Project still gets the not-found view from the Project layout.
export const Route = createFileRoute("/_app/$workspaceId/_shell/$projectId/")({
  beforeLoad: ({ params: { workspaceId, projectId } }) => {
    redirect({
      href: projectHref(workspaceId, projectId, "home"),
      replace: true,
      throw: true,
    });
  },
});

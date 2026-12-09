import { createFileRoute, redirect } from "@tanstack/react-router";

// The Console root opens the last-used Workspace, which then opens its
// default Project. Without a Workspace, the signed-in layout has already
// sent the user to the no-Workspace page.
export const Route = createFileRoute("/_app/")({
  beforeLoad: ({ context: { workspaceId, workspaces } }) => {
    const workspace =
      workspaces.find((item) => item.id === workspaceId) ?? workspaces[0];
    if (!workspace)
      redirect({ to: "/no-workspace", replace: true, throw: true });
    else
      redirect({
        to: "/$workspaceId",
        params: { workspaceId: workspace.id },
        replace: true,
        throw: true,
      });
  },
});

import { createFileRoute, notFound, Outlet } from "@tanstack/react-router";
import { ConsoleWorkspaceProvider } from "@refref/ui/hooks/use-console-auth-client";
import { NotFound } from "../../components/not-found";
import { PageError } from "../../components/page-states";
import { authClient } from "../../lib/auth-client";
import { activeWorkspaceQuery } from "../../lib/query-client";

/**
 * The pages of one Workspace. The URL names the
 * Workspace by ID, so every Console request of these pages acts in it,
 * whatever another tab does. A Workspace the user is not a member of, or an
 * unknown ID, shows the not-found view and changes nothing. Opening a
 * Workspace makes it the last-used one, so `/` and sign-in return here.
 */
export const Route = createFileRoute("/_app/$workspaceId")({
  beforeLoad: async ({ context, params: { workspaceId } }) => {
    const { queryClient } = context;
    const byId = (list: typeof context.workspaces) =>
      list.find((workspace) => workspace.id === workspaceId);
    // A Workspace made after the bootstrap ran is not in its list yet.
    const workspace =
      byId(context.workspaces) ??
      byId(
        (
          await queryClient.fetchQuery({
            ...activeWorkspaceQuery,
            staleTime: 0,
          })
        )?.workspaces ?? [],
      );
    if (!workspace) throw notFound();
    if (context.workspaceId !== workspace.id) {
      // Last used only: no Console request reads the active Workspace, and
      // the better-auth-ui settings cards use the Workspace of the URL.
      const { error } = await authClient.organization.setActive({
        organizationId: workspace.id,
      });
      if (error) {
        // The bootstrap's list is stale: the user left this Workspace, or
        // its membership changed. Load it again on the next page.
        queryClient.removeQueries({ queryKey: activeWorkspaceQuery.queryKey });
        if (error.status >= 400 && error.status < 500) throw notFound();
      } else
        queryClient.setQueryData(activeWorkspaceQuery.queryKey, (active) =>
          active ? { ...active, workspaceId: workspace.id } : active,
        );
    }
    return { workspaceId: workspace.id, workspaceName: workspace.name };
  },
  component: function WorkspaceLayout() {
    const { workspaceId } = Route.useRouteContext();
    return (
      <ConsoleWorkspaceProvider value={workspaceId}>
        <Outlet />
      </ConsoleWorkspaceProvider>
    );
  },
  notFoundComponent: NotFound,
  // A failed load keeps the page's frame and offers a retry.
  errorComponent: PageError,
});

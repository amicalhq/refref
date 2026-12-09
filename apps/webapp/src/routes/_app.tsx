import { useEffect, useRef } from "react";
import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import {
  ConsoleAuthClientProvider,
  ConsoleWorkspaceProvider,
} from "@refref/ui/hooks/use-console-auth-client";
import { authClient } from "../lib/auth-client";
import { signInURL } from "../lib/config";
import { activeWorkspaceQuery } from "../lib/query-client";

/**
 * The signed-in pages. The session guard sends a signed-out user to the
 * sign-in page of the auth app, which returns to the requested URL. Then the
 * Workspace bootstrap lists the user's Workspaces and the last-used one,
 * which the Workspace route and `/` read. A user without a Workspace sees
 * the no-Workspace page.
 */
export const Route = createFileRoute("/_app")({
  beforeLoad: async ({ context: { queryClient }, location }) => {
    const active = await queryClient.ensureQueryData(activeWorkspaceQuery);
    if (!active) {
      queryClient.removeQueries({ queryKey: activeWorkspaceQuery.queryKey });
      throw redirect({
        href: signInURL(new URL(location.href, window.location.origin).href),
      });
    }
    if (active.workspaceId === null && location.pathname !== "/no-workspace")
      throw redirect({ to: "/no-workspace" });
    return active;
  },
  component: SignedInLayout,
});

/**
 * The shared Console components read the Better Auth client from
 * `ConsoleAuthClientProvider`. Only the settings pages that render
 * better-auth-ui cards wrap them in the better-auth-ui provider
 * (`lib/auth-ui.tsx`), so the other pages do not load better-auth-ui.
 */
function SignedInLayout() {
  // Pages without a Workspace in their URL act in the last-used one; the
  // Workspace route gives its pages the Workspace of the URL instead.
  const { workspaceId } = Route.useRouteContext();
  return (
    <ConsoleAuthClientProvider value={authClient}>
      <ConsoleWorkspaceProvider value={workspaceId}>
        <SessionWatcher />
        <Outlet />
      </ConsoleWorkspaceProvider>
    </ConsoleAuthClientProvider>
  );
}

/**
 * Follows the session of core. Sign-out elsewhere opens sign-in. Another user
 * opens the root with a full page load, which drops the query cache and the
 * Better Auth state of the previous user. A change of the active Workspace
 * changes nothing here: the URL decides the Workspace of a page, and the
 * active one is only the last used.
 */
function SessionWatcher() {
  const { userId } = Route.useRouteContext();
  const { data, error, isPending, isRefetching } = authClient.useSession();
  const changing = useRef(false);

  useEffect(() => {
    if (isPending || isRefetching || error || changing.current) return;
    if (!data) {
      window.location.assign(signInURL(window.location.href));
      return;
    }
    if (data.user.id !== userId) {
      changing.current = true;
      window.location.assign("/");
    }
  }, [data, error, isPending, isRefetching, userId]);

  return null;
}

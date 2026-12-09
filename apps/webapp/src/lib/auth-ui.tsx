import {
  useCallback,
  useMemo,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Link, useRouteContext, useRouter } from "@tanstack/react-router";
import { AuthProvider } from "@refref/ui/components/auth/auth-provider";
import {
  authUIOptions,
  organizationPluginOptions,
  REAUTHENTICATION_QUERY_PARAM,
} from "@refref/ui/lib/auth-ui";
import { organizationPlugin } from "@refref/ui/lib/auth/organization-plugin";
import { authClient } from "./auth-client";
import { config, signInURL } from "./config";
import { consoleClient, useUrlWorkspaceId } from "./console";
import { openAfterLeave, queryClient } from "./query-client";

/**
 * The shared provider options. The provider compares its props shallowly, so
 * they are built once: a new object at each render would make it resolve its
 * configuration again and reset the forms of the cards.
 */
const options = authUIOptions(config.authAppURL, config);

/**
 * The Better Auth UI provider of the Console. Only the settings pages that
 * render Better Auth UI cards (the profile, and the Workspace general and
 * members pages) use it, so only their chunks load Better Auth UI. The other
 * pages read the Better Auth client from `ConsoleAuthClientProvider` in the
 * signed-in layout.
 */
export function AuthUI({ children }: { children: ReactNode }) {
  const router = useRouter();
  // Workspace settings live under the Workspace's URL. The organization
  // plugin finds a Workspace by its slug, so the provider gets the slug of
  // the Workspace that the URL names by ID. The cards then act on that
  // Workspace, not on the session's active one, which another tab can
  // change.
  const workspaceId = useUrlWorkspaceId();
  const slug = useRouteContext({
    strict: false,
    select: (context) =>
      context.workspaces?.find((workspace) => workspace.id === workspaceId)
        ?.slug,
  });
  const client = useMemo(
    () => authUIClient((workspaceId) => openAfterLeave(router, workspaceId)),
    [router],
  );
  const plugins = useMemo(
    () => [organizationPlugin({ ...organizationPluginOptions, slug })],
    [slug],
  );
  const navigate = useCallback(
    ({ to, replace }: { to: string; replace?: boolean }) => {
      // "Sign in again" of an action that needs a fresh session signs out
      // and opens `/sign-in` with a return to this
      // page. That page is on the auth app, which returns to an absolute URL.
      const { pathname } = new URL(to, window.location.origin);
      // After a leave, Better Auth UI opens its organizations settings view,
      // which the Console does not have: `authUIClient` has already opened
      // the Workspace that core moved the session to.
      if (pathname === "/settings/organizations") return;
      if (pathname === "/sign-in") {
        window.location.assign(
          `${signInURL(window.location.href)}&${REAUTHENTICATION_QUERY_PARAM}=true`,
        );
        return;
      }
      void router.navigate({ href: to, replace });
    },
    [router],
  );
  return (
    <AuthProvider
      authClient={client}
      {...options}
      queryClient={queryClient}
      plugins={plugins}
      navigate={navigate}
      Link={AuthUILink}
    >
      {children}
    </AuthProvider>
  );
}

/**
 * The Better Auth client with `organization.leave` through core's
 * `workspace.leave`. Better Auth's own route is off: it runs no member
 * cleanup. The "Leave Workspace" item of the user's own row on the members
 * card, with its confirmation, calls it (`LeaveWorkspaceCard` is the other
 * way). Then `open` opens the Workspace that the session moved to. Better
 * Auth UI calls it with `throw: true`, so it returns the data and throws on
 * an error.
 */
function authUIClient(open: (workspaceId: string) => void) {
  const leave = async ({ organizationId }: { organizationId: string }) => {
    const { workspaceId } = await consoleClient(
      organizationId,
      "workspace.leave",
      {},
    );
    open(workspaceId);
    return { workspaceId };
  };
  const organization = new Proxy(authClient.organization, {
    get: (target, key, receiver) =>
      key === "leave" ? leave : (Reflect.get(target, key, receiver) as unknown),
  });
  return new Proxy(authClient, {
    get: (target, key, receiver) =>
      key === "organization"
        ? organization
        : (Reflect.get(target, key, receiver) as unknown),
  });
}

/** A Better Auth UI link as a router link. */
function AuthUILink({
  href,
  to: _to,
  ...props
}: Omit<ComponentProps<"a">, "href"> & { href: string; to?: string }) {
  return <Link to={href} {...props} />;
}

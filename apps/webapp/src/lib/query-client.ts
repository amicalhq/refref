import {
  MutationCache,
  QueryCache,
  QueryClient,
  queryOptions,
} from "@tanstack/react-query";
import { toast } from "@refref/ui/components/toast";
import type { AnyRouter } from "@tanstack/react-router";
import { bootstrapActiveWorkspace } from "./active-workspace";
import { authClient } from "./auth-client";
import { signInURL } from "./config";
import { ConsoleError } from "./console-client";

/**
 * Global error handling. A 401 opens the sign-in page of the auth app, which
 * returns to this page. A role error shows its message; a mutation with its
 * own error handler shows it there.
 */
function handleError(error: Error, showRoleError: boolean) {
  if (!(error instanceof ConsoleError)) return;
  if (error.status === 401)
    window.location.assign(signInURL(window.location.href));
  else if (error.code === "FORBIDDEN" && showRoleError)
    toast.error(error.message);
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: (error) => handleError(error, true) }),
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) =>
      handleError(error, mutation.options.onError === undefined),
  }),
  defaultOptions: {
    queries: {
      staleTime: 30 * 1000,
      // Only a network failure (a fetch `TypeError`) or a server failure
      // repeats. A refusal of core or a response that does not match its
      // contract does not change when the request repeats.
      retry: (failures, error) =>
        (error instanceof TypeError ||
          (error instanceof ConsoleError && error.status >= 500)) &&
        failures < 3,
    },
  },
});

/**
 * The signed-in user and the active Workspace. It runs once for the page,
 * and again after the cache is cleared.
 */
export const activeWorkspaceQuery = queryOptions({
  queryKey: ["active-workspace"],
  queryFn: async () => (await bootstrapActiveWorkspace(authClient)) ?? null,
  staleTime: Infinity,
  retry: false,
});

/**
 * After a leave, the Console loads the Workspace list again, which still
 * has the left Workspace, and opens the Workspace that core moved the
 * session to: the user's own one.
 */
export function openAfterLeave(router: AnyRouter, workspaceId: string) {
  queryClient.removeQueries({ queryKey: activeWorkspaceQuery.queryKey });
  void router.navigate({ to: "/$workspaceId", params: { workspaceId } });
}

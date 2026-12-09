import { createContext, useContext } from "react";

type Throw = { fetchOptions: { throw: true } };

/**
 * The Better Auth client calls of the shared Console components: the
 * organization plugin, as the Console configures it.
 */
interface ConsoleAuthClient {
  organization: {
    /** The caller's role in one Workspace, named explicitly. */
    getActiveMemberRole: (
      input: { query: { organizationId: string } } & Throw,
    ) => Promise<{ role: string }>;
  };
}

const ConsoleAuthClientContext = createContext<ConsoleAuthClient | null>(null);

/**
 * Gives the shared Console components the Better Auth client of the app,
 * with the organization plugin. It does not use the
 * better-auth-ui provider, so the pages that do not render a better-auth-ui
 * view do not load better-auth-ui.
 */
export const ConsoleAuthClientProvider = ConsoleAuthClientContext.Provider;

const ConsoleWorkspaceContext = createContext<string | null>(null);

/**
 * The Workspace that the shared Console components act in: the Workspace of
 * the URL, or the last-used one on a page without one.
 * Never the session's active Workspace, which another tab can change.
 */
export const ConsoleWorkspaceProvider = ConsoleWorkspaceContext.Provider;

/** The Workspace of the nearest `ConsoleWorkspaceProvider`, or `null`. */
export const useConsoleWorkspaceId = () => useContext(ConsoleWorkspaceContext);

/** The Better Auth client of the nearest `ConsoleAuthClientProvider`. */
export function useConsoleAuthClient() {
  const client = useContext(ConsoleAuthClientContext);
  if (!client)
    throw new Error("useConsoleAuthClient needs a ConsoleAuthClientProvider");
  return client;
}

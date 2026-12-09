import { skipToken, useQuery } from "@tanstack/react-query";
import { isWorkspaceAdmin } from "@refref/types";
import {
  useConsoleAuthClient,
  useConsoleWorkspaceId,
} from "@refref/ui/hooks/use-console-auth-client";

/**
 * Whether the caller is an owner or admin of the Workspace of the page
 * (`ConsoleWorkspaceProvider`), from Better Auth. `undefined` while the
 * role loads or without a Workspace. It uses `isWorkspaceAdmin`, the check
 * of the Console admin operations. It hides only admin-only
 * controls; the server stays the authority. The auth client is the one of
 * the app's `ConsoleAuthClientProvider`.
 */
export function useIsWorkspaceAdmin() {
  const authClient = useConsoleAuthClient();
  const workspaceId = useConsoleWorkspaceId();
  const { data } = useQuery({
    queryKey: ["workspace-role", workspaceId],
    queryFn: workspaceId
      ? () =>
          authClient.organization.getActiveMemberRole({
            query: { organizationId: workspaceId },
            fetchOptions: { throw: true },
          })
      : skipToken,
  });
  return data === undefined ? undefined : isWorkspaceAdmin(data.role);
}

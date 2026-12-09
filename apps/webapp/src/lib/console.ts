import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationOptions,
} from "@tanstack/react-query";
import { notFound, useParams, useRouteContext } from "@tanstack/react-router";
import type {
  ConsoleOperation,
  ConsoleRequest,
  ConsoleResponse,
} from "@refref/api-contracts/apps/v1";
import { config } from "./config";
import { ConsoleError, createConsoleClient } from "./console-client";

/** The Console client of core for this page. */
export const consoleClient = createConsoleClient({ baseURL: config.coreURL });

/**
 * The query of one Console operation. The key holds the Workspace ID of the
 * page and the Project ID, so the data of one Workspace
 * or Project never shows on the page of another. Without a Workspace, for
 * example on an account page, the query does not run.
 */
export const consoleQuery = <Operation extends ConsoleOperation>(
  workspaceId: string | null,
  operation: Operation,
  input: ConsoleRequest<Operation>,
  projectId?: string,
) =>
  queryOptions({
    queryKey: [
      "console",
      workspaceId,
      operation,
      { projectId: projectId ?? null, input },
    ] as const,
    queryFn: () => {
      if (workspaceId === null)
        throw new Error(`${operation} needs the Workspace of the page`);
      return consoleClient(workspaceId, operation, input, projectId);
    },
    enabled: workspaceId !== null,
  });

/**
 * The load error of a Project route. A `NOT_FOUND` refusal of core shows the
 * not-found view: the ID names no Project of the Workspace of the URL.
 */
export function projectLoadError(error: unknown): never {
  if (error instanceof ConsoleError && error.code === "NOT_FOUND")
    throw notFound();
  throw error;
}

/** The URL of a page of a Project. */
export const projectHref = (
  workspaceId: string,
  projectId: string,
  page: string,
): string => `/${workspaceId}/${projectId}/${page}`;

/**
 * The Workspace of the page: the one its URL names, or the last-used one
 * on a page without a Workspace in its URL (account settings).
 */
export const useWorkspaceId = (): string | null =>
  useRouteContext({
    strict: false,
    select: (context) => context.workspaceId ?? null,
  });

/** The Workspace ID of the URL; empty outside a Workspace page. */
export const useUrlWorkspaceId = (): string =>
  useParams({
    strict: false,
    select: (params) => params.workspaceId ?? "",
  });

/** `useQuery` of one Console operation in the Workspace of the page. */
export function useConsoleQuery<Operation extends ConsoleOperation>(
  operation: Operation,
  input: ConsoleRequest<Operation>,
  projectId?: string,
  options: { enabled?: boolean; staleTime?: number } = {},
) {
  const workspaceId = useWorkspaceId();
  return useQuery({
    ...consoleQuery(workspaceId, operation, input, projectId),
    ...options,
  });
}

/**
 * `useMutation` of one Console operation. After a success, the queries of
 * `invalidates` in the Workspace of the page load again.
 */
export function useConsoleMutation<Operation extends ConsoleOperation>(
  operation: Operation,
  {
    projectId,
    invalidates = [],
    ...options
  }: {
    projectId?: string;
    invalidates?: ConsoleOperation[];
  } & Omit<
    UseMutationOptions<
      ConsoleResponse<Operation>,
      ConsoleError,
      ConsoleRequest<Operation>
    >,
    "mutationFn"
  > = {},
) {
  const client = useQueryClient();
  const workspaceId = useWorkspaceId();
  return useMutation({
    ...options,
    mutationFn: (input) => {
      if (workspaceId === null)
        throw new Error(`${operation} needs the Workspace of the page`);
      return consoleClient(workspaceId, operation, input, projectId);
    },
    onSuccess: async (...args) => {
      for (const invalidated of invalidates)
        void client.invalidateQueries({
          queryKey: ["console", workspaceId, invalidated],
        });
      await options.onSuccess?.(...args);
    },
  });
}

/**
 * The Project pair of the URL: the Live Project and its Sandbox, found by
 * either ID. A pair's Sandbox shows as its Live Project.
 */
export function useProjectPair() {
  const { projectId } = useParams({ strict: false });
  const projects = useConsoleQuery("project.getAll", {});
  return {
    projectId,
    projects,
    pair: projects.data?.find((item) =>
      [item.id, item.sandbox.id].includes(projectId ?? ""),
    ),
  };
}

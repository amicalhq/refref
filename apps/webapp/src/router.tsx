import { QueryClientProvider } from "@tanstack/react-query";
import {
  createRouter,
  RouterProvider,
  type RouterHistory,
} from "@tanstack/react-router";
import { AppThemeProvider } from "@refref/ui/components/app-shell";
import { queryClient } from "./lib/query-client";
import { routeTree } from "./routeTree.gen";

/**
 * The router of the webapp. Tests give it a memory history.
 *
 * A page mounts again when a path param changes, as a Next.js segment does:
 * the state of one Program, participant, or Project does not go to the next one.
 */
export const createAppRouter = (history?: RouterHistory) =>
  createRouter({
    routeTree,
    history,
    context: { queryClient },
    defaultRemountDeps: ({ params }) => params,
  });

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}

/** The providers of every page: the theme, TanStack Query, and the router. */
export function App({
  router,
}: {
  router: ReturnType<typeof createAppRouter>;
}) {
  return (
    <AppThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </AppThemeProvider>
  );
}

import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, Outlet } from "@tanstack/react-router";
import { Toaster } from "@refref/ui/components/toast";
import { NotFound } from "../components/not-found";

export interface RouterContext {
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: function Root() {
    return (
      <>
        <Toaster />
        <Outlet />
      </>
    );
  },
  notFoundComponent: NotFound,
});

import { lazy, Suspense, type ReactNode } from "react";
import { Skeleton } from "@refref/ui/components/ui/skeleton";

/**
 * The Better Auth UI cards of the settings pages are in their own chunk,
 * not in the first load of the pages (the bundle size budget). The route of
 * each page starts the load, so the cards do not wait for the page to
 * render first.
 */
export const loadAuthCards = () => import("./better-auth-cards");

export const WorkspaceGeneralCards = lazy(() =>
  loadAuthCards().then((module) => ({ default: module.WorkspaceGeneralCards })),
);
export const WorkspaceMembersCards = lazy(() =>
  loadAuthCards().then((module) => ({ default: module.WorkspaceMembersCards })),
);
export const ProfileCards = lazy(() =>
  loadAuthCards().then((module) => ({ default: module.ProfileCards })),
);

/** Holds the place of the cards until they load. */
export function AuthCards({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<Skeleton className="h-64 rounded-xl" />}>
      {children}
    </Suspense>
  );
}

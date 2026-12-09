import { RotateCcw, TriangleAlert } from "lucide-react";
import { EmptyState } from "@refref/ui/components/empty-state";
import { Button } from "@refref/ui/components/ui/button";
import { Skeleton } from "@refref/ui/components/ui/skeleton";

/** The shape of an app page while its data loads. */
export function PageSkeleton() {
  return (
    <div className="flex-1 space-y-4 p-5" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading…</span>
      <div className="space-y-2">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-80" />
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-36 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-80 rounded-xl" />
    </div>
  );
}

/**
 * An app page whose data failed to load: what failed, and a retry. The shell
 * stays, so the user can go to another page.
 */
export function PageFailure({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) {
  return (
    <div className="flex-1 p-5">
      <EmptyState
        icon={<TriangleAlert />}
        title="This page could not load"
        description={
          error instanceof Error && error.message
            ? `${error.message}. Try again; if it keeps failing, the service may be down.`
            : "Try again; if it keeps failing, the service may be down."
        }
        action={
          <Button size="sm" variant="outline" onClick={onRetry}>
            <RotateCcw /> Try again
          </Button>
        }
      />
    </div>
  );
}

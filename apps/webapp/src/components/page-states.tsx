import { useQueryClient } from "@tanstack/react-query";
import { useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { PageFailure } from "@refref/ui/components/page-states";

/**
 * A Console page whose data failed to load: what failed, and a retry that
 * loads the Console reads and the route again.
 */
export function PageError({ error }: ErrorComponentProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  return (
    <PageFailure
      error={error}
      onRetry={() => {
        void queryClient.resetQueries({ queryKey: ["console"] });
        void router.invalidate();
      }}
    />
  );
}

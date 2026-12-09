import { createFileRoute, redirect } from "@tanstack/react-router";

// The analytics of one Program are the Analytics page with the Program
// filter, so an old link keeps working.
export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/analytics/$id/performance",
)({
  beforeLoad: ({ params: { workspaceId, projectId, id } }) => {
    redirect({
      to: "/$workspaceId/$projectId/analytics",
      params: { workspaceId, projectId },
      search: { program: id },
      replace: true,
      throw: true,
    });
  },
});

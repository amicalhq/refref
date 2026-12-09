import { createFileRoute, redirect } from "@tanstack/react-router";

// Activity is not a page: the raw event log is in Developers, so old links
// open it there.
export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/activity",
)({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/$workspaceId/$projectId/developers",
      params,
      search: { tab: "events" },
      replace: true,
    });
  },
});

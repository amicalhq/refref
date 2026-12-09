import { createFileRoute, redirect } from "@tanstack/react-router";

// The Referrers list is the Customers page's Referrers view now; old links
// open it there. A customer's Program actions stay at /referrers/$id.
export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/referrers/",
)({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/$workspaceId/$projectId/participants",
      params,
      search: { segment: "referrers" },
      replace: true,
    });
  },
});

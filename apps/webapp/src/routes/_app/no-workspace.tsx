import { createFileRoute, redirect } from "@tanstack/react-router";
import { Button } from "@refref/ui/components/ui/button";
import { useSignOut } from "../../lib/sign-out";

/**
 * The page of a user without a Workspace. Sign-up creates one and sign-in
 * repairs a missing one, so this page is rare: it asks the user to load
 * again or to sign in again. A user with a Workspace goes to the root.
 */
export const Route = createFileRoute("/_app/no-workspace")({
  beforeLoad: ({ context: { workspaceId } }) => {
    if (workspaceId !== null) redirect({ to: "/", replace: true, throw: true });
  },
  component: function NoWorkspace() {
    const signOut = useSignOut();
    return (
      <div className="bg-background grid min-h-svh place-items-center p-6">
        <div className="max-w-sm space-y-4 text-center">
          <h1 className="font-heading text-[22px] font-semibold">
            Your Workspace is not ready
          </h1>
          <p className="text-muted-foreground text-[13px]">
            RefRef could not open your Workspace. Load the page again; if that
            does not help, sign out and sign in again.
          </p>
          <div className="flex justify-center gap-2">
            {/* A full page load starts with an empty query cache. */}
            <Button onClick={() => window.location.assign("/")}>
              Load again
            </Button>
            <Button variant="outline" onClick={signOut}>
              Sign out
            </Button>
          </div>
        </div>
      </div>
    );
  },
});

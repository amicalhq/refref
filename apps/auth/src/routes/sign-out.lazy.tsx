import { createLazyFileRoute } from "@tanstack/react-router";
import { SignOut } from "@refref/ui/components/auth/sign-out";
import { PageCard } from "../components/auth-card";

// Signs out of core, then opens the sign-in page.
export const Route = createLazyFileRoute("/sign-out")({
  component: function SignOutPage() {
    return (
      <PageCard title="Signing out">
        <SignOut />
      </PageCard>
    );
  },
});

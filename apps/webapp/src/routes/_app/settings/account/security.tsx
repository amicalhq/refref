import { createFileRoute } from "@tanstack/react-router";
import { Separator } from "@refref/ui/components/ui/separator";
import { ChangePasswordCard } from "../../../../components/settings/change-password-card";
import { config } from "../../../../lib/config";

export const Route = createFileRoute("/_app/settings/account/security")({
  component: function AccountSecurityPage() {
    return (
      <div className="flex flex-col gap-6 p-6 w-full max-w-[var(--content-max-width)] mx-auto">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Security</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage how you sign in to RefRef
          </p>
        </div>

        <Separator />

        {config.signInMethods.password ? (
          <ChangePasswordCard />
        ) : (
          <p className="text-muted-foreground text-sm">
            This RefRef does not use passwords. You sign in with your social
            account.
          </p>
        )}
      </div>
    );
  },
});

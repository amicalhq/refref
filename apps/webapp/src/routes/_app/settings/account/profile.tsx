import { createFileRoute } from "@tanstack/react-router";
import { Separator } from "@refref/ui/components/ui/separator";
import {
  AuthCards,
  loadAuthCards,
  ProfileCards,
} from "../../../../components/settings/auth-cards";

export const Route = createFileRoute("/_app/settings/account/profile")({
  loader: () => void loadAuthCards(),
  component: function AccountProfilePage() {
    return (
      <div className="flex flex-col gap-6 p-6 w-full max-w-[var(--content-max-width)] mx-auto">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Profile</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage your personal account information
          </p>
        </div>

        <Separator />

        <AuthCards>
          <ProfileCards />
        </AuthCards>
      </div>
    );
  },
});

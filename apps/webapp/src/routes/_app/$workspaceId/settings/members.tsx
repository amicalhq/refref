import { createFileRoute } from "@tanstack/react-router";
import { Separator } from "@refref/ui/components/ui/separator";
import {
  AuthCards,
  loadAuthCards,
  WorkspaceMembersCards,
} from "../../../../components/settings/auth-cards";
import { LeaveWorkspaceCard } from "../../../../components/settings/leave-workspace-card";

export const Route = createFileRoute("/_app/$workspaceId/settings/members")({
  loader: () => void loadAuthCards(),
  component: function WorkspaceMembersPage() {
    return (
      <div className="flex flex-col gap-6 p-6 w-full max-w-[var(--content-max-width)] mx-auto">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Team</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage workspace members and invitations
          </p>
        </div>

        <Separator />

        <AuthCards>
          <WorkspaceMembersCards />
        </AuthCards>

        <LeaveWorkspaceCard />
      </div>
    );
  },
});

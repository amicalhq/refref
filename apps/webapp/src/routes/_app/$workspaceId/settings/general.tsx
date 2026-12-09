import { createFileRoute } from "@tanstack/react-router";
import { Separator } from "@refref/ui/components/ui/separator";
import {
  AuthCards,
  loadAuthCards,
  WorkspaceGeneralCards,
} from "../../../../components/settings/auth-cards";

export const Route = createFileRoute("/_app/$workspaceId/settings/general")({
  loader: () => void loadAuthCards(),
  component: function WorkspaceGeneralSettings() {
    // The cards act on the Workspace of the URL.
    return (
      <div className="flex flex-col gap-6 p-6 w-full max-w-[var(--content-max-width)] mx-auto">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Workspace</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage your workspace information and settings
          </p>
        </div>

        <Separator />

        <AuthCards>
          <WorkspaceGeneralCards />
        </AuthCards>
      </div>
    );
  },
});

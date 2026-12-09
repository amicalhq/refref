import { createFileRoute } from "@tanstack/react-router";
import { Separator } from "@refref/ui/components/ui/separator";
import { ApiKeysPanel } from "../../../../components/developers/api-keys-panel";

export const Route = createFileRoute("/_app/$workspaceId/settings/api-keys")({
  component: function WorkspaceAPIKeysPage() {
    return (
      <div className="flex flex-col gap-6 p-6 w-full max-w-[var(--content-max-width)] mx-auto">
        {/* Header Section */}
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">API Keys</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage API keys for accessing your workspace&apos;s data
            programmatically
          </p>
        </div>

        <Separator />

        <ApiKeysPanel />
      </div>
    );
  },
});

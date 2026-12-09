import { createFileRoute } from "@tanstack/react-router";
import { SettingsLayout } from "../../../components/settings-layout";

/** The settings pages of the Workspace of the URL. */
export const Route = createFileRoute("/_app/$workspaceId/settings")({
  component: function WorkspaceSettingsLayout() {
    const { workspaceId } = Route.useParams();
    return <SettingsLayout workspaceId={workspaceId} />;
  },
});

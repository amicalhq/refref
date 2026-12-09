import { createFileRoute } from "@tanstack/react-router";
import { SettingsLayout } from "../../components/settings-layout";

/** The account settings: no Workspace in the URL, so the links of the
 * Workspace pages use the last-used Workspace. */
export const Route = createFileRoute("/_app/settings")({
  component: function AccountSettingsLayout() {
    const { workspaceId, workspaces } = Route.useRouteContext();
    const workspace =
      workspaces.find((item) => item.id === workspaceId) ?? workspaces[0];
    return <SettingsLayout workspaceId={workspace?.id ?? ""} />;
  },
});

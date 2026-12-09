import { createFileRoute } from "@tanstack/react-router";
import { CustomUnitsCard } from "../../../../../../components/settings/custom-units-card";
import { useRecordTitle } from "../../../../../../lib/record-title";

export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/settings/custom-units",
)({
  component: function ProjectCustomUnitsSettings() {
    const { projectId } = Route.useParams();
    useRecordTitle("Custom units");
    return <CustomUnitsCard projectId={projectId} />;
  },
});

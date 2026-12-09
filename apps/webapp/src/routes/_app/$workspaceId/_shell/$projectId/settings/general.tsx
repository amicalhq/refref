import { createFileRoute } from "@tanstack/react-router";
import { MobileAppCard } from "../../../../../../components/settings/mobile-app-card";
import { ProjectBrandCard } from "../../../../../../components/settings/project-brand-card";
import { QualifyingEventsCard } from "../../../../../../components/settings/qualifying-events-card";
import { UpdateProjectNameCard } from "../../../../../../components/settings/update-project-name-card";
import { UpdateProjectUrlCard } from "../../../../../../components/settings/update-project-url-card";

export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/settings/general",
)({
  component: function ProjectGeneralSettings() {
    const { projectId } = Route.useParams();
    return (
      <div className="flex flex-col gap-4">
        <UpdateProjectNameCard projectId={projectId} />
        <UpdateProjectUrlCard projectId={projectId} />
        <ProjectBrandCard projectId={projectId} />
        <MobileAppCard projectId={projectId} />
        <QualifyingEventsCard projectId={projectId} />
      </div>
    );
  },
});

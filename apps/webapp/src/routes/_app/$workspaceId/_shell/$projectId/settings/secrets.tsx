import { createFileRoute } from "@tanstack/react-router";
import { ProjectSecretsCard } from "../../../../../../components/settings/project-secrets-card";
import { useRecordTitle } from "../../../../../../lib/record-title";

export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/settings/secrets",
)({
  component: function ProjectSecretsSettings() {
    const { projectId } = Route.useParams();
    useRecordTitle("Secrets");
    return <ProjectSecretsCard projectId={projectId} />;
  },
});

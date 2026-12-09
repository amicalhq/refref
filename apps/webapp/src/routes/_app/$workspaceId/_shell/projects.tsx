import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { Button } from "@refref/ui/components/ui/button";
import { CountBadge, PageHeader } from "@refref/ui/components/page-header";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { CreateProjectDialog } from "../../../../components/create-project-dialog";
import { ProjectLogo } from "../../../../components/project-logo";
import {
  projectHref,
  useConsoleQuery,
  useUrlWorkspaceId,
} from "../../../../lib/console";

export const Route = createFileRoute("/_app/$workspaceId/_shell/projects")({
  component: ProjectsPage,
});

/**
 * The Projects page of a Workspace without a Project. A member who cannot
 * create a Project learns who can.
 */
function FirstProject({
  isAdmin,
  onCreate,
}: {
  isAdmin: boolean;
  onCreate: () => void;
}) {
  return (
    <div className="bg-card rounded-2xl border p-8 sm:p-10">
      <div className="max-w-[560px] space-y-5">
        <div>
          <h2 className="font-heading text-[24px] font-semibold tracking-tight">
            {isAdmin ? "Set up your first Project" : "No Projects yet"}
          </h2>
          <p className="text-muted-foreground mt-1.5 text-[13.5px]">
            {isAdmin
              ? "A Project is one product: its own credentials, Programs, and customers, with a Sandbox to test in."
              : "A Project connects one product to RefRef. Only a Workspace owner or admin can create one. Ask them, and it shows here."}
          </p>
        </div>
        {isAdmin && (
          <Button size="lg" onClick={onCreate}>
            <Plus /> Create Project
          </Button>
        )}
      </div>
    </div>
  );
}

// The Workspace's Projects. Each Project has its own Console URL.
function ProjectsPage() {
  const workspaceId = useUrlWorkspaceId();
  const projects = useConsoleQuery("project.getAll", {});
  const isAdmin = useIsWorkspaceAdmin();
  const [creating, setCreating] = useState(false);

  return (
    <div className="flex-1 space-y-4 overflow-auto p-5">
      <PageHeader
        title="Projects"
        badge={projects.data && <CountBadge>{projects.data.length}</CountBadge>}
        description="Each Project is one product: its own credentials, Programs, and customers, with a Sandbox to test in."
        actions={
          isAdmin &&
          Boolean(projects.data?.length) && (
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus /> Create Project
            </Button>
          )
        }
      />
      {projects.error && (
        <p role="alert" className="text-danger text-[13px]">
          {projects.error.message}
        </p>
      )}
      {projects.isLoading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-24 rounded-xl" />
        </div>
      ) : projects.data?.length === 0 ? (
        <FirstProject
          isAdmin={isAdmin === true}
          onCreate={() => setCreating(true)}
        />
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {projects.data?.map((project) => (
            <li key={project.id}>
              <Link
                className="bg-card hover:border-foreground/30 focus-visible:ring-ring/50 flex items-center gap-3 rounded-xl border p-4 transition-colors focus-visible:ring-2 focus-visible:outline-none"
                to={projectHref(workspaceId, project.id, "home")}
              >
                <ProjectLogo
                  name={project.name}
                  logo={project.logo}
                  className="size-9 rounded-lg text-[14px]"
                />
                <span className="min-w-0">
                  <span className="block truncate text-[14px] font-semibold">
                    {project.name}
                  </span>
                  <span className="text-muted-foreground block truncate text-[12px]">
                    {project.url ? `${project.url} · ` : ""}
                    {project.slug}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <CreateProjectDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}

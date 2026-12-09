import { createFileRoute, Link } from "@tanstack/react-router";
import { Layers, Plus } from "lucide-react";
import { EmptyState } from "@refref/ui/components/empty-state";
import { CountBadge, PageHeader } from "@refref/ui/components/page-header";
import { Button } from "@refref/ui/components/ui/button";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { useProgramActivity } from "../../../../../../components/programs/program-activity";
import { ProgramCard } from "../../../../../../components/programs/program-card";
import { useConsoleQuery } from "../../../../../../lib/console";

export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/programs/",
)({
  component: ProgramsPage,
});

const statusOrder = { active: 0, paused: 1, draft: 2, ended: 3 } as const;

function ProgramsPage() {
  const { workspaceId, projectId } = Route.useParams();
  // "New program" opens the template gallery.
  const newProgram = (label: string) => (
    <Button
      size="sm"
      nativeButton={false}
      render={
        <Link
          to="/$workspaceId/$projectId/programs/new"
          params={{ workspaceId, projectId }}
        />
      }
    >
      <Plus /> {label}
    </Button>
  );
  const {
    data: programs,
    isLoading,
    error,
  } = useConsoleQuery("program.getAll", {}, projectId);
  const records = useProgramActivity(projectId, 30);
  const isAdmin = useIsWorkspaceAdmin();
  // Live Programs first; the API returns them oldest first.
  const sorted = [...(programs ?? [])].sort(
    (a, b) => statusOrder[a.status] - statusOrder[b.status],
  );

  return (
    <div className="flex-1 space-y-4 overflow-auto p-5">
      <PageHeader
        title="Programs"
        badge={
          programs &&
          programs.length > 0 && <CountBadge>{programs.length}</CountBadge>
        }
        description="What each Program rewards, and whether it is running."
        actions={isAdmin && newProgram("New program")}
      />
      {error && (
        <p role="alert" className="text-danger text-[13px]">
          {error.message}
        </p>
      )}
      {isLoading ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-52 rounded-xl" />
          ))}
        </div>
      ) : programs?.length === 0 ? (
        <EmptyState
          icon={<Layers />}
          title="No programs yet"
          description="A Program says who earns what: a referral Program rewards referrers and the people they bring, a loyalty Program rewards members for their own purchases. Start from a template in a few clicks."
          action={isAdmin && newProgram("Browse templates")}
        />
      ) : (
        <div className="grid items-stretch gap-3 md:grid-cols-2 xl:grid-cols-3">
          {sorted.map((program, index) => (
            <ProgramCard
              key={program.id}
              projectId={projectId}
              program={program}
              activity={
                records.isLoading || records.error
                  ? undefined
                  : records.activity(program.id)
              }
              index={index}
            />
          ))}
        </div>
      )}
    </div>
  );
}

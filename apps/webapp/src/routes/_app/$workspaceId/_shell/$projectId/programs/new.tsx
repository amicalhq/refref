import { useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import type { ProgramKind } from "@refref/types";
import { PageHeader } from "@refref/ui/components/page-header";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import {
  ProgramSetup,
  type SetupBasics,
} from "../../../../../../components/programs/program-setup";
import {
  setupSteps,
  stepsOf,
  type SetupStep,
} from "../../../../../../components/programs/setup-steps";
import { TemplateGallery } from "../../../../../../components/programs/template-gallery";
import { useConsoleQuery } from "../../../../../../lib/console";
import { useRecordTitle } from "../../../../../../lib/record-title";

/** A template's ID, or a blank Program of one kind. */
const scratch: Record<ProgramKind, string> = {
  referral: "scratch-referral",
  loyalty: "scratch-loyalty",
};

interface NewProgramSearch {
  /** The chosen template, or `scratch-<kind>`. */
  template?: string;
  step?: SetupStep;
}

export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/programs/new",
)({
  validateSearch: (search: Record<string, unknown>): NewProgramSearch => ({
    ...(typeof search.template === "string" && { template: search.template }),
    ...(setupSteps.some((step) => step === search.step) && {
      step: search.step as SetupStep,
    }),
  }),
  component: NewProgramPage,
});

/**
 * A new Program: the template
 * gallery first, then the guided setup with the template's values. The URL
 * keeps the template and the step, so Back works between steps.
 */
function NewProgramPage() {
  const { workspaceId, projectId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const isAdmin = useIsWorkspaceAdmin();
  const templates = useConsoleQuery("programTemplates.getAll", {});
  // The breadcrumb names the page; without it "new" reads as a record.
  useRecordTitle("New program");

  // Basics the operator typed stay when they pick another template.
  const [carry, setCarry] = useState<SetupBasics>();

  const template = templates.data?.find((item) => item.id === search.template);
  const scratchKind = (Object.keys(scratch) as ProgramKind[]).find(
    (kind) => scratch[kind] === search.template,
  );
  const kind = template?.kind ?? scratchKind;
  const choosing = search.template === undefined || kind === undefined;

  const start = (id: string, programKind: ProgramKind) =>
    void navigate({
      search: { template: id, step: stepsOf(programKind)[0] },
    });

  return (
    <div className="flex-1 space-y-5 overflow-auto p-5">
      <Link
        to="/$workspaceId/$projectId/programs"
        params={{ workspaceId, projectId }}
        className="text-muted-foreground hover:text-foreground flex w-fit items-center gap-1 text-[12px]"
      >
        <ArrowLeft className="size-3.5" /> Programs
      </Link>
      {choosing ? (
        <div className="mx-auto w-full max-w-2xl space-y-5 pt-4 pb-2 sm:pt-8">
          <div className="space-y-2 text-center">
            <h1 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">
              Create a Program
            </h1>
            <p className="text-muted-foreground text-[14px]">
              Start from a template that fits what you want to reward, or from
              scratch. You can change everything before it goes live.
            </p>
          </div>
        </div>
      ) : (
        <PageHeader
          title="New program"
          description="Set it up in a few steps. Nothing is saved until you create it."
        />
      )}
      {isAdmin === false && (
        <p role="alert" className="text-warning text-[13px]">
          Only a Workspace owner or admin can create a Program.
        </p>
      )}
      {choosing ? (
        <section aria-labelledby="templates-heading" className="space-y-3">
          <h2
            id="templates-heading"
            className="font-heading text-[15px] font-semibold"
          >
            Templates
          </h2>
          <TemplateGallery
            templates={templates.data}
            isLoading={templates.isLoading}
            error={templates.error}
            onRetry={() => void templates.refetch()}
            onUse={(item) => start(item.id, item.kind)}
            onScratch={(programKind) =>
              start(scratch[programKind], programKind)
            }
          />
        </section>
      ) : (
        <ProgramSetup
          // A new template starts a new setup.
          key={search.template}
          projectId={projectId}
          kind={kind}
          template={template}
          carry={carry}
          step={
            search.step && stepsOf(kind).includes(search.step)
              ? search.step
              : (stepsOf(kind)[0] ?? "basics")
          }
          onStep={(step) =>
            void navigate({ search: (previous) => ({ ...previous, step }) })
          }
          onChangeTemplate={(basics) => {
            setCarry(basics);
            void navigate({ search: {} });
          }}
          onCreated={(id) =>
            void navigate({
              to: "/$workspaceId/$projectId/programs/$id",
              params: { workspaceId, projectId, id },
              search: { tab: "tracking" },
            })
          }
        />
      )}
    </div>
  );
}

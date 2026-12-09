import type { ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Link2, Plus } from "lucide-react";
import { toast } from "@refref/ui/components/toast";
import { EntityStatus } from "@refref/ui/components/entity-status";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@refref/ui/components/reui/frame";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import { Button } from "@refref/ui/components/ui/button";
import { Input } from "@refref/ui/components/ui/input";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { formatDay } from "@refref/ui/lib/format";
import { formText } from "@refref/ui/lib/utils";
import {
  participantLabel,
  refCodeUrl,
  useVanityLinkUrl,
} from "../../../../../../components/record-links";
import {
  ProgramSelect,
  referrerInvalidates,
  useEnrollmentPrograms,
} from "../../../../../../components/referrer-actions";
import {
  useConsoleMutation,
  useConsoleQuery,
  useUrlWorkspaceId,
} from "../../../../../../lib/console";
import { useRecordTitle } from "../../../../../../lib/record-title";

export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/referrers/$id",
)({ component: ProgramActionsPage });

const selectClass =
  "border-input h-8 min-w-0 flex-1 rounded-md border bg-transparent px-2 text-[13px] sm:max-w-64";

/**
 * The Program actions of one customer, opened from the profile's menu:
 * enrollments (enroll, end), the share code of each referral Program, and
 * vanity links. Each action is for a Workspace owner or admin.
 */
function ProgramActionsPage() {
  const { projectId, id } = Route.useParams();
  const workspaceId = useUrlWorkspaceId();
  const query = useConsoleQuery("participants.getById", { id }, projectId);
  const allPrograms = useConsoleQuery("program.getAll", {}, projectId);
  const vanityLinkUrl = useVanityLinkUrl(projectId);
  const participant = query.data?.participant;
  const isAdmin = useIsWorkspaceAdmin();
  const programs = useEnrollmentPrograms(projectId, isAdmin);
  const programName = (programId: string) =>
    allPrograms.data?.find((program) => program.id === programId)?.name ??
    programId;
  const change = {
    projectId,
    invalidates: referrerInvalidates,
    onError: (error: { message: string }) => toast.error(error.message),
  };
  const enroll = useConsoleMutation("referrers.enrollById", {
    ...change,
    onSuccess: () => toast.success("Enrolled."),
  });
  const end = useConsoleMutation("referrers.endEnrollment", {
    ...change,
    onSuccess: () => toast.success("Enrollment ended."),
  });
  const code = useConsoleMutation("referrers.createRefCode", {
    ...change,
    onSuccess: (result) => toast.success(`Code ${result.code} created.`),
  });
  const link = useConsoleMutation("referrers.createLink", {
    ...change,
    onSuccess: (result) => {
      toast.success(`Share link: ${vanityLinkUrl(result.slug)}`);
    },
  });
  const name = participant ? participantLabel(participant) : "Customer";
  useRecordTitle(participant && name);

  return (
    <div className="flex-1 space-y-4 overflow-auto p-5">
      <Link
        to="/$workspaceId/$projectId/participants/$id"
        params={{ workspaceId, projectId, id }}
        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-[12px]"
      >
        <ArrowLeft className="size-3.5" /> {name}
      </Link>
      <header className="space-y-0.5">
        <h1 className="font-heading text-[20px] font-semibold tracking-tight">
          Program actions
        </h1>
        <p className="text-muted-foreground text-[13px]">
          Enrollments, share codes, and vanity links of {name}.
        </p>
      </header>
      {query.error && (
        <p role="alert" className="text-danger text-[13px]">
          {query.error.message}
        </p>
      )}
      {query.isLoading && <Skeleton className="h-64 rounded-xl" />}
      {query.data && (
        <div className="grid max-w-4xl grid-cols-1 gap-3">
          <Section
            title="Enrollments"
            description="A customer earns in a Program while enrolled."
          >
            {query.data.enrollments.length === 0 ? (
              <p className="text-muted-foreground px-3 py-3 text-[13px]">
                Not in any Program yet.
              </p>
            ) : (
              <ul className="divide-y">
                {query.data.enrollments.map((enrollment) => (
                  <li
                    key={enrollment.id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-[13px]"
                  >
                    <Link
                      to="/$workspaceId/$projectId/programs/$id"
                      params={{
                        workspaceId,
                        projectId,
                        id: enrollment.programId,
                      }}
                      className="font-medium hover:underline"
                    >
                      {programName(enrollment.programId)}
                    </Link>
                    <EntityStatus
                      kind="enrollment"
                      value={enrollment.endsAt ? "ended" : "active"}
                    />
                    <span className="text-muted-foreground text-[12px]">
                      Since {formatDay(enrollment.startsAt)}
                      {enrollment.endsAt &&
                        `, ended ${formatDay(enrollment.endsAt)}`}
                    </span>
                    {!enrollment.endsAt && isAdmin && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="ml-auto"
                        disabled={end.isPending}
                        onClick={() =>
                          end.mutate({ enrollmentId: enrollment.id })
                        }
                      >
                        End enrollment
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {isAdmin && (
              <form
                className="flex flex-wrap items-center gap-2 border-t px-3 py-2.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  enroll.mutate({
                    participantId: id,
                    programId: formText(
                      new FormData(event.currentTarget),
                      "programId",
                    ),
                  });
                }}
              >
                <ProgramSelect
                  programs={programs.data}
                  className={selectClass}
                />
                <Button type="submit" size="sm" disabled={enroll.isPending}>
                  <Plus /> Enroll in Program
                </Button>
              </form>
            )}
          </Section>

          <Section
            title="Share codes and links"
            description="One code for each referral Program; a vanity link points to a code."
          >
            {query.data.refCodes.length === 0 ? (
              <p className="text-muted-foreground px-3 py-3 text-[13px]">
                No share code yet.
              </p>
            ) : (
              <ul className="divide-y">
                {query.data.refCodes.map((share) => (
                  <li key={share.id} className="space-y-2 px-3 py-2.5">
                    <div className="text-muted-foreground text-[12px]">
                      {programName(share.programId)}
                    </div>
                    <a
                      className="block font-mono text-[12px] break-all hover:underline"
                      href={refCodeUrl(share.code)}
                    >
                      {refCodeUrl(share.code)}
                    </a>
                    {isAdmin && (
                      <form
                        className="flex flex-wrap items-center gap-2"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const form = event.currentTarget;
                          link.mutate(
                            {
                              refCodeId: share.id,
                              slug: formText(new FormData(form), "slug"),
                            },
                            // A created slug is taken: clear it for the next.
                            { onSuccess: () => form.reset() },
                          );
                        }}
                      >
                        <Input
                          aria-label="Vanity slug"
                          name="slug"
                          pattern="[a-z0-9]+(-[a-z0-9]+)*"
                          required
                          placeholder="Vanity slug, for example ana-friends"
                          className="h-8 min-w-0 flex-1 text-[13px] sm:max-w-64"
                        />
                        <Button
                          type="submit"
                          size="sm"
                          variant="outline"
                          disabled={link.isPending}
                        >
                          <Link2 /> Create vanity link
                        </Button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {query.data.links.length > 0 && (
              <ul className="space-y-1 border-t px-3 py-2.5">
                {query.data.links.map((vanity) => (
                  <li key={vanity.id}>
                    <a
                      className="font-mono text-[12px] break-all hover:underline"
                      href={vanityLinkUrl(vanity.slug)}
                    >
                      {vanityLinkUrl(vanity.slug)}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            {isAdmin && (
              // A code belongs to a referral Program.
              <form
                className="flex flex-wrap items-center gap-2 border-t px-3 py-2.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  code.mutate({
                    participantId: id,
                    programId: formText(
                      new FormData(event.currentTarget),
                      "programId",
                    ),
                  });
                }}
              >
                <ProgramSelect
                  programs={programs.data?.filter((p) => p.kind === "referral")}
                  className={selectClass}
                />
                <Button type="submit" size="sm" disabled={code.isPending}>
                  <Plus /> Create share code
                </Button>
              </form>
            )}
          </Section>
        </div>
      )}
    </div>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <Frame spacing="sm">
      <FrameHeader>
        <FrameTitle className="text-[13px] font-medium">{title}</FrameTitle>
        <FrameDescription className="text-[11px]">
          {description}
        </FrameDescription>
      </FrameHeader>
      <FramePanel className="p-0">{children}</FramePanel>
    </Frame>
  );
}

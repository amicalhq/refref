import { useState } from "react";
import {
  CircleCheck,
  CircleX,
  Pause,
  Play,
  Rocket,
  TriangleAlert,
} from "lucide-react";
import { toast } from "@refref/ui/components/toast";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@refref/ui/components/ui/alert";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@refref/ui/components/ui/alert-dialog";
import { Button } from "@refref/ui/components/ui/button";
import { Input } from "@refref/ui/components/ui/input";
import { Label } from "@refref/ui/components/ui/label";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { formatDay } from "@refref/ui/lib/format";
import { useConsoleMutation, useConsoleQuery } from "../../lib/console";
import type { ConsoleOperation } from "@refref/api-contracts/apps/v1";
import type { Program } from "./program-model";

const invalidates: ConsoleOperation[] = [
  "program.getById",
  "program.getAll",
  "program.readiness",
];

/** Who stops referring when a Program pauses or ends, in its kind's words. */
const referrers = (program: Program) =>
  program.kind === "loyalty" ? "Members" : "Customers";

/**
 * The checks of Go live, then the confirmation. A problem blocks it
 * and names what to fix; a warning does not. The server runs the same checks.
 */
function GoLiveButton({
  projectId,
  program,
  size = "sm",
}: {
  projectId: string;
  program: Program;
  size?: "sm" | "default";
}) {
  const [open, setOpen] = useState(false);
  const readiness = useConsoleQuery(
    "program.readiness",
    { id: program.id },
    projectId,
    { enabled: open, staleTime: 0 },
  );
  const publish = useConsoleMutation("program.publish", {
    projectId,
    invalidates,
    onSuccess: () => {
      setOpen(false);
      toast.success(`${program.name} is live.`);
    },
    onError: (error) => toast.error(error.message),
  });
  const result = readiness.data;
  return (
    <>
      <Button size={size} onClick={() => setOpen(true)}>
        <Rocket /> Go live
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {result && !result.ready
                ? "Fix these before going live"
                : `Ready to make ${program.name} live?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Live, the Program takes new referrals, enrollments, and Rewards.
              You can pause it at any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {!result ? (
            <Skeleton className="h-16 rounded-md" />
          ) : (
            <ul className="grid gap-2 text-[13px]" aria-label="Go live checks">
              {result.problems.map((problem) => (
                <li key={problem.code} className="flex items-start gap-2">
                  <CircleX className="text-danger mt-0.5 size-4 shrink-0" />
                  {problem.message}
                </li>
              ))}
              {result.ready && (
                <li className="flex items-start gap-2">
                  <CircleCheck className="text-success mt-0.5 size-4 shrink-0" />
                  Rewards, landing page, and delivery are set.
                </li>
              )}
            </ul>
          )}
          <AlertDialogFooter>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {result && !result.ready ? "Close" : "Cancel"}
            </Button>
            <Button
              disabled={!result?.ready || publish.isPending}
              onClick={() => publish.mutate({ id: program.id })}
            >
              Go live
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** The header action of each status: Go live, Pause, or Resume. */
export function LifecycleActions({
  projectId,
  program,
}: {
  projectId: string;
  program: Program;
}) {
  const isAdmin = useIsWorkspaceAdmin() === true;
  const [pausing, setPausing] = useState(false);
  const pause = useConsoleMutation("program.pause", {
    projectId,
    invalidates,
    onSuccess: () => {
      setPausing(false);
      toast.success(`${program.name} is paused.`);
    },
    onError: (error) => toast.error(error.message),
  });
  const resume = useConsoleMutation("program.resume", {
    projectId,
    invalidates,
    onSuccess: () => toast.success(`${program.name} is live again.`),
    onError: (error) => toast.error(error.message),
  });
  if (!isAdmin) return null;
  if (program.status === "draft")
    return <GoLiveButton projectId={projectId} program={program} />;
  if (program.status === "paused")
    return (
      <Button
        size="sm"
        disabled={resume.isPending}
        onClick={() => resume.mutate({ id: program.id })}
      >
        <Play /> Resume
      </Button>
    );
  if (program.status !== "active") return null;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setPausing(true)}>
        <Pause /> Pause
      </Button>
      <AlertDialog open={pausing} onOpenChange={setPausing}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Pause {program.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {program.kind === "loyalty"
                ? "Nobody new can join while it is paused. Members who joined before keep earning Rewards. You can resume at any time."
                : "No new referrals or enrollments while it is paused: links still open your site, but nothing new is tracked. Earlier referrals keep earning Rewards. You can resume at any time."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="secondary" onClick={() => setPausing(false)}>
              Cancel
            </Button>
            <Button
              disabled={pause.isPending}
              onClick={() => pause.mutate({ id: program.id })}
            >
              Pause program
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** What the status means now, under the header; nothing while live. */
export function LifecycleNotice({ program }: { program: Program }) {
  if (program.status === "active") return null;
  const [title, description] =
    program.status === "draft"
      ? [
          "This Program is a draft",
          "Nothing is public yet: no links or Widget. Go live when the rewards and setup are ready.",
        ]
      : program.status === "paused"
        ? [
            "This Program is paused",
            program.kind === "loyalty"
              ? "Nobody new can join. Members who joined before keep earning Rewards."
              : `${referrers(program)}' links open your site without tracking, and nobody new can join. Earlier referrals keep earning Rewards.`,
          ]
        : [
            `This Program ended${program.endDate ? ` on ${formatDay(program.endDate)}` : ""}`,
            "Nothing new is tracked or earned. Earned Rewards are kept and still delivered, and its history stays. An ended Program cannot be reopened or changed.",
          ];
  return (
    <Alert>
      {program.status === "paused" ? <Pause /> : <TriangleAlert />}
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{description}</AlertDescription>
    </Alert>
  );
}

/**
 * End a live or paused Program for good. The operator types its name, since
 * End cannot be undone.
 */
export function EndProgramDialog({
  projectId,
  program,
  open,
  onOpenChange,
}: {
  projectId: string;
  program: Program;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [typed, setTyped] = useState("");
  const end = useConsoleMutation("program.end", {
    projectId,
    invalidates,
    onSuccess: () => {
      onOpenChange(false);
      toast.success(`${program.name} has ended.`);
    },
    onError: (error) => toast.error(error.message),
  });
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setTyped("");
        onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>End {program.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {referrers(program)} can no longer refer or join, and Events after
            now earn nothing. Rewards already earned are kept and still
            delivered, and the history stays. This cannot be undone: to stop for
            a while, pause instead.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="end-program-name">
            Type <span className="font-medium">{program.name}</span> to confirm
          </Label>
          <Input
            id="end-program-name"
            value={typed}
            autoComplete="off"
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>
        <AlertDialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={typed.trim() !== program.name.trim() || end.isPending}
            onClick={() => end.mutate({ id: program.id })}
          >
            End program
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

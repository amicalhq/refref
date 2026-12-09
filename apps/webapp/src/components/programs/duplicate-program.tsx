import { useNavigate } from "@tanstack/react-router";
import { Copy } from "lucide-react";
import { toast } from "@refref/ui/components/toast";
import { Button } from "@refref/ui/components/ui/button";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import {
  projectHref,
  useConsoleMutation,
  useWorkspaceId,
} from "../../lib/console";
import type { Program } from "./program-model";

/**
 * Duplicate Program: a draft copy of the Program's rewards and settings.
 * Enrollments, codes, and history stay behind.
 */
export function DuplicateProgramButton({
  projectId,
  program,
}: {
  projectId: string;
  program: Program;
}) {
  const isAdmin = useIsWorkspaceAdmin() === true;
  const workspaceId = useWorkspaceId();
  const navigate = useNavigate();
  const duplicate = useConsoleMutation("program.duplicate", {
    projectId,
    invalidates: ["program.getAll"],
    onSuccess: (copy) => {
      toast.success(
        `${copy.name} is a draft copy. Check it, then go live when it is ready.`,
      );
      if (workspaceId)
        void navigate({
          to: projectHref(workspaceId, projectId, `programs/${copy.id}`),
        });
    },
    onError: (error) => toast.error(error.message),
  });
  if (!isAdmin) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={duplicate.isPending}
      onClick={() => duplicate.mutate({ id: program.id })}
    >
      <Copy /> Duplicate
    </Button>
  );
}

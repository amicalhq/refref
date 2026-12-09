import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { toast } from "@refref/ui/components/toast";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@refref/ui/components/ui/alert-dialog";
import { Button } from "@refref/ui/components/ui/button";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@refref/ui/components/ui/card";
import { useConsoleMutation } from "../../lib/console";
import { openAfterLeave } from "../../lib/query-client";

/**
 * "Leave Workspace" for every member, after a confirmation. Core refuses the
 * last owner, and the toast shows its message.
 */
export function LeaveWorkspaceCard() {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const leave = useConsoleMutation("workspace.leave", {
    onSuccess: ({ workspaceId }) => {
      toast.success("You left the Workspace.");
      openAfterLeave(router, workspaceId);
    },
    onError: (error) => {
      setConfirming(false);
      toast.error(error.message);
    },
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Leave Workspace</CardTitle>
        <CardDescription>Remove yourself from this Workspace.</CardDescription>
      </CardHeader>
      <CardFooter className="justify-end">
        <Button
          type="button"
          variant="destructive"
          onClick={() => setConfirming(true)}
        >
          Leave Workspace
        </Button>
      </CardFooter>
      <AlertDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!leave.isPending) setConfirming(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave this Workspace?</AlertDialogTitle>
            <AlertDialogDescription>
              You lose access to its Projects. An owner can invite you again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              variant="secondary"
              disabled={leave.isPending}
              onClick={() => setConfirming(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={leave.isPending}
              onClick={() => leave.mutate({})}
            >
              {leave.isPending ? "Leaving..." : "Leave Workspace"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

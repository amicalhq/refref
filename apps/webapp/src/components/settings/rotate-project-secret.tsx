import { useState } from "react";
import { RotateCw } from "lucide-react";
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
import { useConsoleMutation } from "../../lib/console";
import { SecretDialog } from "../secret-dialog";

/**
 * Rotates the Project client secret (`projectSecrets.rotate`), for an owner
 * or admin. The cut-over is immediate, so a confirmation warns first; the new
 * secret then shows in a dialog that only Done closes.
 */
export function RotateProjectSecret({ projectId }: { projectId: string }) {
  const [confirming, setConfirming] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const rotate = useConsoleMutation("projectSecrets.rotate", {
    projectId,
    invalidates: ["projectSecrets.get"],
    onSuccess: (secrets) => {
      setConfirming(false);
      setSecret(secrets.clientSecret);
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="shrink-0"
        onClick={() => setConfirming(true)}
      >
        <RotateCw />
        Rotate secret
      </Button>

      <AlertDialog
        open={confirming}
        onOpenChange={(open) => !open && setConfirming(false)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rotate the client secret?</AlertDialogTitle>
            <AlertDialogDescription>
              The current secret stops working at once. Widget tokens that your
              backend signed with it are refused, and your backend cannot sign
              new ones until you give it the new secret. The client ID does not
              change.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={rotate.isPending}
              onClick={() => rotate.mutate({})}
            >
              Rotate secret
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <SecretDialog
        secret={secret}
        title="New client secret"
        description="Copy the new secret to your backend now. The old secret no longer works."
        label="Client secret"
        onClose={() => setSecret(null)}
      />
    </>
  );
}

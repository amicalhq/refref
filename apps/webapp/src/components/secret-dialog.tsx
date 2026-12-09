import { useId, useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "@refref/ui/components/toast";
import { Button } from "@refref/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@refref/ui/components/ui/dialog";
import { Input } from "@refref/ui/components/ui/input";
import { Label } from "@refref/ui/components/ui/label";

/**
 * A new secret, once, with a copy button: after a webhook endpoint is added
 * or its signing secret rotates, and after a Project client secret rotates.
 * It is open while `secret` is set.
 */
export function SecretDialog({
  secret,
  title,
  description,
  label,
  onClose,
}: {
  secret: string | null;
  title: string;
  description: string;
  label: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const id = useId();
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("The secret was not copied");
    }
  };
  return (
    // Only Done closes it: the secret does not show again.
    <Dialog open={secret !== null}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor={id}>{label}</Label>
          <div className="flex items-center gap-2">
            <Input
              id={id}
              readOnly
              value={secret ?? ""}
              className="font-mono text-xs"
            />
            <Button
              variant="outline"
              size="sm"
              className="shrink-0"
              aria-label={`Copy ${label.toLowerCase()}`}
              onClick={() => secret && void copy(secret)}
            >
              {copied ? <Check /> : <Copy />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
        <DialogFooter>
          <Button
            onClick={() => {
              setCopied(false);
              onClose();
            }}
          >
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

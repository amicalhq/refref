import { type ReactNode, useId, useState } from "react";
import { Button } from "@refref/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@refref/ui/components/ui/dialog";
import { Label } from "@refref/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@refref/ui/components/ui/select";
import { Textarea } from "@refref/ui/components/ui/textarea";

/**
 * A destructive action that needs a reason, such as a void. `consequence`
 * says what happens, including to money already paid.
 */
export function ConfirmDestructive({
  open,
  onOpenChange,
  title,
  consequence,
  reasons,
  confirmLabel,
  onConfirm,
  pending = false,
  noteRequired = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  consequence: ReactNode;
  reasons: { value: string; label: string }[];
  confirmLabel: string;
  onConfirm: (input: { reason: string; note: string }) => void;
  pending?: boolean;
  /** The operation needs a note, so confirm waits for one. */
  noteRequired?: boolean;
}) {
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const labels = Object.fromEntries(reasons.map((r) => [r.value, r.label]));
  const reasonId = useId();
  const noteId = useId();
  return (
    <Dialog open={open} onOpenChange={(next) => onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{consequence}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor={reasonId}>Reason</Label>
            <Select
              value={reason}
              onValueChange={(value) => setReason(value)}
              items={labels}
            >
              <SelectTrigger id={reasonId} className="w-full">
                <SelectValue placeholder="Choose a reason" />
              </SelectTrigger>
              <SelectContent>
                {reasons.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={noteId}>
              {noteRequired ? "Note (required)" : "Note"}
            </Label>
            <Textarea
              id={noteId}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="What happened? The note stays with the record."
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={!reason || pending || (noteRequired && !note.trim())}
            onClick={() => reason && onConfirm({ reason, note })}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

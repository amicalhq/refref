import { useState, type ReactElement } from "react";
import { toast } from "@refref/ui/components/toast";
import { Button } from "@refref/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@refref/ui/components/ui/dialog";
import { Input } from "@refref/ui/components/ui/input";
import { Label } from "@refref/ui/components/ui/label";
import { SegmentedControl } from "@refref/ui/components/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@refref/ui/components/ui/select";
import { useConsoleMutation } from "../lib/console";
import type { Program } from "../lib/customer-rows";
import { referrerInvalidates } from "./referrer-actions";
import { programKindLabels } from "@refref/types";

/** The one Program of a list of one, which the dialogs choose by default. */
const onlyProgram = (programs: Program[]) =>
  programs.length === 1 ? (programs[0]?.id ?? null) : null;

/**
 * The Program choice of an action dialog. `programs` are the Programs the
 * action applies to; an empty list explains why there is nothing to pick.
 */
function ProgramPicker({
  programs,
  value,
  onChange,
  empty,
}: {
  programs: Program[];
  value: string | null;
  onChange: (id: string | null) => void;
  empty: string;
}) {
  if (programs.length === 0)
    return <p className="text-muted-foreground text-[13px]">{empty}</p>;
  return (
    <Select
      value={value}
      onValueChange={onChange}
      items={Object.fromEntries(programs.map((p) => [p.id, p.name]))}
    >
      <SelectTrigger aria-label="Program" className="w-full">
        <SelectValue placeholder="Choose a Program" />
      </SelectTrigger>
      <SelectContent>
        {programs.map((program) => (
          <SelectItem key={program.id} value={program.id}>
            {program.name}
            <span className="text-muted-foreground ml-auto text-[11px]">
              {programKindLabels[program.kind]}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * A dialog with a form: title, why, the fields, and the submit button. A
 * dialog without `trigger` opens from its page's own control.
 */
function ActionDialog({
  trigger,
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  canSubmit,
  pending,
  onSubmit,
  children,
}: {
  trigger?: ReactElement;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  submitLabel: string;
  canSubmit: boolean;
  pending: boolean;
  onSubmit: () => void;
  children: ReactElement;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger render={trigger} />}
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSubmit) onSubmit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {children}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit || pending}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Enroll a customer" of the Customers list: the customer by kind and the
 * tenant's external ID, and a Program. Core resolves the customer or
 * creates it. Name and email are not part of the enroll
 * contract, so the form does not ask for them.
 */
export function EnrollCustomerDialog({
  projectId,
  programs,
  open,
  onOpenChange,
  onEnrolled,
}: {
  projectId: string;
  programs: Program[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEnrolled: (participantId: string) => void;
}) {
  const [kind, setKind] = useState<"individual" | "group">("individual");
  const [externalId, setExternalId] = useState("");
  const [picked, setProgramId] = useState<string | null>(null);
  const programId = picked ?? onlyProgram(programs);
  const enroll = useConsoleMutation("referrers.enroll", {
    projectId,
    invalidates: referrerInvalidates,
    onSuccess: (result) => {
      toast.success("Customer enrolled.");
      onOpenChange(false);
      setExternalId("");
      onEnrolled(result.participantId);
    },
    onError: (error) => toast.error(error.message),
  });
  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Enroll a customer"
      description="Name the customer by the ID your product uses. If RefRef has not seen it yet, enrolling creates it."
      submitLabel="Enroll customer"
      canSubmit={externalId.trim() !== "" && programId !== null}
      pending={enroll.isPending}
      onSubmit={() =>
        programId &&
        enroll.mutate({
          participant: { kind, externalId: externalId.trim() },
          programId,
        })
      }
    >
      <div className="grid gap-4">
        <div className="grid gap-1.5">
          <Label>Kind</Label>
          <SegmentedControl
            label="Kind"
            value={kind}
            onChange={setKind}
            options={[
              { value: "individual", label: "Person" },
              { value: "group", label: "Company" },
            ]}
            className="w-fit"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="enroll-external-id">External ID</Label>
          <Input
            id="enroll-external-id"
            name="externalId"
            value={externalId}
            onChange={(event) => setExternalId(event.target.value)}
            placeholder="user_123"
            autoComplete="off"
          />
        </div>
        <div className="grid gap-1.5">
          <Label>Program</Label>
          <ProgramPicker
            programs={programs}
            value={programId}
            onChange={setProgramId}
            empty="Create a Program first."
          />
        </div>
      </div>
    </ActionDialog>
  );
}

/** "Enroll in a Program" of the profile, for Programs without an open enrollment. */
export function EnrollByIdDialog({
  projectId,
  participantId,
  programs,
  trigger,
}: {
  projectId: string;
  participantId: string;
  programs: Program[];
  trigger: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [picked, setProgramId] = useState<string | null>(null);
  const programId = picked ?? onlyProgram(programs);
  const enroll = useConsoleMutation("referrers.enrollById", {
    projectId,
    invalidates: referrerInvalidates,
    onSuccess: () => {
      toast.success("Enrolled.");
      setOpen(false);
      setProgramId(null);
    },
    onError: (error) => toast.error(error.message),
  });
  return (
    <ActionDialog
      trigger={trigger}
      open={open}
      onOpenChange={setOpen}
      title="Enroll in a Program"
      description="The customer can earn in the Program from now on. A customer can be in several Programs at once."
      submitLabel="Enroll"
      canSubmit={programId !== null}
      pending={enroll.isPending}
      onSubmit={() => programId && enroll.mutate({ participantId, programId })}
    >
      <ProgramPicker
        programs={programs}
        value={programId}
        onChange={setProgramId}
        empty="The customer is already enrolled in every Program."
      />
    </ActionDialog>
  );
}

/** "Create a code" of the profile: one code per referral Program. */
export function CreateCodeDialog({
  projectId,
  participantId,
  programs,
  trigger,
}: {
  projectId: string;
  participantId: string;
  programs: Program[];
  trigger: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [picked, setProgramId] = useState<string | null>(null);
  const programId = picked ?? onlyProgram(programs);
  const create = useConsoleMutation("referrers.createRefCode", {
    projectId,
    invalidates: referrerInvalidates,
    onSuccess: (result) => {
      toast.success(`Code ${result.code} created.`);
      setOpen(false);
      setProgramId(null);
    },
    onError: (error) => toast.error(error.message),
  });
  return (
    <ActionDialog
      trigger={trigger}
      open={open}
      onOpenChange={setOpen}
      title="Create a referral code"
      description="The code and its share link work as soon as they exist. A customer has one code in each referral Program."
      submitLabel="Create code"
      canSubmit={programId !== null}
      pending={create.isPending}
      onSubmit={() => programId && create.mutate({ participantId, programId })}
    >
      <ProgramPicker
        programs={programs}
        value={programId}
        onChange={setProgramId}
        empty="The customer has a code in every referral Program."
      />
    </ActionDialog>
  );
}

/**
 * Ends an open enrollment, after a confirmation. The customer keeps their
 * code and earned rewards; they stop earning in the Program.
 */
export function EndEnrollmentButton({
  projectId,
  enrollmentId,
  programName,
}: {
  projectId: string;
  enrollmentId: string;
  programName: string;
}) {
  const [open, setOpen] = useState(false);
  const end = useConsoleMutation("referrers.endEnrollment", {
    projectId,
    invalidates: referrerInvalidates,
    onSuccess: () => {
      toast.success("Enrollment ended.");
      setOpen(false);
    },
    onError: (error) => toast.error(error.message),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button
            size="xs"
            variant="ghost"
            aria-label={`End enrollment in ${programName}`}
          >
            End
          </Button>
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>End the enrollment in {programName}?</DialogTitle>
          <DialogDescription>
            The customer stops earning in this Program from now on. Their code,
            links, and rewards already earned stay. You can enroll them again
            later.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={end.isPending}
            onClick={() => end.mutate({ enrollmentId })}
          >
            End enrollment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

import { useState, type FormEvent } from "react";
import { toast } from "@refref/ui/components/toast";
import { recordedReferralNoteSchema } from "@refref/api-contracts/v1";
import { hasReferrers, type ParticipantKind } from "@refref/types";
import { SegmentedControl } from "@refref/ui/components/segmented-control";
import { Button } from "@refref/ui/components/ui/button";
import { Input } from "@refref/ui/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@refref/ui/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@refref/ui/components/ui/sheet";
import { useConsoleMutation, useConsoleQuery } from "../lib/console";
import { ParticipantKindSelect } from "./participant-kind-select";
import { Field } from "./form-field";

/**
 * "Record referral": records a referral that the team
 * already knows, for example from a sales call, with the operation of
 * `POST /v1/referrals`. The operator names the referred customer by its ID
 * in the product, and the referrer by its referral code or its ID. RefRef
 * never looks a person up by name or email. The referral has no signup or
 * purchase behind it; the Events of the customer that RefRef receives after
 * it use it.
 */
export function RecordReferralSheet({
  open,
  onOpenChange,
  projectId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
}) {
  const programs = useConsoleQuery("program.getAll", {}, projectId).data;
  const [picked, setPicked] = useState<string | null>(null);
  const [refereeKind, setRefereeKind] = useState<ParticipantKind>("individual");
  const [refereeId, setRefereeId] = useState("");
  const [by, setBy] = useState<"code" | "id">("code");
  const [refCode, setRefCode] = useState("");
  const [referrerKind, setReferrerKind] =
    useState<ParticipantKind>("individual");
  const [referrerId, setReferrerId] = useState("");
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const record = useConsoleMutation("referrals.record", {
    projectId,
    invalidates: ["referrals.getAll"],
  });

  const eligible = (programs ?? []).filter(
    (program) => hasReferrers(program.kind) && program.status === "active",
  );
  const programId =
    picked ?? (eligible.length === 1 ? (eligible[0]?.id ?? null) : null);
  const body = {
    programId: programId ?? "",
    referee: { kind: refereeKind, externalId: refereeId.trim() },
    ...(by === "code"
      ? { refCode: refCode.trim() }
      : { referrer: { kind: referrerKind, externalId: referrerId.trim() } }),
    ...(note.trim() && { note: note.trim() }),
  };
  const errors = {
    program: programId === null ? "Choose the Program." : undefined,
    referee: refereeId.trim()
      ? undefined
      : "Enter the ID of the customer in your product.",
    referrer:
      by === "code"
        ? refCode.trim()
          ? undefined
          : "Enter the referral code of the referrer."
        : referrerId.trim()
          ? undefined
          : "Enter the ID of the referrer in your product.",
    note:
      note.trim() && !recordedReferralNoteSchema.safeParse(note).success
        ? "Use one line of at most 500 characters."
        : undefined,
  };
  const valid = Object.values(errors).every((error) => error === undefined);

  const close = () => {
    onOpenChange(false);
    setPicked(null);
    setRefereeId("");
    setRefCode("");
    setReferrerId("");
    setNote("");
    setTried(false);
    record.reset();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!valid || record.isPending) return;
    record.mutate(body, {
      onSuccess: () => {
        toast.success("Referral recorded.");
        close();
      },
    });
  };
  const shown = (error: string | undefined) => (tried ? error : undefined);

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
    >
      <SheetContent className="w-full gap-0 sm:max-w-md">
        <form onSubmit={submit} noValidate className="flex h-full flex-col">
          <SheetHeader className="border-b">
            <SheetTitle>Record a referral</SheetTitle>
            <SheetDescription className="text-[13px]">
              For a referral that you learned of another way, such as a sales
              call. Purchases of the customer that arrive after it count for the
              referrer.
            </SheetDescription>
          </SheetHeader>

          <div className="grid flex-1 content-start gap-4 overflow-y-auto p-4">
            <Field
              id="record-program"
              label="Program"
              error={shown(errors.program)}
            >
              {eligible.length === 0 ? (
                <p className="text-muted-foreground text-[13px]">
                  {programs
                    ? "Create an active referral Program first."
                    : "Loading the Programs…"}
                </p>
              ) : (
                <Select
                  value={programId}
                  onValueChange={setPicked}
                  items={Object.fromEntries(
                    eligible.map((program) => [program.id, program.name]),
                  )}
                >
                  <SelectTrigger id="record-program" className="w-full">
                    <SelectValue placeholder="Choose a Program" />
                  </SelectTrigger>
                  <SelectContent>
                    {eligible.map((program) => (
                      <SelectItem key={program.id} value={program.id}>
                        {program.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
            <Field
              id="record-referee"
              label="Referred customer ID"
              hint="The ID of the customer in your product. RefRef adds the customer if it does not know it."
              error={shown(errors.referee)}
            >
              <div className="flex gap-2">
                <ParticipantKindSelect
                  value={refereeKind}
                  onChange={setRefereeKind}
                />
                <Input
                  id="record-referee"
                  name="referee"
                  value={refereeId}
                  autoComplete="off"
                  onChange={(event) => setRefereeId(event.target.value)}
                />
              </div>
            </Field>
            <div className="grid gap-2">
              <SegmentedControl
                label="Name the referrer by"
                value={by}
                onChange={setBy}
                options={[
                  { value: "code", label: "Referral code" },
                  { value: "id", label: "Referrer ID" },
                ]}
              />
              {by === "code" ? (
                <Field
                  id="record-code"
                  label="Referral code"
                  hint="The code of the referrer in this Program."
                  error={shown(errors.referrer)}
                >
                  <Input
                    id="record-code"
                    name="refCode"
                    value={refCode}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => setRefCode(event.target.value)}
                  />
                </Field>
              ) : (
                <Field
                  id="record-referrer"
                  label="Referrer ID"
                  hint="The ID of the referrer in your product. It must be enrolled in the Program."
                  error={shown(errors.referrer)}
                >
                  <div className="flex gap-2">
                    <ParticipantKindSelect
                      value={referrerKind}
                      onChange={setReferrerKind}
                    />
                    <Input
                      id="record-referrer"
                      name="referrer"
                      value={referrerId}
                      autoComplete="off"
                      onChange={(event) => setReferrerId(event.target.value)}
                    />
                  </div>
                </Field>
              )}
            </div>
            <Field
              id="record-note"
              label="Note"
              optional
              hint="Where the referral came from. RefRef keeps it with the referral."
              error={shown(errors.note)}
            >
              <Input
                id="record-note"
                name="note"
                value={note}
                maxLength={500}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Sales call, 12 March"
              />
            </Field>
            {record.error && (
              <p role="alert" className="text-danger text-[13px]">
                {record.error.message}
              </p>
            )}
          </div>

          <SheetFooter className="flex-row justify-end border-t">
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={(tried && !valid) || record.isPending}
            >
              Record referral
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

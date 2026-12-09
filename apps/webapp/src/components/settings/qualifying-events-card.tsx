import { useState } from "react";
import { toast } from "@refref/ui/components/toast";
import { eventTypes, eventTypeSchema } from "@refref/types";
import { Button } from "@refref/ui/components/ui/button";
import { Card, CardContent, CardFooter } from "@refref/ui/components/ui/card";
import { Checkbox } from "@refref/ui/components/ui/checkbox";
import { Input } from "@refref/ui/components/ui/input";
import { Separator } from "@refref/ui/components/ui/separator";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { useConsoleMutation, useConsoleQuery } from "../../lib/console";

const typeHelp: Record<string, string> = {
  signup: "The customer signs up.",
  purchase:
    "The customer pays. The start of a subscription counts as a purchase.",
};

const sameTypes = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((type) => b.includes(type));

/**
 * The event types that can start a referral (`qualifyingEventTypes`). A
 * referral starts at the first of these events of a
 * referred customer; events of every type then use it. Every member reads
 * the list; an owner or admin changes it.
 */
export function QualifyingEventsCard({ projectId }: { projectId: string }) {
  const isAdmin = useIsWorkspaceAdmin();
  const { data: project } = useConsoleQuery("project.get", {}, projectId);
  // The unsaved list; null while it is the saved one.
  const [selected, setSelected] = useState<string[] | null>(null);
  const [newType, setNewType] = useState("");
  const [newTypeError, setNewTypeError] = useState<string>();
  const save = useConsoleMutation("project.updateQualifyingEventTypes", {
    projectId,
    invalidates: ["project.get", "project.getAll"],
    onSuccess: () => toast.success("Referral events saved"),
    onError: (error) => toast.error(error.message),
  });

  const header = (
    <div className="space-y-2 px-6 pt-6">
      <div className="text-base font-medium">Referral events</div>
      <div className="text-sm text-muted-foreground">
        The events that can start a referral. A referral starts at the first of
        these events after the customer clicked a referral link or entered a
        referral code. Events of every type then use that referral, and reward
        rules can name any event.
      </div>
    </div>
  );
  if (!project)
    return (
      <Card className="w-full pb-6 text-start">
        {header}
        <CardContent>
          <Skeleton className="h-20 w-full" />
        </CardContent>
      </Card>
    );

  const saved = project.qualifyingEventTypes;
  const current = selected ?? saved;
  // The built-in types first; an unchecked saved type stays in the list.
  const rows = [...new Set([...eventTypes, ...saved, ...current])];
  const editable = isAdmin === true && !save.isPending;
  const toggle = (type: string, checked: boolean) =>
    setSelected(
      rows.filter((row) => (row === type ? checked : current.includes(row))),
    );
  const addType = () => {
    const parsed = eventTypeSchema.safeParse(newType.trim());
    if (!parsed.success) {
      setNewTypeError(
        "Enter custom_ and a name, in lowercase letters, digits, and underscores.",
      );
      return;
    }
    if (!current.includes(parsed.data)) setSelected([...current, parsed.data]);
    setNewType("");
    setNewTypeError(undefined);
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({
          qualifyingEventTypes: rows.filter((row) => current.includes(row)),
        });
      }}
    >
      <Card className="w-full pb-0 text-start">
        {header}
        <CardContent className="space-y-4">
          <fieldset className="grid gap-2">
            <legend className="sr-only">Referral events</legend>
            {rows.map((type) => (
              <label key={type} className="flex items-start gap-2 text-[13px]">
                <Checkbox
                  className="mt-0.5"
                  aria-label={type}
                  checked={current.includes(type)}
                  disabled={!editable}
                  onCheckedChange={(checked) => toggle(type, checked)}
                />
                <span>
                  <span className="font-mono text-[12px]">{type}</span>
                  <span className="text-muted-foreground block text-[12px]">
                    {typeHelp[type] ?? "Your custom event."}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          {isAdmin === true && (
            <div className="space-y-1">
              <div className="flex gap-2">
                <Input
                  name="customEventType"
                  aria-label="Custom event type"
                  className="font-mono text-[13px] sm:max-w-64"
                  placeholder="custom_demo_booked"
                  value={newType}
                  disabled={!editable}
                  onChange={(event) => setNewType(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return;
                    event.preventDefault();
                    addType();
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={!editable || !newType.trim()}
                  onClick={addType}
                >
                  Add custom event
                </Button>
              </div>
              {newTypeError && (
                <p role="alert" className="text-xs text-destructive">
                  {newTypeError}
                </p>
              )}
            </div>
          )}
          {isAdmin === false && (
            <p className="text-muted-foreground text-[13px]">
              Only a Workspace owner or admin can change referral events.
            </p>
          )}
        </CardContent>
        <Separator />
        <CardFooter className="flex flex-col justify-between gap-4 rounded-b-xl md:flex-row border-t bg-sidebar !py-5">
          <div className="text-center text-muted-foreground text-xs md:text-start md:text-sm">
            Pick at least one. Live and Sandbox each keep their own list.
          </div>
          {isAdmin === true && (
            <Button
              type="submit"
              disabled={
                !editable || current.length === 0 || sameTypes(current, saved)
              }
            >
              {save.isPending ? "Saving..." : "Save"}
            </Button>
          )}
        </CardFooter>
      </Card>
    </form>
  );
}

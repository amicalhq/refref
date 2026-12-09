import { useRef, useState } from "react";
import { toast } from "@refref/ui/components/toast";
import { StickySaveBarRelative } from "@refref/ui/components/sticky-save-bar";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@refref/ui/components/reui/frame";
import { Button } from "@refref/ui/components/ui/button";
import { Input } from "@refref/ui/components/ui/input";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { useConsoleMutation } from "../../lib/console";
import { DeliveryCard } from "./delivery-card";
import { EndProgramDialog } from "./program-lifecycle";
import { SignupEnrollmentCard } from "./signup-enrollment-card";
import { kindLabels, type Program } from "./program-model";
import { SettingsRow as Row } from "./settings-row";

/**
 * The settings of a Program: its name and landing page (one save bar), the
 * enrollment at sign-up of a referral Program (a switch that saves at once),
 * how it delivers its rewards (a card with its own save), and ending it. Only a
 * Workspace owner or admin changes them.
 */
export function SettingsTab({
  projectId,
  program,
}: {
  projectId: string;
  program: Program;
}) {
  const isAdmin = useIsWorkspaceAdmin() === true;
  const storedUrl = program.config?.brandConfig?.landingPageUrl ?? "";
  const [name, setName] = useState(program.name);
  const [url, setUrl] = useState(storedUrl);
  const [ending, setEnding] = useState(false);
  // A saved value loads again and its field follows it; an unsaved edit of
  // the other field stays, as after a save that failed half way.
  const [stored, setStored] = useState({ name: program.name, url: storedUrl });
  if (stored.name !== program.name || stored.url !== storedUrl) {
    setStored({ name: program.name, url: storedUrl });
    if (stored.name !== program.name) setName(program.name);
    if (stored.url !== storedUrl) setUrl(storedUrl);
  }
  const dirty = name !== program.name || url !== storedUrl;
  const invalidates = ["program.getById", "program.getAll"] as const;
  const rename = useConsoleMutation("program.updateName", {
    projectId,
    invalidates: [...invalidates],
  });
  const updateConfig = useConsoleMutation("program.updateConfig", {
    projectId,
    invalidates: [...invalidates],
  });

  const form = useRef<HTMLFormElement>(null);
  // One save at a time: a second submit while one runs would send twice.
  const saving = useRef(false);

  // The name and the landing page are two operations, so the first can
  // succeed and the second fail; the toast then says which was saved.
  const save = async () => {
    if (saving.current || !dirty || !isAdmin) return;
    saving.current = true;
    let renamed = false;
    try {
      if (name !== program.name) {
        await rename.mutateAsync({ id: program.id, name });
        renamed = true;
      }
      const landing = url.trim();
      if (url !== storedUrl && program.config)
        await updateConfig.mutateAsync({
          id: program.id,
          config: {
            ...program.config,
            brandConfig: { ...(landing && { landingPageUrl: landing }) },
          },
        });
      toast.success("Program settings saved");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(
        renamed
          ? `The name was saved, but the landing page was not: ${message}`
          : message,
      );
    } finally {
      saving.current = false;
    }
  };

  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <form
        ref={form}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Frame spacing="sm">
          <FrameHeader>
            <FrameTitle className="text-[13px] font-medium">General</FrameTitle>
            {!isAdmin && (
              <FrameDescription className="text-[11px]">
                Only a Workspace owner or admin can change these settings.
              </FrameDescription>
            )}
          </FrameHeader>
          <FramePanel className="divide-y p-0">
            <Row
              label="Program name"
              help="How your team finds this Program in the Console."
              htmlFor="program-settings-name"
            >
              <Input
                id="program-settings-name"
                name="name"
                required
                maxLength={100}
                disabled={!isAdmin}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </Row>
            <Row
              label="Landing page URL"
              help={
                program.kind === "loyalty"
                  ? "Where the Program sends members."
                  : "Referral links send visitors to this page. Without one, customers share a referral code."
              }
              htmlFor="program-settings-url"
            >
              <Input
                id="program-settings-url"
                name="landingPageUrl"
                type="url"
                disabled={!isAdmin}
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://your-product.com/signup"
              />
            </Row>
            <Row
              label="Type"
              help="Decides who refers and who a rule can reward. It cannot change after creation."
            >
              <span className="text-[13px]">{kindLabels[program.kind]}</span>
            </Row>
          </FramePanel>
        </Frame>
      </form>

      {program.kind === "referral" && (
        <SignupEnrollmentCard projectId={projectId} program={program} />
      )}
      <DeliveryCard projectId={projectId} program={program} />

      {isAdmin &&
        (program.status === "active" || program.status === "paused") && (
          <Frame spacing="sm">
            <FrameHeader>
              <FrameTitle className="text-[13px] font-medium">
                End this Program
              </FrameTitle>
            </FrameHeader>
            <FramePanel className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-muted-foreground max-w-xl text-[13px]">
                Ends it for good: no new referrals, and Events after the end
                earn nothing. Earned rewards are kept and still delivered. To
                stop for a while, pause it instead.
              </p>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => setEnding(true)}
              >
                End program
              </Button>
            </FramePanel>
          </Frame>
        )}
      <EndProgramDialog
        projectId={projectId}
        program={program}
        open={ending}
        onOpenChange={setEnding}
      />
      <StickySaveBarRelative
        className="bottom-3 rounded-xl border shadow-lg"
        isDirty={dirty && isAdmin}
        // Through the form, so its required and URL checks run first.
        onSave={() => form.current?.requestSubmit()}
        onDiscard={() => {
          setName(program.name);
          setUrl(storedUrl);
        }}
        isSaving={rename.isPending || updateConfig.isPending}
        message="You have unsaved Program settings"
      />
    </div>
  );
}

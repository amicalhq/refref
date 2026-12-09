import { toast } from "@refref/ui/components/toast";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@refref/ui/components/reui/frame";
import { Switch } from "@refref/ui/components/ui/switch";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { useConsoleMutation } from "../../lib/console";
import type { Program } from "./program-model";
import { SettingsRow } from "./settings-row";

/**
 * "Enroll every new customer" of a referral Program: the
 * switch of `enrollAtSignup`, on unless it is false, which saves at once.
 * `program.updateConfig` replaces the whole config, so the switch sends the
 * stored config with the one field changed.
 */
export function SignupEnrollmentCard({
  projectId,
  program,
}: {
  projectId: string;
  program: Program;
}) {
  const isAdmin = useIsWorkspaceAdmin() === true;
  const isOn = program.config?.enrollAtSignup !== false;
  const update = useConsoleMutation("program.updateConfig", {
    projectId,
    invalidates: ["program.getById", "program.getAll"],
    onSuccess: (_result, input) =>
      toast.success(
        input.config.enrollAtSignup === false
          ? "New customers are no longer enrolled at sign-up."
          : "New customers are enrolled at sign-up.",
      ),
    onError: (error) => toast.error(error.message),
  });
  return (
    <Frame spacing="sm">
      <FrameHeader>
        <FrameTitle className="text-[13px] font-medium">Enrollment</FrameTitle>
        {!isAdmin && (
          <FrameDescription className="text-[11px]">
            Only a Workspace owner or admin can change this setting.
          </FrameDescription>
        )}
      </FrameHeader>
      <FramePanel className="divide-y p-0">
        <SettingsRow
          id="signup-enrollment"
          label="Enroll every new customer"
          help="When your backend reports a sign-up, the new customer can refer at once and gets a referral code, before they open the Widget. Turn this off to enroll customers only when they first open the Widget or when your backend enrolls them. Customers who signed up earlier are not enrolled."
        >
          <Switch
            checked={isOn}
            disabled={!isAdmin || !program.config || update.isPending}
            aria-labelledby="signup-enrollment-label"
            aria-describedby="signup-enrollment-help"
            onCheckedChange={(checked) => {
              if (program.config)
                update.mutate({
                  id: program.id,
                  config: { ...program.config, enrollAtSignup: checked },
                });
            }}
          />
        </SettingsRow>
      </FramePanel>
    </Frame>
  );
}

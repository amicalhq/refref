import { DesignConfig } from "./design-config";
import { WidgetInstall } from "./install-tab";
import type { Program } from "./program-model";

/**
 * The Widget of a referral Program: its design with a live
 * preview, then its install steps.
 */
export function WidgetTab({
  projectId,
  program,
}: {
  projectId: string;
  program: Program;
}) {
  return (
    <div className="flex flex-col gap-8">
      <DesignConfig projectId={projectId} programId={program.id} />
      <WidgetInstall projectId={projectId} program={program} />
    </div>
  );
}

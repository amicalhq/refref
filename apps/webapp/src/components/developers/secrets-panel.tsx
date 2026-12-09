import { useState } from "react";
import { Check, Copy, Eye, EyeOff, LockKeyhole } from "lucide-react";
import { toast } from "@refref/ui/components/toast";
import { EmptyState } from "@refref/ui/components/empty-state";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@refref/ui/components/reui/frame";
import { Button } from "@refref/ui/components/ui/button";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { useConsoleQuery } from "../../lib/console";
import { RotateProjectSecret } from "../settings/rotate-project-secret";

/**
 * The Project credentials (`projectSecrets.get`), as the Project settings
 * page shows them: admins only, the secret masked until revealed, a copy
 * button for each, and the rotation of the secret.
 */
export function SecretsPanel({ projectId }: { projectId: string }) {
  const isAdmin = useIsWorkspaceAdmin();
  const secrets = useConsoleQuery("projectSecrets.get", {}, projectId, {
    enabled: isAdmin === true,
  });

  if (isAdmin === false)
    return (
      <EmptyState
        icon={<LockKeyhole />}
        title="Only a Workspace owner or admin can view Project credentials"
        description="Ask an owner or admin for the client ID and secret of this Project."
      />
    );

  return (
    <Frame spacing="sm" className="max-w-3xl">
      <FrameHeader className="flex flex-row items-start justify-between gap-3">
        <div>
          <FrameTitle className="text-[13px] font-medium">
            Project credentials
          </FrameTitle>
          <FrameDescription className="text-[11px]">
            Your backend signs RefRef tokens with the secret. Keep it on your
            server; never put it in browser code.
          </FrameDescription>
        </div>
        {isAdmin === true && <RotateProjectSecret projectId={projectId} />}
      </FrameHeader>
      <FramePanel className="divide-y p-0">
        {/* After an error the credentials never load: no skeletons. */}
        {secrets.error ? (
          <p role="alert" className="text-danger p-3 text-[13px]">
            {secrets.error.message}
          </p>
        ) : (
          <>
            <Credential label="Client ID" value={secrets.data?.clientId} />
            <Credential
              label="Client secret"
              value={secrets.data?.clientSecret}
              masked
            />
          </>
        )}
      </FramePanel>
    </Frame>
  );
}

function Credential({
  label,
  value,
  masked = false,
}: {
  label: string;
  value: string | undefined;
  masked?: boolean;
}) {
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const hidden = masked && !revealed;
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error(`${label} was not copied`);
    }
  };
  return (
    <div className="flex items-center gap-3 px-3 py-3">
      <div className="text-muted-foreground w-28 shrink-0 text-[13px]">
        {label}
      </div>
      <div className="min-w-0 flex-1">
        {value === undefined ? (
          <Skeleton className="h-4 w-64" />
        ) : (
          <code
            aria-label={hidden ? `${label}, hidden` : label}
            className="block truncate font-mono text-[12px]"
          >
            {hidden ? "•".repeat(Math.min(value.length, 32)) : value}
          </code>
        )}
      </div>
      {value !== undefined && (
        <div className="flex shrink-0 items-center gap-1">
          {masked && (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={revealed ? `Hide ${label}` : `Reveal ${label}`}
              aria-pressed={revealed}
              onClick={() => setRevealed(!revealed)}
            >
              {revealed ? <EyeOff /> : <Eye />}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="h-7"
            aria-label={`Copy ${label}`}
            onClick={() => void copy(value)}
          >
            {copied ? <Check /> : <Copy />}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      )}
    </div>
  );
}

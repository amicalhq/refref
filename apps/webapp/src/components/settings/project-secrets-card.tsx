import { useState } from "react";
import { Copy, Eye, EyeOff } from "lucide-react";
import { toast } from "@refref/ui/components/toast";
import { Button } from "@refref/ui/components/ui/button";
import { Card, CardContent, CardFooter } from "@refref/ui/components/ui/card";
import { Input } from "@refref/ui/components/ui/input";
import { Label } from "@refref/ui/components/ui/label";
import { Separator } from "@refref/ui/components/ui/separator";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { useConsoleQuery } from "../../lib/console";
import { RotateProjectSecret } from "./rotate-project-secret";

export function ProjectSecretsCard({ projectId }: { projectId: string }) {
  const [showSecret, setShowSecret] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const isAdmin = useIsWorkspaceAdmin();
  const { data: secrets, isLoading } = useConsoleQuery(
    "projectSecrets.get",
    {},
    projectId,
    { enabled: isAdmin === true },
  );

  const copyToClipboard = async (value: string, fieldName: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(fieldName);
      toast.success(`${fieldName} copied to clipboard`);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      toast.error(`Failed to copy ${fieldName}`);
    }
  };

  if (isAdmin === false) {
    return (
      <Card className="w-full text-start">
        <CardContent className="text-sm text-muted-foreground">
          Only a Workspace owner or admin can view Project credentials.
        </CardContent>
      </Card>
    );
  }

  if (isLoading || !secrets) {
    return (
      <Card className="w-full pb-0 text-start">
        <div className="flex justify-between items-center px-6 pt-6">
          <div className="space-y-2">
            <div className="text-base font-medium">Project Credentials</div>
            <div className="text-sm text-muted-foreground">
              Use these credentials to authenticate API requests
            </div>
          </div>
        </div>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-9 w-full" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-9 w-full" />
          </div>
        </CardContent>
        <Separator />
        <CardFooter className="flex flex-col justify-between gap-4 rounded-b-xl md:flex-row border-t bg-sidebar !py-5">
          <div className="text-center text-muted-foreground text-xs md:text-start md:text-sm">
            Keep your client secret secure and never share it publicly.
          </div>
        </CardFooter>
      </Card>
    );
  }

  const credentials = [
    {
      id: "clientId",
      label: "Client ID",
      value: secrets.clientId,
      masked: false,
    },
    {
      id: "clientSecret",
      label: "Client Secret",
      value: secrets.clientSecret,
      masked: true,
    },
  ];

  return (
    <Card className="w-full pb-0 text-start">
      <div className="flex justify-between items-center px-6 pt-6">
        <div className="space-y-2">
          <div className="text-base font-medium">Project Credentials</div>
          <div className="text-sm text-muted-foreground">
            Use these credentials to authenticate API requests
          </div>
        </div>
      </div>
      <CardContent className="space-y-4">
        {credentials.map((credential) => (
          <div key={credential.id} className="space-y-2">
            <Label htmlFor={credential.id}>{credential.label}</Label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Input
                  id={credential.id}
                  value={credential.value}
                  type={credential.masked && !showSecret ? "password" : "text"}
                  readOnly
                  className="font-mono pr-10"
                />
                {credential.masked && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="absolute right-0 top-0 h-full px-3 hover:bg-transparent"
                    onClick={() => setShowSecret(!showSecret)}
                  >
                    {showSecret ? (
                      <EyeOff className="h-4 w-4 text-muted-foreground" />
                    ) : (
                      <Eye className="h-4 w-4 text-muted-foreground" />
                    )}
                  </Button>
                )}
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void copyToClipboard(credential.value, credential.label)
                }
                className="shrink-0"
              >
                <Copy className="h-4 w-4 mr-1" />
                {copiedField === credential.label ? "Copied!" : "Copy"}
              </Button>
            </div>
          </div>
        ))}
      </CardContent>
      <Separator />
      <CardFooter className="flex flex-col justify-between gap-4 rounded-b-xl md:flex-row border-t bg-sidebar !py-5">
        <div className="text-center text-muted-foreground text-xs md:text-start md:text-sm">
          Keep your client secret secure and never share it publicly.
        </div>
        <RotateProjectSecret projectId={projectId} />
      </CardFooter>
    </Card>
  );
}

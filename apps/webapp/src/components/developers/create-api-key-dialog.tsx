import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { z } from "zod";
import { Button } from "@refref/ui/components/ui/button";
import { Input } from "@refref/ui/components/ui/input";
import { Label } from "@refref/ui/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@refref/ui/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@refref/ui/components/ui/select";
import { toast } from "@refref/ui/components/toast";
import { SecretDialog } from "../secret-dialog";
import { Checkbox } from "@refref/ui/components/ui/checkbox";
import {
  RadioGroup,
  RadioGroupItem,
} from "@refref/ui/components/ui/radio-group";
import {
  allProjects,
  apiKeyActions,
  apiKeyPresetPermissions,
  apiKeyPresets,
  apiKeyProjectsField,
  apiKeyResources,
  projectEnvironments,
  type ApiKeyPreset,
  type ApiKeyResource,
  type ProjectEnvironment,
} from "@refref/types";
import { authClient } from "../../lib/auth-client";
import { useConsoleQuery } from "../../lib/console";

/** The Console name of each API key environment. */
export const environmentLabels: Record<ProjectEnvironment, string> = {
  live: "Live",
  sandbox: "Sandbox",
};

/** What each permission preset allows. */
const presetLabels: Record<ApiKeyPreset, string> = {
  integration: "Integration",
  read_only: "Read-only",
  full_access: "Full access",
  custom: "Custom",
};
const presetHelp: Record<ApiKeyPreset, string> = {
  integration:
    "For your app backend: send Events, identify, enroll participants, read Programs and Rewards, record fulfillment, and manage webhooks.",
  read_only:
    "Reads Programs, participants, referrals, Rewards, and webhooks. Changes nothing.",
  full_access: "Every API operation, also Program changes and Reward voids.",
  custom: "Choose each permission.",
};
/**
 * The access of a listed key in a few words: its preset, or
 * "Custom", and its Projects. A key without permissions no longer works.
 */
export function describeKeyAccess(
  permissions: Record<string, string[]> | null | undefined,
): string {
  const { [apiKeyProjectsField]: projects, ...rest } = permissions ?? {};
  if (!projects || projects.length === 0)
    return "No permissions: create a new key";
  const same = (preset: Exclude<ApiKeyPreset, "custom">) => {
    const expected = apiKeyPresetPermissions[preset];
    return apiKeyResources.every(
      (resource) =>
        [...(rest[resource] ?? [])].sort().join() ===
        [...(expected[resource] ?? [])].sort().join(),
    );
  };
  const preset =
    (["integration", "read_only", "full_access"] as const).find(same) ??
    "custom";
  return `${presetLabels[preset]} · ${
    projects.includes(allProjects)
      ? "all projects"
      : `${projects.length} ${projects.length === 1 ? "project" : "projects"}`
  }`;
}

const resourceLabels: Record<ApiKeyResource, string> = {
  intake: "Intake",
  participants: "Participants",
  programs: "Programs",
  referrals: "Referrals and Events",
  rewards: "Rewards",
  webhooks: "Webhooks",
};

/** The expiry choices in their order, in seconds; "0" never expires. */
const expiryOptions = [
  ["2592000", "30 days"],
  ["7776000", "90 days"],
  ["15552000", "180 days"],
  ["31536000", "1 year"],
  ["63072000", "2 years"],
  ["0", "Never"],
] as const;
const expiryLabels = Object.fromEntries(expiryOptions);

interface CreateApiKeyDialogProps {
  workspaceId: string | null;
  onCreated: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Creates a Workspace API key through core, which sets its permissions and
 * Projects, and shows the secret once.
 */
export function CreateApiKeyDialog({
  workspaceId,
  onCreated,
  open,
  onOpenChange,
}: CreateApiKeyDialogProps) {
  const [name, setName] = useState("");
  const [environment, setEnvironment] = useState<ProjectEnvironment>("live");
  const [expiresIn, setExpiresIn] = useState("0"); // Never (default)
  const [preset, setPreset] = useState<ApiKeyPreset>("integration");
  const [custom, setCustom] = useState<Record<string, string[]>>({});
  const [allProjects, setAllProjects] = useState(true);
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [createdKey, setCreatedKey] = useState<string | null>(null);

  // A Live Project and its Sandbox have one name; the key names the Project
  // of its environment.
  const projects = useConsoleQuery("project.getAll", {}, undefined, {
    enabled: open,
  });
  const environmentProjects = (projects.data ?? []).map((project) => ({
    id: environment === "live" ? project.id : project.sandbox.id,
    name: project.name,
  }));

  const createKeyMutation = useMutation({
    mutationFn: async (input: { name: string; expiresIn?: number }) => {
      if (!workspaceId) throw new Error("No active workspace");
      // The key configuration is the key's environment; its permissions and
      // Projects are set by core.
      return z.object({ key: z.string() }).parse(
        await authClient.$fetch("/refref/api-keys", {
          method: "POST",
          throw: true,
          body: {
            ...input,
            configId: environment,
            organizationId: workspaceId,
            preset,
            ...(preset === "custom" && { permissions: custom }),
            ...(!allProjects && { projectIds }),
          },
        }),
      );
    },
    onSuccess: (data) => {
      setCreatedKey(data.key);
      toast.success("API key created successfully");
      onCreated();
    },
    onError: (error) => {
      toast.error(error.message || "Failed to create API key");
    },
  });

  const handleCreate = () => {
    if (!name.trim()) {
      toast.error("Please enter a name for the API key");
      return;
    }
    if (!allProjects && projectIds.length === 0) {
      toast.error("Choose at least one project");
      return;
    }
    if (
      preset === "custom" &&
      Object.values(custom).every((actions) => actions.length === 0)
    ) {
      toast.error("Choose at least one permission");
      return;
    }

    // "0" means the key never expires.
    const seconds = parseInt(expiresIn);
    createKeyMutation.mutate({
      name,
      expiresIn: seconds > 0 ? seconds : undefined,
    });
  };

  const handleClose = () => {
    setName("");
    setEnvironment("live");
    setExpiresIn("0");
    setPreset("integration");
    setCustom({});
    setAllProjects(true);
    setProjectIds([]);
    setCreatedKey(null);
    onOpenChange(false);
  };

  // After the creation, the key shows once; only Done closes the dialog.
  if (createdKey) {
    const access = allProjects
      ? `all ${environmentLabels[environment]} projects of the workspace, also new ones`
      : `${projectIds.length} ${environmentLabels[environment]} ${projectIds.length === 1 ? "project" : "projects"}`;
    return (
      <SecretDialog
        secret={createdKey}
        title="Save your API key"
        description={`Copy this key now: it does not show again. ${presetLabels[preset]} access to ${access}. Use it only on your server.`}
        label="API key"
        onClose={handleClose}
      />
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Create API key</DialogTitle>
          <DialogDescription>
            A secret key that your server uses to call the RefRef API. Give it
            only the permissions and projects that it needs, and never put it in
            browser or mobile code.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="name">Name *</Label>
            <Input
              id="name"
              placeholder="e.g., Production API Key"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Helps you recognize the key later
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="environment">Environment</Label>
            <Select
              value={environment}
              onValueChange={(value) => {
                setEnvironment(
                  projectEnvironments.find((option) => option === value) ??
                    "live",
                );
                setProjectIds([]);
              }}
              items={environmentLabels}
            >
              <SelectTrigger id="environment">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {projectEnvironments.map((option) => (
                  <SelectItem key={option} value={option}>
                    {environmentLabels[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              A key works only with the projects of its environment
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="permissions">Permissions</Label>
            <Select
              value={preset}
              onValueChange={(value) =>
                setPreset(
                  apiKeyPresets.find((option) => option === value) ??
                    "integration",
                )
              }
              items={presetLabels}
            >
              <SelectTrigger id="permissions">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {apiKeyPresets.map((option) => (
                  <SelectItem key={option} value={option}>
                    {presetLabels[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {presetHelp[preset]} No key reaches secrets or members.
            </p>
            {preset === "custom" && (
              <fieldset className="grid gap-1.5 rounded-md border p-3">
                <legend className="sr-only">Custom permissions</legend>
                {apiKeyResources.map((resource) => (
                  <div
                    key={resource}
                    className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]"
                  >
                    <span className="w-40 shrink-0">
                      {resourceLabels[resource]}
                    </span>
                    {(apiKeyActions[resource] as readonly string[]).map(
                      (action) => (
                        <label
                          key={action}
                          className="flex items-center gap-1.5"
                        >
                          <Checkbox
                            aria-label={`${resourceLabels[resource]} ${action}`}
                            checked={
                              custom[resource]?.includes(action) ?? false
                            }
                            onCheckedChange={(checked) =>
                              setCustom((current) => ({
                                ...current,
                                [resource]: checked
                                  ? [...(current[resource] ?? []), action]
                                  : (current[resource] ?? []).filter(
                                      (item) => item !== action,
                                    ),
                              }))
                            }
                          />
                          {action}
                        </label>
                      ),
                    )}
                  </div>
                ))}
              </fieldset>
            )}
          </div>

          <div className="space-y-2">
            <Label>Projects</Label>
            <RadioGroup
              value={allProjects ? "all" : "selected"}
              onValueChange={(value) => setAllProjects(value === "all")}
              className="grid gap-1.5"
            >
              <label className="flex items-center gap-2 text-[13px]">
                <RadioGroupItem value="all" aria-label="All projects" />
                All {environmentLabels[environment]} projects, also new ones
              </label>
              <label className="flex items-center gap-2 text-[13px]">
                <RadioGroupItem
                  value="selected"
                  aria-label="Only these projects"
                />
                Only these projects
              </label>
            </RadioGroup>
            {!allProjects && (
              <fieldset className="grid gap-1.5 rounded-md border p-3">
                <legend className="sr-only">Projects of the key</legend>
                {environmentProjects.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    {projects.isPending
                      ? "Loading projects…"
                      : `No ${environmentLabels[environment]} projects.`}
                  </p>
                )}
                {environmentProjects.map((project) => (
                  <label
                    key={project.id}
                    className="flex items-center gap-2 text-[13px]"
                  >
                    <Checkbox
                      aria-label={project.name}
                      checked={projectIds.includes(project.id)}
                      onCheckedChange={(checked) =>
                        setProjectIds((current) =>
                          checked
                            ? [...current, project.id]
                            : current.filter((id) => id !== project.id),
                        )
                      }
                    />
                    {project.name}
                  </label>
                ))}
              </fieldset>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="expiry">Expiry</Label>
            <Select
              value={expiresIn}
              onValueChange={(value) => {
                if (value !== null) setExpiresIn(value);
              }}
              items={expiryLabels}
            >
              <SelectTrigger id="expiry">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {expiryOptions.map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              When this key should expire and become invalid
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={handleClose}>
            Cancel
          </Button>
          <Button onClick={handleCreate} disabled={createKeyMutation.isPending}>
            {createKeyMutation.isPending ? "Creating…" : "Create key"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

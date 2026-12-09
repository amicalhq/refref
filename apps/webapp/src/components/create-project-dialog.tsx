import { useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@refref/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@refref/ui/components/ui/dialog";
import { FieldError } from "@refref/ui/components/ui/field";
import { Input } from "@refref/ui/components/ui/input";
import { Spinner } from "@refref/ui/components/ui/spinner";
import { httpUrl } from "@refref/types";
import {
  projectHref,
  useConsoleMutation,
  useUrlWorkspaceId,
} from "../lib/console";
import { Field } from "./form-field";

const projectUrlSchema = httpUrl();

/**
 * Creates a Project: the Live Project and its Sandbox. The name is required;
 * the website is optional. After the creation, the Programs page of the new
 * Project opens, where the operator creates the first Program.
 */
export function CreateProjectDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const workspaceId = useUrlWorkspaceId();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [urlError, setUrlError] = useState<string>();
  const create = useConsoleMutation("project.create", {
    invalidates: ["project.getAll"],
    onSuccess: (project) => {
      onOpenChange(false);
      void navigate({
        to: projectHref(workspaceId, project.id, "programs"),
      });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const website = url.trim();
    const result = website ? projectUrlSchema.safeParse(website) : undefined;
    setUrlError(result?.error?.issues[0]?.message);
    if (result?.error) return;
    create.mutate({ name, ...(website && { url: website }) });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form className="grid gap-4" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Create a Project</DialogTitle>
            <DialogDescription>
              A Project is one product: its own credentials, Programs, and
              customers, with a Sandbox to test in.
            </DialogDescription>
          </DialogHeader>
          <Field id="project-name" label="Name">
            <Input
              id="project-name"
              required
              maxLength={100}
              placeholder="Acme"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field id="project-url" label="Website" optional error={urlError}>
            <Input
              id="project-url"
              inputMode="url"
              placeholder="https://example.com"
              aria-invalid={urlError !== undefined}
              aria-describedby={urlError ? "project-url-help" : undefined}
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
          </Field>
          <FieldError>{create.error?.message}</FieldError>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending && <Spinner />}
              Create Project
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

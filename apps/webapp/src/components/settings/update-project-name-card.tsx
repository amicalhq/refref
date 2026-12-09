import { useEffect } from "react";
import { useForm } from "@tanstack/react-form";
import { toast } from "@refref/ui/components/toast";
import { z } from "zod";
import { Button } from "@refref/ui/components/ui/button";
import { Card, CardContent, CardFooter } from "@refref/ui/components/ui/card";
import { Input } from "@refref/ui/components/ui/input";
import { Separator } from "@refref/ui/components/ui/separator";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import { useConsoleMutation, useConsoleQuery } from "../../lib/console";

const projectNameSchema = z.object({
  name: z
    .string()
    .min(1, "Project name is required")
    .max(100, "Project name is too long"),
});

export function UpdateProjectNameCard({ projectId }: { projectId: string }) {
  const { data: project, isLoading } = useConsoleQuery(
    "project.get",
    {},
    projectId,
  );

  const updateProjectMutation = useConsoleMutation("project.update", {
    projectId,
    invalidates: ["project.get", "project.getAll"],
    onSuccess: () => {
      toast.success("Project name updated successfully");
    },
    onError: (error) => {
      toast.error(error.message || "Failed to update project name");
    },
  });

  const form = useForm({
    defaultValues: {
      name: project?.name || "",
    },
    onSubmit: async ({ value }) => {
      if (!project) return;

      if (value.name === project.name) {
        toast.error("Project name is the same");
        return;
      }

      await updateProjectMutation.mutateAsync({ name: value.name });
    },
  });

  // Update form values when project data loads
  useEffect(() => {
    if (project) {
      form.setFieldValue("name", project.name);
    }
  }, [project, form]);

  if (isLoading || !project) {
    return (
      <Card className="w-full pb-0 text-start">
        <div className="flex justify-between items-center px-6 pt-6">
          <div className="space-y-2">
            <div className="text-base font-medium">Project name</div>
            <div className="text-sm text-muted-foreground">
              The name of your project, shared by its Live and Sandbox Projects
            </div>
          </div>
        </div>
        <CardContent>
          <Skeleton className="h-9 w-full" />
        </CardContent>
        <CardFooter className="flex flex-col justify-between gap-4 rounded-b-xl md:flex-row border-t bg-sidebar !py-5">
          <div className="text-center text-muted-foreground text-xs md:text-start md:text-sm">
            Please use 100 characters at maximum.
          </div>
        </CardFooter>
      </Card>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <Card className="w-full pb-0 text-start">
        <div className="flex justify-between items-center px-6 pt-6">
          <div className="space-y-2">
            <div className="text-base font-medium">Project name</div>
            <div className="text-sm text-muted-foreground">
              The name of your project, shared by its Live and Sandbox Projects
            </div>
          </div>
        </div>
        <CardContent>
          <form.Field
            name="name"
            validators={{
              onChange: ({ value }) => {
                const result = projectNameSchema.shape.name.safeParse(value);
                return result.success
                  ? undefined
                  : result.error.issues[0]?.message;
              },
            }}
          >
            {(field) => (
              <div className="space-y-1">
                <Input
                  type="text"
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                  disabled={updateProjectMutation.isPending}
                  placeholder="Enter project name"
                />
                {field.state.meta.errors.length > 0 && (
                  <p className="text-xs text-destructive">
                    {field.state.meta.errors.join(", ")}
                  </p>
                )}
              </div>
            )}
          </form.Field>
        </CardContent>
        <Separator />
        <CardFooter className="flex flex-col justify-between gap-4 rounded-b-xl md:flex-row border-t bg-sidebar !py-5">
          <div className="text-center text-muted-foreground text-xs md:text-start md:text-sm">
            Please use 100 characters at maximum.
          </div>
          <Button type="submit" disabled={updateProjectMutation.isPending}>
            {updateProjectMutation.isPending ? "Saving..." : "Save"}
          </Button>
        </CardFooter>
      </Card>
    </form>
  );
}

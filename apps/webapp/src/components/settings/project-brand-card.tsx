import { useState, type ReactNode } from "react";
import { toast } from "@refref/ui/components/toast";
import {
  defaultBrandColor,
  hexColorSchema,
  brandImageUrlSchema,
} from "@refref/types";
import { Button } from "@refref/ui/components/ui/button";
import { Card, CardContent, CardFooter } from "@refref/ui/components/ui/card";
import { Input } from "@refref/ui/components/ui/input";
import { Label } from "@refref/ui/components/ui/label";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import { cn } from "@refref/ui/lib/utils";
import { useConsoleMutation, useConsoleQuery } from "../../lib/console";

interface Brand {
  brandColor: string;
  logo: string;
  logoDark: string;
  icon: string;
}

/** The rule of the server: an HTTPS image address. */
const isImage = (value: string) => brandImageUrlSchema.safeParse(value).success;

/** One image of the brand: its address and a preview on its background. */
function ImageField({
  id,
  label,
  hint,
  value,
  onChange,
  dark = false,
  square = false,
  placeholder = "https://example.com/logo.svg",
}: {
  id: keyof Brand;
  label: string;
  hint: string;
  value: string;
  onChange: (value: string) => void;
  dark?: boolean;
  square?: boolean;
  placeholder?: string;
}) {
  const invalid = value !== "" && !isImage(value);
  return (
    <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_9rem] sm:items-end">
      <div className="grid gap-1.5">
        <Label htmlFor={id}>{label}</Label>
        <Input
          id={id}
          type="url"
          inputMode="url"
          placeholder={placeholder}
          value={value}
          aria-invalid={invalid}
          aria-describedby={`${id}-hint`}
          onChange={(event) => onChange(event.target.value.trim())}
        />
        <p id={`${id}-hint`} className="text-muted-foreground text-xs">
          {invalid ? "Enter an image address that starts with https://." : hint}
        </p>
      </div>
      <div
        aria-hidden="true"
        className={cn(
          "grid h-16 place-items-center rounded-lg border p-2",
          dark ? "bg-zinc-900" : "bg-white",
        )}
      >
        {isImage(value) ? (
          <img
            src={value}
            alt=""
            className={cn(
              "max-h-full max-w-full object-contain",
              square && "size-10 rounded-md object-cover",
            )}
          />
        ) : (
          <span
            className={cn("text-xs", dark ? "text-zinc-500" : "text-zinc-400")}
          >
            No image
          </span>
        )}
      </div>
    </div>
  );
}

function Shell({
  children,
  footer,
}: {
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <Card id="brand" className="w-full scroll-mt-4 pb-0 text-start">
      <div className="space-y-2 px-6 pt-6">
        <div className="text-base font-medium">Brand</div>
        <div className="text-muted-foreground text-sm">
          The name, logo, and color that the Widget of every Program show. A
          Program can change the color of its own Widget.
        </div>
      </div>
      <CardContent className="space-y-5">{children}</CardContent>
      <CardFooter className="bg-sidebar flex flex-col justify-between gap-4 rounded-b-xl border-t !py-5 md:flex-row">
        <div className="text-muted-foreground text-center text-xs md:text-start md:text-sm">
          The Sandbox uses the same brand. The name is above.
        </div>
        {footer}
      </CardFooter>
    </Card>
  );
}

/**
 * The brand of the Project: brand color, a logo for light
 * and for dark backgrounds, and a square icon. Images are HTTPS addresses.
 */
export function ProjectBrandCard({ projectId }: { projectId: string }) {
  const { data: project } = useConsoleQuery("project.get", {}, projectId);
  const stored: Brand | undefined = project && {
    brandColor: project.brandColor ?? "",
    logo: project.logo ?? "",
    logoDark: project.logoDark ?? "",
    icon: project.icon ?? "",
  };
  const [draft, setDraft] = useState<Brand>();
  const [loaded, setLoaded] = useState<Brand>();
  // Load the stored brand when it changes; this adjusts state during render.
  if (stored && JSON.stringify(stored) !== JSON.stringify(loaded)) {
    setLoaded(stored);
    setDraft(stored);
  }
  const update = useConsoleMutation("project.update", {
    projectId,
    invalidates: ["project.get", "project.getAll"],
    onSuccess: () => toast.success("Brand saved"),
    onError: (error) => toast.error(error.message),
  });

  if (!draft || !loaded)
    return (
      <Shell>
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </Shell>
    );

  const set = (field: keyof Brand) => (value: string) =>
    setDraft({ ...draft, [field]: value });
  const colorValid =
    draft.brandColor === "" ||
    hexColorSchema.safeParse(draft.brandColor).success;
  const imagesValid = (["logo", "logoDark", "icon"] as const).every(
    (field) => draft[field] === "" || isImage(draft[field]),
  );
  const dirty = JSON.stringify(draft) !== JSON.stringify(loaded);
  const orNull = (value: string) => (value === "" ? null : value);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        update.mutate({
          brandColor: orNull(draft.brandColor),
          logo: orNull(draft.logo),
          logoDark: orNull(draft.logoDark),
          icon: orNull(draft.icon),
        });
      }}
    >
      <Shell
        footer={
          <Button
            type="submit"
            disabled={!dirty || !colorValid || !imagesValid || update.isPending}
          >
            {update.isPending ? "Saving…" : "Save brand"}
          </Button>
        }
      >
        <div className="grid gap-1.5">
          <Label htmlFor="brandColor">Brand color</Label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Brand color picker"
              value={
                colorValid && draft.brandColor
                  ? draft.brandColor
                  : defaultBrandColor
              }
              onChange={(event) => set("brandColor")(event.target.value)}
              className="border-input h-9 w-10 shrink-0 cursor-pointer rounded-md border bg-transparent p-1"
            />
            <Input
              id="brandColor"
              className="max-w-36 font-mono"
              spellCheck={false}
              placeholder={defaultBrandColor}
              value={draft.brandColor}
              aria-invalid={!colorValid}
              onChange={(event) => set("brandColor")(event.target.value.trim())}
            />
          </div>
          <p className="text-muted-foreground text-xs">
            {colorValid
              ? "Buttons and the Widget launcher use it. Empty uses a neutral dark."
              : "Enter a color as #rrggbb."}
          </p>
        </div>
        <ImageField
          id="logo"
          label="Logo"
          hint="For light backgrounds. A wide logo, about 4:1, shows best."
          value={draft.logo}
          onChange={set("logo")}
        />
        <ImageField
          id="logoDark"
          label="Logo for dark backgrounds"
          hint="A light version of the logo. Without it, a dark Widget shows the logo above."
          value={draft.logoDark}
          onChange={set("logoDark")}
          placeholder="https://example.com/logo-light.svg"
          dark
        />
        <ImageField
          id="icon"
          label="Icon"
          hint="A square mark. The Widget shows it with the name when there is no logo."
          value={draft.icon}
          onChange={set("icon")}
          placeholder="https://example.com/icon.png"
          square
        />
      </Shell>
    </form>
  );
}

import { cn } from "@refref/ui/lib/utils";

/** The first letter of an app's name on a tile, in place of a logo. */
export function BrandLogo({
  name,
  className,
}: {
  name: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "bg-muted text-muted-foreground grid size-4 shrink-0 place-items-center rounded-[4px] text-[9px] font-semibold",
        className,
      )}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** "Like A… U…": the first apps of a template, each with its tile. */
export function ExampleApps({
  examples,
  limit = 2,
  className,
}: {
  examples: string[];
  limit?: number;
  className?: string;
}) {
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      <span className="text-muted-foreground shrink-0">Like</span>
      {examples.slice(0, limit).map((name) => (
        <span key={name} className="flex min-w-0 items-center gap-1.5">
          <BrandLogo name={name} className="size-5 rounded-[5px]" />
          <span className="truncate">{name}</span>
        </span>
      ))}
    </span>
  );
}

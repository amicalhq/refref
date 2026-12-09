import { useState } from "react";
import { cn } from "@refref/ui/lib/utils";

/**
 * A Project's logo on a light tile, so a dark or colored logo reads in both
 * themes. Without a logo, or when it does not load, the first letter.
 */
export function ProjectLogo({
  name,
  logo,
  className,
}: {
  name: string;
  logo: string | null;
  className?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const shown = logo && failed !== logo ? logo : null;
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl border",
        shown ? "bg-white p-1.5" : "bg-foreground text-background",
        className,
      )}
    >
      {shown ? (
        <img
          src={shown}
          alt=""
          referrerPolicy="no-referrer"
          className="size-full object-contain"
          onError={() => setFailed(shown)}
        />
      ) : (
        <span className="font-heading text-[1.1em] font-bold">
          {name.trim().slice(0, 1).toUpperCase() || "?"}
        </span>
      )}
    </span>
  );
}

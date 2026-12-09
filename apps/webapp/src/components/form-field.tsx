import type { ReactNode } from "react";
import { Label } from "@refref/ui/components/ui/label";

/** A labelled form field with a hint or an error below it. */
export function Field({
  id,
  label,
  hint,
  error,
  optional = false,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  optional?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>
        {label}
        {optional && (
          <span className="text-muted-foreground font-normal">(optional)</span>
        )}
      </Label>
      {children}
      {error ? (
        <p id={`${id}-help`} role="alert" className="text-danger text-[12px]">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-help`} className="text-muted-foreground text-[12px]">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

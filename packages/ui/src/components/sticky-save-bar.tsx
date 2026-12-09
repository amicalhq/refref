"use client";

import { useEffect, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { Button } from "@refref/ui/components/ui/button";
import { cn } from "@refref/ui/lib/utils";

interface StickySaveBarProps {
  isDirty: boolean;
  onSave: () => void | Promise<void>;
  onDiscard: () => void;
  isSaving?: boolean;
  saveText?: string;
  discardText?: string;
  message?: string;
  className?: string;
}

/** The length of the exit animation (`duration-200` below), in ms. */
const exitMs = 200;

// Save bar for use within a specific container (not fixed to the viewport)
export function StickySaveBarRelative({
  isDirty,
  onSave,
  onDiscard,
  isSaving = false,
  saveText = "Save changes",
  discardText = "Discard",
  message = "You have unsaved changes",
  className,
}: StickySaveBarProps) {
  // The bar stays mounted while it slides out. CSS animations (tw-animate-css)
  // replace a motion library, which would add about 40 kB gzip to each page
  // with a settings form.
  const [shown, setShown] = useState(isDirty);
  if (isDirty && !shown) setShown(true);
  useEffect(() => {
    if (isDirty) return;
    const timer = setTimeout(() => setShown(false), exitMs);
    return () => clearTimeout(timer);
  }, [isDirty]);
  return (
    shown && (
      <div
        data-slot="sticky-save-bar"
        className={cn(
          "sticky bottom-0 left-0 right-0 z-40",
          isDirty
            ? "animate-in fade-in slide-in-from-bottom-full duration-300"
            : "animate-out fade-out slide-out-to-bottom-full fill-mode-forwards duration-200",
          "border-t bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60",
          "mt-auto", // Push to bottom of flex container
          className,
        )}
      >
        <div className="px-4 lg:px-6 py-3">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <AlertCircle className="h-4 w-4 text-warning" />
              <span>{message}</span>
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={onDiscard}
                disabled={isSaving}
              >
                {discardText}
              </Button>

              <Button
                size="sm"
                onClick={() => void onSave()}
                disabled={isSaving}
              >
                {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {isSaving ? "Saving..." : saveText}
              </Button>
            </div>
          </div>
        </div>
      </div>
    )
  );
}

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "@refref/ui/components/toast";

/** A code sample with a copy button; a refused copy says so. */
export function CodeBlock({ code, label }: { code: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="bg-muted/50 relative rounded-lg border">
      <button
        type="button"
        aria-label={`Copy the ${label}`}
        onClick={() => {
          navigator.clipboard.writeText(code).then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            },
            () =>
              toast.error(`Could not copy the ${label}. Select it instead.`),
          );
        }}
        className="bg-background text-muted-foreground hover:text-foreground absolute top-2 right-2 grid size-7 place-items-center rounded-md border"
      >
        {copied ? (
          <Check className="size-3.5" />
        ) : (
          <Copy className="size-3.5" />
        )}
      </button>
      <pre className="overflow-x-auto p-3 pr-12 font-mono text-[12px] leading-relaxed">
        {code}
      </pre>
    </div>
  );
}

import { ExternalLink } from "lucide-react";
import { isHttpsUrl } from "@refref/types";
import { linkTarget, type WidgetInApp } from "@refref/ui/lib/widget-app";

export interface HowItWorksContent {
  /** The steps from the Program's rules (`offerSteps`). */
  steps: string[];
  /** The merchant's own words (`widgetConfig.helpText`). */
  text?: string;
  /** The merchant's program terms (`widgetConfig.termsUrl`). */
  termsUrl?: string;
}

/** Only an `https` link opens; the config schema allows no other. */
const safeTerms = (url?: string) => (url && isHttpsUrl(url) ? url : null);

/** The view has something to show: the panel shows its help button. */
export function hasHowItWorks({ steps, text, termsUrl }: HowItWorksContent) {
  return (
    steps.length > 1 || Boolean(text?.trim()) || Boolean(safeTerms(termsUrl))
  );
}

/**
 * The "How it works" view of the panel, behind its help button: the steps
 * from the Program's rules, then what the merchant adds, and a link to the
 * program terms, which navigates the app page itself.
 */
export function HowItWorks({
  steps,
  text,
  termsUrl,
  app,
}: HowItWorksContent & { app?: WidgetInApp }) {
  const terms = safeTerms(termsUrl);
  const note = text?.trim();
  return (
    <div className="flex flex-col gap-(--widget-space)">
      {steps.length > 1 && (
        <ol className="space-y-3">
          {steps.map((step, index) => (
            <li key={step} className="flex gap-3 text-sm leading-snug">
              <span
                aria-hidden="true"
                className="bg-primary/12 text-primary grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold"
              >
                {index + 1}
              </span>
              <span className="pt-0.5">{step}</span>
            </li>
          ))}
        </ol>
      )}
      {note && (
        <p className="text-muted-foreground border-border border-t pt-(--widget-space) text-sm leading-relaxed whitespace-pre-line">
          {note}
        </p>
      )}
      {terms && (
        <a
          href={terms}
          target={linkTarget(app)}
          rel="noreferrer"
          className="text-primary focus-visible:ring-ring inline-flex w-fit items-center gap-1 rounded text-sm font-medium outline-none hover:underline focus-visible:ring-2"
        >
          Program terms
          <ExternalLink className="size-3.5" aria-hidden="true" />
        </a>
      )}
    </div>
  );
}

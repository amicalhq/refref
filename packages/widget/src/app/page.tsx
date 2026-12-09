import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { defaultWidgetConfig } from "@refref/types";
import { Spinner } from "@refref/ui/components/ui/spinner";
import { reopenHint } from "@refref/ui/lib/widget-app";
import { widgetThemeStyle } from "@refref/ui/lib/widget-theme";
import { useWidgetScheme } from "@/lib/scheme";
import { widgetShown, widgetStore } from "@/lib/store";
import { Widget } from "@/widget/components/widget";
import type { StartResult } from "./session";

const buttonClass =
  "bg-primary text-primary-foreground focus-visible:ring-ring focus-visible:ring-offset-background rounded-[min(var(--radius),10px)] px-4 py-2 text-sm font-medium outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-offset-2";

/**
 * The app page of a WebView: the Widget inline at full height, or a page
 * state. `start` gets a token and runs the Widget's init;
 * "Try again" runs it again.
 */
export function AppPage({ start }: { start: () => Promise<StartResult> }) {
  const [state, setState] = useState<StartResult | "loading">("loading");
  useEffect(() => {
    if (state !== "loading") return;
    let current = true;
    void start().then((result) => {
      if (current) setState(result);
    });
    return () => {
      current = false;
    };
  }, [start, state]);
  const shown = useStore(widgetStore, widgetShown);

  if (state === "ready" && shown) return <Widget />;
  if (state === "loading")
    return (
      <PageState>
        <Spinner className="text-muted-foreground size-6 motion-reduce:animate-none" />
      </PageState>
    );
  if (state === "error")
    return (
      <PageState>
        <p className="text-sm font-semibold">
          Your referral page could not load.
        </p>
        <button
          type="button"
          className={buttonClass}
          onClick={() => setState("loading")}
        >
          Try again
        </button>
      </PageState>
    );
  if (state === "ended")
    return (
      <PageState>
        <p className="text-sm font-semibold">Your session ended.</p>
        <p className="text-muted-foreground text-sm">{reopenHint}.</p>
      </PageState>
    );
  return (
    <PageState>
      <p className="text-muted-foreground text-sm">
        Referrals are not available for your account right now.
      </p>
    </PageState>
  );
}

/**
 * A state of the page, centered. Before init the page has no theme: the
 * default one, in the system's scheme (the page background is transparent).
 */
function PageState({ children }: { children: ReactNode }) {
  const scheme = useWidgetScheme("auto");
  const style = useMemo(
    () => widgetThemeStyle(defaultWidgetConfig.theme, scheme, null),
    [scheme],
  );
  return (
    <div style={style}>
      <main className="text-foreground flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
        {children}
      </main>
    </div>
  );
}

import { useSyncExternalStore } from "react";
import type { WidgetTheme } from "@refref/types";
import { hostScheme, type WidgetScheme } from "@refref/ui/lib/widget-theme";

// The host page's scheme, read again only when the page may have changed,
// because reading it computes the page's styles.
let current: WidgetScheme | undefined;
const read = () => (current ??= hostScheme(document));

/** Calls `onChange` when the host page switched light and dark. */
function watchHost(onChange: () => void) {
  const update = () => {
    const next = hostScheme(document);
    if (next === current) return;
    current = next;
    onChange();
  };
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  query.addEventListener("change", update);
  const observer = new MutationObserver(update);
  for (const element of [document.documentElement, document.body])
    observer.observe(element, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme", "data-mode"],
    });
  update();
  return () => {
    query.removeEventListener("change", update);
    observer.disconnect();
  };
}

const watchNothing = () => () => undefined;

/** The scheme of the Widget: the theme mode, or the host page's for `auto`. */
export function useWidgetScheme(mode: WidgetTheme["mode"]): WidgetScheme {
  const auto = mode === "auto";
  const host = useSyncExternalStore(auto ? watchHost : watchNothing, read);
  return auto ? host : mode;
}

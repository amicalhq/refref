import { useEffect } from "react";
import { useStore } from "zustand";
import { Widget } from "./widget";
import { widgetStore } from "../../lib/store";

/** The attribute that makes any page element open the Widget. */
const triggerSelector = "[data-refref-open]";

export function WidgetContainer() {
  const initialized = useStore(widgetStore, (state) => state.initialized);
  const mount = useStore(widgetStore, (state) => state.mount);

  useEffect(() => {
    // An inline Widget is always shown; triggers open the floating one.
    if (!initialized || mount) return;
    // One document listener also covers trigger elements added later. It
    // captures, so a page handler that stops propagation does not block it.
    const openOnTrigger = (event: MouseEvent) => {
      const trigger =
        event.target instanceof Element
          ? event.target.closest(triggerSelector)
          : null;
      if (!trigger) return;
      event.preventDefault();
      widgetStore.getState().toggleFrom(trigger);
    };
    document.addEventListener("click", openOnTrigger, true);
    return () => document.removeEventListener("click", openOnTrigger, true);
  }, [initialized, mount]);

  if (!initialized) return null;
  return <Widget />;
}

import { createRoot } from "react-dom/client";
import { WidgetContainer } from "./components/widget-container";
import { attachWidgetShadow } from "./shadow";
import { initRefRef } from "@/lib/refref";
import { widgetStore } from "@/lib/store";

// Track if widget is already mounted to prevent duplicates
let widgetMounted = false;
let shadowHost: HTMLDivElement | null = null;

function initializeWidget() {
  if (document.readyState !== "loading") {
    setupWidget();
  } else {
    document.addEventListener("DOMContentLoaded", setupWidget);
  }
}

/**
 * Sets up the widget initialization listener.
 * Does not create shadow DOM - waits for store initialization.
 */
function setupWidget() {
  try {
    // Initialize RefRef API proxy and process any queued commands
    initRefRef();

    // Check if already initialized (for dev mode where store is pre-initialized)
    if (widgetStore.getState().initialized && !widgetMounted) {
      mountWidget();
      return;
    }

    // Subscribe to initialization state changes
    const unsubscribe = widgetStore.subscribe((state) => {
      if (state.initialized && !widgetMounted) {
        mountWidget();
        unsubscribe();
      }
    });
  } catch (error) {
    console.warn("Widget setup failed:", error);
  }
}

/**
 * Creates the shadow DOM and mounts the widget.
 * Only called after store is initialized with proper config.
 */
function mountWidget() {
  try {
    // Prevent duplicate mounting
    if (widgetMounted) {
      console.warn("Widget already mounted, skipping duplicate mount");
      return;
    }
    widgetMounted = true;

    // Create shadow host element
    shadowHost = document.createElement("div");
    createRoot(attachWidgetShadow(shadowHost)).render(<WidgetContainer />);

    // An inline Widget goes into its element; a floating one into the body.
    const { mount } = widgetStore.getState();
    const target =
      typeof mount === "string" ? document.querySelector(mount) : mount;
    if (typeof mount === "string" && !target)
      console.warn(`RefRef: no element matches mount "${mount}".`);
    (target ?? document.body).appendChild(shadowHost);
  } catch (error) {
    console.warn("Widget mounting failed:", error);
  }
}

initializeWidget();

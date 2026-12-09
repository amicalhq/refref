"use client";

import {
  useCallback,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

interface WidgetPreviewProps {
  children: ReactNode;
  /** The theme of the Widget root (`widgetThemeStyle`). */
  style: CSSProperties;
}

/**
 * Attaches a shadow root to the host once, copies the page stylesheets into
 * it, and returns its preview container. A second call returns the same
 * container.
 */
function previewContainer(host: HTMLElement): HTMLElement {
  const existing = host.shadowRoot?.getElementById("shadow-preview-root");
  if (existing) return existing;
  const shadow = host.attachShadow({ mode: "open" });
  // Tailwind and the other global styles must also apply in the shadow root.
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      // Reading cssRules throws for cross-origin stylesheets.
      const style = document.createElement("style");
      style.textContent = Array.from(sheet.cssRules)
        .map((rule) => rule.cssText)
        .join("\n");
      shadow.appendChild(style);
    } catch {
      if (sheet.href) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = sheet.href;
        shadow.appendChild(link);
      }
    }
  }
  const container = document.createElement("div");
  container.id = "shadow-preview-root";
  shadow.appendChild(container);
  return container;
}

/**
 * Renders the Widget preview inside a Shadow DOM, as the production Widget
 * is rendered, so that the preview has the same CSS isolation. The children
 * render through a portal into a root with the theme style, so a change
 * updates the preview in place.
 */
export function WidgetPreview({ children, style }: WidgetPreviewProps) {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const attach = useCallback((host: HTMLDivElement | null) => {
    if (host) setContainer(previewContainer(host));
  }, []);

  return (
    <div ref={attach} className="h-full w-full">
      {container &&
        createPortal(
          <div style={style} className="text-foreground">
            {children}
          </div>,
          container,
        )}
    </div>
  );
}

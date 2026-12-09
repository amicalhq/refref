import styles from "@refref/ui/globals.css?inline";
import { withPropertyDefaults } from "./property-defaults";

/**
 * Attaches the shadow root of the Widget to `host`, with its styles, and
 * returns the element that React renders into.
 */
export function attachWidgetShadow(host: HTMLElement) {
  const shadow = host.attachShadow({ mode: "open" });

  // Create main stylesheet with :root replaced by :host. The reset of
  // inherited properties at the shadow boundary keeps the font: the
  // Widget uses the host page's font unless its theme sets the system
  // font. `all` does not reset custom properties, so the Console font
  // variables are reset here: a host page can set them too. The shadow root ignores the `@property` defaults of
  // Tailwind, so each element gets them.
  // @link https://github.com/tailwindlabs/tailwindcss/discussions/1935
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(
    `:host { all: initial; display: block; font-family: inherit; --font-geist-sans: initial; --font-stack-sans-notch: initial; }\n` +
      withPropertyDefaults(styles.replaceAll(":root", ":host")),
  );
  // The theme is a style of the Widget root (`widgetThemeStyle`), so
  // `setConfig` changes it live.
  shadow.adoptedStyleSheets = [sheet];

  const root = document.createElement("div");
  root.id = "widget-root";
  shadow.appendChild(root);
  return root;
}

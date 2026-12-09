import {
  widgetColorSchema,
  widgetThemeTokens,
  type WidgetTheme,
} from "@refref/types";

type Token = (typeof widgetThemeTokens)[number];
type Overrides = WidgetTheme["overrides"];

export interface ThemeImport {
  overrides: Overrides;
  /** `--radius` in px, within the Widget's 0–28. */
  radius?: number;
  /** Known tokens with a value that is not a supported color. */
  invalid: string[];
  /** Variables the Widget has no token for. */
  ignored: string[];
}

const isToken = (name: string): name is Token =>
  (widgetThemeTokens as readonly string[]).includes(name);

/**
 * A color value as the Widget stores it. Older shadcn themes write bare HSL
 * channels (`222.2 47.4% 11.2%`) for `hsl(var(--x))`; they become `hsl()`.
 */
function colorOf(value: string) {
  const bare = /^-?[\d.]+(deg)?\s+[\d.]+%\s+[\d.]+%(\s*\/\s*[\d.]+%?)?$/;
  const color = bare.test(value) ? `hsl(${value})` : value;
  const parsed = widgetColorSchema.safeParse(color);
  return parsed.success ? parsed.data : undefined;
}

/**
 * The Widget theme of pasted CSS variables: `:root` (or `:host`, `.light`)
 * gives the light tokens, `.dark` the dark ones.
 */
export function importThemeCss(css: string): ThemeImport {
  const overrides: Overrides = { light: {}, dark: {} };
  const invalid = new Set<string>();
  const ignored = new Set<string>();
  let radius: number | undefined;
  // The innermost blocks: `@layer base { :root { … } }` gives `:root`.
  for (const [, selector = "", body = ""] of css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const scheme = /\.dark\b|\[data-theme=["']?dark/.test(selector)
      ? "dark"
      : /:root|:host|\.light\b/.test(selector)
        ? "light"
        : undefined;
    if (!scheme) continue;
    for (const [, name = "", raw = ""] of body.matchAll(
      /--([\w-]+)\s*:\s*([^;]+)/g,
    )) {
      const value = raw.trim();
      if (name === "radius") {
        const size = /^([\d.]+)(rem|px)$/.exec(value);
        if (size?.[1])
          radius = Math.min(
            28,
            Math.max(
              0,
              Math.round(Number(size[1]) * (size[2] === "rem" ? 16 : 1)),
            ),
          );
        continue;
      }
      if (!isToken(name)) {
        ignored.add(`--${name}`);
        continue;
      }
      const color = colorOf(value);
      if (color) overrides[scheme][name] = color;
      else invalid.add(`--${name}`);
    }
  }
  return {
    overrides,
    ...(radius !== undefined && { radius }),
    invalid: [...invalid],
    ignored: [...ignored],
  };
}

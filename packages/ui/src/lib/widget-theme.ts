import type { CSSProperties } from "react";
import {
  contrastRatio,
  defaultBrandColor,
  hexChannels,
  readableOn,
  relativeLuminance,
  type WidgetTheme,
  type widgetThemePresets,
  type widgetThemeTokens,
} from "@refref/types";

export type WidgetScheme = "light" | "dark";
export type WidgetThemeToken = (typeof widgetThemeTokens)[number];
export type WidgetTokens = Record<WidgetThemeToken, string>;
type PresetId = (typeof widgetThemePresets)[number];

/** The tokens that a base palette gives; the brand color gives the rest. */
type Surface = Pick<
  WidgetTokens,
  | "background"
  | "foreground"
  | "muted"
  | "muted-foreground"
  | "border"
  | "input"
  | "destructive"
  | "success"
>;

const bases: Record<
  "neutral" | "warm" | "cool",
  Record<WidgetScheme, Surface>
> = {
  neutral: {
    light: {
      background: "#ffffff",
      foreground: "#18181b",
      muted: "#f4f4f5",
      "muted-foreground": "#63636b",
      border: "#e4e4e7",
      input: "#e4e4e7",
      destructive: "#dc2626",
      success: "#15803d",
    },
    dark: {
      background: "#18181b",
      foreground: "#fafafa",
      muted: "#27272a",
      "muted-foreground": "#a1a1aa",
      border: "#3f3f46",
      input: "#3f3f46",
      destructive: "#f87171",
      success: "#4ade80",
    },
  },
  warm: {
    light: {
      background: "#fffdf9",
      foreground: "#1c1917",
      muted: "#f5f2ee",
      "muted-foreground": "#6b635d",
      border: "#e7e2db",
      input: "#e7e2db",
      destructive: "#dc2626",
      success: "#15803d",
    },
    dark: {
      background: "#1c1917",
      foreground: "#fafaf9",
      muted: "#292524",
      "muted-foreground": "#a8a29e",
      border: "#44403c",
      input: "#44403c",
      destructive: "#f87171",
      success: "#4ade80",
    },
  },
  cool: {
    light: {
      background: "#ffffff",
      foreground: "#0f172a",
      muted: "#f1f5f9",
      "muted-foreground": "#5b6b80",
      border: "#e2e8f0",
      input: "#e2e8f0",
      destructive: "#dc2626",
      success: "#15803d",
    },
    dark: {
      background: "#0f172a",
      foreground: "#f8fafc",
      muted: "#1e293b",
      "muted-foreground": "#94a3b8",
      border: "#334155",
      input: "#334155",
      destructive: "#f87171",
      success: "#4ade80",
    },
  },
};

export interface WidgetPreset {
  id: PresetId;
  label: string;
  /** Null: the Project's brand color. */
  brandColor: string | null;
  radius: number;
  base: keyof typeof bases;
}

/** The presets of the Console editor, in their order. */
const defaultPreset: WidgetPreset = {
  id: "default",
  label: "Your brand",
  brandColor: null,
  radius: 14,
  base: "neutral",
};

export const widgetPresets: readonly WidgetPreset[] = [
  defaultPreset,
  {
    id: "graphite",
    label: "Graphite",
    brandColor: "#1f2328",
    radius: 10,
    base: "neutral",
  },
  {
    id: "indigo",
    label: "Indigo",
    brandColor: "#4f46e5",
    radius: 16,
    base: "cool",
  },
  {
    id: "ocean",
    label: "Ocean",
    brandColor: "#0e7490",
    radius: 10,
    base: "cool",
  },
  {
    id: "forest",
    label: "Forest",
    brandColor: "#2f5d50",
    radius: 6,
    base: "warm",
  },
  {
    id: "coral",
    label: "Coral",
    brandColor: "#e5484d",
    radius: 20,
    base: "warm",
  },
  {
    id: "amber",
    label: "Amber",
    brandColor: "#d97706",
    radius: 12,
    base: "warm",
  },
  {
    id: "lilac",
    label: "Lilac",
    brandColor: "#8e6fc4",
    radius: 18,
    base: "neutral",
  },
];

export function presetOf(id: PresetId): WidgetPreset {
  return widgetPresets.find((preset) => preset.id === id) ?? defaultPreset;
}

const hexOf = (rgb: number[]) =>
  `#${rgb.map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;

/** `amount` (0–1) of `color` over `base`, both `#rrggbb`. */
function mix(color: string, base: string, amount: number) {
  const a = hexChannels(color);
  const b = hexChannels(base);
  if (!a || !b) return color;
  return hexOf(
    a.map(
      (channel, index) => channel * amount + (b[index] ?? 0) * (1 - amount),
    ),
  );
}

/**
 * The brand color on a background: lightened or darkened in steps until it
 * stands out (3:1), so a near-black brand still shows on a dark panel.
 */
function visibleOn(brand: string, background: string) {
  const toward =
    (relativeLuminance(background) ?? 1) < 0.5 ? "#ffffff" : "#000000";
  let color = brand;
  for (
    let step = 1;
    step <= 8 && (contrastRatio(color, background) ?? 3) < 3;
    step++
  )
    color = mix(toward, brand, step / 10);
  return color;
}

/**
 * The token values of a theme for a scheme: the preset's base palette, then
 * the brand color, then the merchant's overrides. The Widget and the
 * Console preview both use it.
 */
export function resolveWidgetTheme(
  theme: WidgetTheme,
  scheme: WidgetScheme,
  /** The Project's brand color, which `theme.brandColor` overrides. */
  projectColor?: string | null,
): WidgetTokens {
  const surface = bases[presetOf(theme.preset).base][scheme];
  const brand = theme.brandColor ?? projectColor ?? defaultBrandColor;
  const primary = visibleOn(brand, surface.background);
  const onPrimary = readableOn(primary);
  return {
    ...surface,
    primary,
    "primary-foreground": onPrimary,
    accent: mix(primary, surface.background, scheme === "dark" ? 0.16 : 0.08),
    "accent-foreground": surface.foreground,
    ring: primary,
    launcher: primary,
    "launcher-foreground": onPrimary,
    ...theme.overrides[scheme],
  };
}

const densitySpace = { compact: "12px", default: "16px", comfortable: "20px" };

/** The font stack of the theme font `system`. */
export const systemFont =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/**
 * The style of the Widget root: the tokens as CSS variables, with the names
 * that the components and `@refref/ui` read, plus radius, font, and density.
 */
export function widgetThemeStyle(
  theme: WidgetTheme,
  scheme: WidgetScheme,
  projectColor?: string | null,
): CSSProperties {
  const tokens = resolveWidgetTheme(theme, scheme, projectColor);
  const system = theme.font === "system";
  const variables: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(tokens).map(([token, value]) => [`--${token}`, value]),
    ),
    "--card": tokens.background,
    "--card-foreground": tokens.foreground,
    "--popover": tokens.background,
    "--popover-foreground": tokens.foreground,
    "--secondary": tokens.muted,
    "--secondary-foreground": tokens.foreground,
    "--radius": `${theme.radius}px`,
    "--widget-space": densitySpace[theme.density],
    // `inherit` uses the font of the host page, through the shadow host.
    ...(system && { "--font-sans": systemFont }),
  };
  return {
    ...variables,
    colorScheme: scheme,
    fontFamily: system ? systemFont : "inherit",
  };
}

/**
 * The scheme of `auto`: dark on a dark host page. A transparent page
 * background falls back to the color scheme of the system.
 */
export function hostScheme(doc: Document = document): WidgetScheme {
  const view = doc.defaultView;
  for (const element of [doc.body, doc.documentElement]) {
    const color = view?.getComputedStyle(element).backgroundColor ?? "";
    const rgb = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(color);
    if (rgb && rgb[4] !== "0") {
      const [r, g, b] = [rgb[1], rgb[2], rgb[3]].map(Number) as [
        number,
        number,
        number,
      ];
      return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.5 ? "dark" : "light";
    }
  }
  return view?.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

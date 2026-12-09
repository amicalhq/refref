import { z } from "zod";
import {
  widgetDensities,
  widgetFonts,
  widgetLauncherIcons,
  widgetLauncherMobile,
  widgetLauncherPositions,
  widgetLauncherSizes,
  widgetLauncherStyles,
  widgetShareIconStyles,
  widgetSharePlatforms,
  widgetThemeModes,
  widgetThemePresets,
  widgetThemeTokens,
} from "./referral-values";

/** A `#rrggbb` color. */
export const hexColorSchema = z.string().regex(/^#[\da-f]{6}$/i);

/**
 * One CSS color: hex, or an `rgb()`, `hsl()`, `oklch()`, or `oklab()`
 * function. The function body has no parentheses, quotes, or semicolons, so
 * a value cannot add `url()`, `var()`, or another declaration.
 */
export const widgetColorSchema = z
  .string()
  .trim()
  .max(64)
  .regex(/^(#[\da-f]{3,8}|(rgba?|hsla?|okl(ch|ab))\([\w.,%\s/+-]+\))$/i);

const tokenOverridesSchema = z.partialRecord(
  z.enum(widgetThemeTokens),
  widgetColorSchema,
);

export const widgetThemeSchema = z.object({
  preset: z.enum(widgetThemePresets),
  /** Overrides the Project's brand color; absent uses it. */
  brandColor: hexColorSchema.optional(),
  mode: z.enum(widgetThemeModes),
  radius: z.int().min(0).max(28),
  font: z.enum(widgetFonts),
  density: z.enum(widgetDensities),
  /** Token values that replace the resolved ones, for each scheme. */
  overrides: z.object({
    light: tokenOverridesSchema,
    dark: tokenOverridesSchema,
  }),
});
export type WidgetTheme = z.infer<typeof widgetThemeSchema>;

const launcherOffset = z.int().min(0).max(200);

export const widgetLauncherSchema = z.object({
  style: z.enum(widgetLauncherStyles),
  position: z.enum(widgetLauncherPositions),
  offsetX: launcherOffset,
  offsetY: launcherOffset,
  size: z.enum(widgetLauncherSizes),
  mobile: z.enum(widgetLauncherMobile),
  icon: z.enum(widgetLauncherIcons),
  text: z.string().max(40),
});
export type WidgetLauncher = z.infer<typeof widgetLauncherSchema>;

export const widgetShareSchema = z.object({
  /** The share buttons, in their order. */
  platforms: z
    .array(z.enum(widgetSharePlatforms))
    .max(widgetSharePlatforms.length)
    .refine((list) => new Set(list).size === list.length),
  iconStyle: z.enum(widgetShareIconStyles),
});

/**
 * The brand of the Project that the Widget shows: Widget
 * init sends it with the config. A Program does not store it.
 */
export interface WidgetBrand {
  name: string;
  logoUrl: string | null;
  logoDarkUrl: string | null;
  iconUrl: string | null;
  /** `#rrggbb`. */
  color: string | null;
}

/** The brand color of a Widget whose Project and theme have none. */
export const defaultBrandColor = "#18181b";

/** An `https` link: the only kind the Widget opens from the merchant's config. */
export const isHttpsUrl = (url: string) => /^https:\/\/\S+$/.test(url);

/** The Widget settings of a referral Program. */
export const widgetConfigSchema = z.object({
  theme: widgetThemeSchema,
  launcher: widgetLauncherSchema,
  share: widgetShareSchema,

  // Panel copy
  title: z.string(),
  subtitle: z.string(),
  /** `{productName}` becomes the Project's brand name. */
  shareMessage: z.string(),
  /**
   * The merchant's own words in the Widget's "How it works" view, below the
   * steps from the offer: plain text, line breaks kept. Absent or empty
   * shows nothing.
   */
  helpText: z.string().max(1000).optional(),
  /** A link to the program terms in "How it works"; `https` only. */
  termsUrl: z
    .string()
    .max(500)
    .refine((url) => url === "" || isHttpsUrl(url), {
      message: "Enter a link that starts with https://.",
    })
    .optional(),

  /** Shows the "Powered by RefRef" badge; off hides it. */
  showBadge: z.boolean(),
  /**
   * The Rewards tab shows each referee by a short form of its name ("Maya
   * R."), never its email; off shows "Friend". A config stored before the
   * setting reads as on.
   */
  showRefereeNames: z.boolean().default(true),

  // User data. A Program without a landing page has no link ("") and
  // shares the code.
  referralLink: z.string(),
  referralCode: z.string().optional(),
});

export type WidgetConfigType = z.infer<typeof widgetConfigSchema>;

/**
 * A change to a Widget config: every field is optional, and so is every
 * field of `theme`, `launcher`, and `share`. `mergeWidgetConfig` applies it.
 */
export const widgetConfigPatchSchema = widgetConfigSchema
  .extend({
    theme: widgetThemeSchema.partial(),
    launcher: widgetLauncherSchema.partial(),
    share: widgetShareSchema.partial(),
  })
  .partial();
export type WidgetConfigPatch = z.infer<typeof widgetConfigPatchSchema>;

/** A config with a patch: the nested settings merge one level deep. */
export function mergeWidgetConfig(
  base: WidgetConfigType,
  patch: WidgetConfigPatch,
): WidgetConfigType {
  return {
    ...base,
    ...patch,
    theme: { ...base.theme, ...patch.theme },
    launcher: { ...base.launcher, ...patch.launcher },
    share: { ...base.share, ...patch.share },
  };
}

/**
 * The panel title when the operator set none and the offer gives no
 * headline: an empty `title` means "not set".
 */
export const widgetDefaultTitle = "Invite your friends";
/**
 * The launcher text when the operator set none and the offer gives none:
 * an empty `launcher.text` means "not set".
 */
export const widgetDefaultLauncherText = "Refer & earn";

// Default widget configuration. The title and the launcher text are not
// set, so the Widget fills them from the offer of the Program.
export const defaultWidgetConfig: WidgetConfigType = {
  theme: {
    preset: "default",
    mode: "auto",
    radius: 14,
    font: "inherit",
    density: "default",
    overrides: { light: {}, dark: {} },
  },
  launcher: {
    style: "pill",
    position: "bottom-right",
    offsetX: 24,
    offsetY: 24,
    size: "md",
    mobile: "same",
    icon: "gift",
    text: "",
  },
  share: {
    platforms: ["email", "whatsapp", "x", "linkedin", "facebook"],
    iconStyle: "mono",
  },
  title: "",
  subtitle: "Share your referral link and earn rewards when your friends join!",
  shareMessage: "Join me on {productName} and get a reward!",
  showBadge: true,
  showRefereeNames: true,
  referralLink: "",
};

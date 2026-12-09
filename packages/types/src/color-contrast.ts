/*
 * The WCAG contrast of hex colors. The Widget theme and the emails use it, so
 * a brand color gets the same readable text everywhere.
 */

/** The red, green, and blue (0–255) of a `#rgb` or `#rrggbb` color, or null for another syntax. */
export function hexChannels(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match?.[1]) return null;
  const digits =
    match[1].length === 3
      ? match[1].replace(/./g, (digit) => digit + digit)
      : match[1];
  return [0, 2, 4].map((start) =>
    parseInt(digits.slice(start, start + 2), 16),
  ) as [number, number, number];
}

/** The relative luminance (WCAG) of a hex color, or null for another syntax. */
export function relativeLuminance(color: string): number | null {
  const rgb = hexChannels(color);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The WCAG contrast ratio of two hex colors, or null for another syntax. */
export function contrastRatio(a: string, b: string): number | null {
  const x = relativeLuminance(a);
  const y = relativeLuminance(b);
  if (x === null || y === null) return null;
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** White or near-black, whichever reads better on the color. */
export function readableOn(color: string) {
  const white = contrastRatio("#ffffff", color) ?? 21;
  const black = contrastRatio("#111111", color) ?? 0;
  return white >= black ? "#ffffff" : "#111111";
}

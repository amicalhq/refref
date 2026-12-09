/** The name that sign-up gives a user's personal Workspace. */
export const defaultWorkspaceName = (user: { name: string; email: string }) =>
  `${user.name.trim() || user.email}'s Workspace`;

/** The red, green, and blue of a `#rrggbb` color, each from 0 to 1. */
export const rgbOf = (hex: string): [number, number, number] =>
  [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255) as [
    number,
    number,
    number,
  ];

/** The relative luminance of a `#rrggbb` color, from 0 (black) to 1 (white). */
export function luminanceOf(hex: string): number {
  const [r, g, b] = rgbOf(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

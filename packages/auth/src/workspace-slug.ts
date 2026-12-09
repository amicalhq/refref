import { randomInt } from "node:crypto";

/** Lowercase letters, digits, and single inner hyphens; at most 63. */
const slugPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Whether a slug has the Workspace slug format: lowercase letters, digits,
 * and single inner hyphens. No URL uses the slug, so no word is reserved.
 */
export const isValidWorkspaceSlug = (slug: string) =>
  slugPattern.test(slug) && !slug.includes("--");

const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";

/** Four random lowercase letters or digits. */
const randomSuffix = () =>
  Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join(
    "",
  );

/**
 * A readable Workspace slug from a name, for example "Jane Doe" →
 * `jane-doe-k3f9`. The suffix keeps two Workspaces of the same name apart.
 */
export function readableWorkspaceSlug(
  name: string,
  suffix: string = randomSuffix(),
): string {
  const base =
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/, "") || "workspace";
  return `${base}-${suffix}`;
}

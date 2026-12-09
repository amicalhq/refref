import { maxCustomUnitKeyLength } from "@refref/types";

/**
 * The default key of a custom unit, from its name: lowercase,
 * each run of other characters as one `_`, from the first letter, and at most
 * 64 characters, so that it matches `customUnitKeyPattern`. "MB of storage"
 * gives `mb_of_storage`. A name without a letter gives an empty key, which
 * the operator then types.
 */
export function unitKeyFromName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+/, "")
    .slice(0, maxCustomUnitKeyLength)
    .replace(/_+$/, "");
}

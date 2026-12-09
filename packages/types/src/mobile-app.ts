import { z } from "zod";

/**
 * The Google Play package of a Project's app: two or more
 * dot-separated segments, each one starting with a letter.
 */
export const androidPackageNamePattern =
  /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
export const androidPackageNameMaxLength = 255;
export const androidPackageNameSchema = z
  .string()
  .trim()
  .max(androidPackageNameMaxLength)
  .regex(androidPackageNamePattern, "Enter a package such as com.acme.app");

/** The App Store ID of a Project's app: its digits. */
export const appStoreIdPattern = /^[0-9]{1,20}$/;
export const appStoreIdSchema = z
  .string()
  .trim()
  .regex(appStoreIdPattern, "Enter the digits of the App Store ID");

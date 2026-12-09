import { z } from "zod";
import { httpUrl } from "./http-url";
import { widgetConfigSchema } from "./widget-config";

/** The Program's own link settings; the brand is the Project's. */
export const brandConfigSchema = z.object({
  // Where a referral link sends people. A referral Program without one
  // shares its code instead: the referee enters it, and the signup carries it.
  landingPageUrl: httpUrl("Enter an HTTP or HTTPS landing URL").optional(),
});
export type BrandConfigType = z.infer<typeof brandConfigSchema>;

export const programConfigV1Schema = z.strictObject({
  schemaVersion: z.literal(1),
  brandConfig: brandConfigSchema.optional(),
  widgetConfig: widgetConfigSchema,
  // A referral Program enrolls each new customer at sign-up. Absent means
  // true; a loyalty Program ignores it.
  enrollAtSignup: z.boolean().optional(),
});
export type ProgramConfigV1Type = z.infer<typeof programConfigV1Schema>;

/**
 * The HTTP(S) landing page of a Program's config, or undefined. A referral
 * Program without one shares its code instead of a link.
 */
export function landingPageOf(
  config: { brandConfig?: { landingPageUrl?: string } } | null | undefined,
) {
  const landing = httpUrl().safeParse(config?.brandConfig?.landingPageUrl);
  return landing.success ? landing.data : undefined;
}

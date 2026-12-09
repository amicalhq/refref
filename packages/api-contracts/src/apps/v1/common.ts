import {
  benefitKinds,
  linkDestinationMaxLength,
  referralIdentifierSchema,
  referralInstantSchema,
  signedMinorUnitsSchema,
} from "@refref/types";
import { z } from "zod";
import { createBenefitRuleSchema } from "../../v1/rewards";

/**
 * The request and response schema of an `/apps/v1` operation of the
 * Console. Each request is an object: core takes its path fields from the
 * route path.
 */
export type AppsV1Contract = { request: z.ZodObject; response: z.ZodType };
/** The contract of a Console operation. */
export type ConsoleContract = AppsV1Contract;

/** A date as an ISO 8601 UTC string, as `Date.toISOString` writes it. */
export const consoleDateSchema = z.codec(referralInstantSchema, z.date(), {
  decode: (value) => new Date(value),
  encode: (value) => value.toISOString(),
});

/**
 * A PostgreSQL bigint as a decimal string. The string schema holds the
 * range, so `z.encode` also refuses a bigint outside it.
 */
export const consoleBigintSchema = z.codec(signedMinorUnitsSchema, z.bigint(), {
  decode: (value) => BigInt(value),
  encode: (value) => value.toString(),
});

/** A list offset. A GET query string sends it as a decimal string. */
export const offset = z
  .codec(z.string().regex(/^(0|[1-9][0-9]*)$/), z.int().min(0), {
    decode: (value) => Number(value),
    encode: (value) => value.toString(),
  })
  .default(0);

export const id = referralIdentifierSchema;
export const text = z.string();
export const nullableText = z.string().nullable();
/**
 * The Project's brand: the logo for light and for dark backgrounds, the
 * square icon, and the brand color (`#rrggbb`).
 */
export const projectBrandSchema = z.object({
  logoUrl: nullableText,
  logoDarkUrl: nullableText,
  iconUrl: nullableText,
  color: nullableText,
});
export type ProjectBrand = z.output<typeof projectBrandSchema>;
export const count = z.int().min(0);
/** A stored JSON object, such as a calculation snapshot. */
export const jsonObject = z.record(z.string(), z.unknown());
export const beneficiaryRole = createBenefitRuleSchema.shape.beneficiaryRole;
export const eventType = createBenefitRuleSchema.shape.eventType;
export const benefitKind = z.enum(benefitKinds);
/**
 * The destination of a vanity link: an absolute HTTP(S) URL. The
 * service checks that its origin is a host of the Project
 * (`allowedDestination`); null clears it, so the link goes to the Program
 * landing page.
 */
export const linkDestinationInput = z
  .string()
  .trim()
  .max(linkDestinationMaxLength)
  .pipe(z.url({ protocol: /^https?$/, error: "Enter a full web address." }))
  .nullable();

// Requests. The route path names the Project, so no request has a
// `projectId`.
export const noInput = z.strictObject({});
export const byId = z.strictObject({ id });
export const page = z.strictObject({ offset });

// Responses: the rows and results that the Console operations return today.
export const record = {
  id: text,
  createdAt: consoleDateSchema,
  updatedAt: consoleDateSchema,
};
export const projectRecord = { ...record, projectId: text };

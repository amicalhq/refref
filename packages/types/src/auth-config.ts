import { z } from "zod";

/**
 * An HTTP(S) origin: a scheme, a host, and a port, with no path or trailing
 * slash. The one rule for the app origins: the auth variables of core
 * (`authEnvSchema` in `@refref/auth`) and the build variables of the auth app
 * use it.
 */
export const originSchema = z.url({ protocol: /^https?$/ }).refine(
  // The URL check reports a value that is not a URL.
  (value) => !URL.canParse(value) || new URL(value).origin === value,
  "Expected an origin, such as https://app.example.com, with no path or trailing slash",
);

/**
 * The configuration of the auth app: the enabled sign-in methods, the Console
 * root, and the trusted app origins. The auth app makes it from its build
 * variables.
 */
export const authAppConfigSchema = z.object({
  signInMethods: z.object({ password: z.boolean() }),
  appURL: originSchema,
  trustedOrigins: z.array(originSchema),
});

export type AuthAppConfig = z.infer<typeof authAppConfigSchema>;

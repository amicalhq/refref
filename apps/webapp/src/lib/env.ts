import { originSchema, type AuthAppConfig } from "@refref/types";

/** The build variables of the webapp. */
export type WebappEnv = Pick<
  ImportMetaEnv,
  | "VITE_CORE_URL"
  | "VITE_API_URL"
  | "VITE_AUTH_APP_URL"
  | "VITE_REFER_URL"
  | "VITE_ASSETS_URL"
  | "VITE_ENABLE_PASSWORD_AUTH"
>;

export interface WebappConfig {
  /** Core: Better Auth at `/api/auth/*` and the Console API at `/apps/v1/*`. */
  coreURL: string;
  /** The product API, the host of the install snippets of a Program. */
  apiURL: string;
  /** The auth app: sign-in, and the base of the better-auth-ui callbacks. */
  authAppURL: string;
  /** The referral redirect service, the host of share links. */
  referURL: string;
  /** The Assets service, the host of the browser bundles. */
  assetsURL: string;
  /** The sign-in methods of core, for the better-auth-ui provider. */
  signInMethods: AuthAppConfig["signInMethods"];
}

/** `true` or `false`. An empty or missing value gives the fallback. */
function flag(name: string, value: string | undefined, fallback: boolean) {
  if (!value) return fallback;
  if (value !== "true" && value !== "false")
    throw new Error(`${name} must be true or false`);
  return value === "true";
}

/** An HTTP(S) origin with no path or trailing slash, as core requires. */
function origin(name: string, value: string | undefined, fallback: string) {
  const url = value || fallback;
  if (!originSchema.safeParse(url).success)
    throw new Error(
      `${name} must be an HTTP(S) origin with no path or trailing slash`,
    );
  return url;
}

/**
 * The static build-time configuration of the webapp. An empty value counts
 * as unset. Without a variable, a build uses the local service on its
 * default port. The sign-in method flag has the name and default of the auth
 * app, because both apps describe the same core.
 */
export function webappConfigFromEnv(env: WebappEnv): WebappConfig {
  return {
    coreURL: origin(
      "VITE_CORE_URL",
      env.VITE_CORE_URL,
      "http://localhost:3004",
    ),
    apiURL: origin("VITE_API_URL", env.VITE_API_URL, "http://localhost:3001"),
    authAppURL: origin(
      "VITE_AUTH_APP_URL",
      env.VITE_AUTH_APP_URL,
      "http://localhost:3006",
    ),
    referURL: origin(
      "VITE_REFER_URL",
      env.VITE_REFER_URL,
      "http://localhost:3002",
    ),
    assetsURL: origin(
      "VITE_ASSETS_URL",
      env.VITE_ASSETS_URL,
      "http://localhost:3005",
    ),
    signInMethods: {
      password: flag(
        "VITE_ENABLE_PASSWORD_AUTH",
        env.VITE_ENABLE_PASSWORD_AUTH,
        true,
      ),
    },
  };
}

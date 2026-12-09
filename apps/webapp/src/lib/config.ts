import { webappConfigFromEnv } from "./env";

/** The build-time configuration of this build. */
export const config = webappConfigFromEnv(import.meta.env);

/**
 * The sign-in page of the auth app. After sign-in, the auth app opens
 * `returnTo` when its origin is trusted, else the webapp root.
 */
export const signInURL = (returnTo: string) =>
  `${config.authAppURL}/sign-in?redirectTo=${encodeURIComponent(returnTo)}`;

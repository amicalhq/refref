import { createAuthClient } from "better-auth/react";
import { organizationClient } from "better-auth/client/plugins";
import { coreURLFromEnv } from "./config";

/**
 * The Better Auth client of core, at `/api/auth/*` of `VITE_CORE_URL`. Each
 * request sends the session cookie of core. The organization plugin reads
 * and accepts a Workspace invitation.
 */
export const authClient = createAuthClient({
  baseURL: coreURLFromEnv(import.meta.env),
  fetchOptions: { credentials: "include" },
  plugins: [organizationClient()],
});

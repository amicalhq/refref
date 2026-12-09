import { createAuthClient } from "better-auth/react";
import {
  inferAdditionalFields,
  organizationClient,
} from "better-auth/client/plugins";
import { apiKeyClient } from "@better-auth/api-key/client";
import { config } from "./config";

/**
 * The connection of the Better Auth client of the Console to core: at
 * `/api/auth/*` of `VITE_CORE_URL`, with the session cookie of core.
 */
const authClientOptions = {
  baseURL: config.coreURL,
  fetchOptions: {
    credentials: "include",
    // Better Auth keeps the `fetch` of the moment it creates the client. This
    // reads `fetch` at each call, as the Console client does, so that a test
    // that replaces `fetch` later gets the requests.
    customFetchImpl: (input, init) => fetch(input, init),
  },
} satisfies Parameters<typeof createAuthClient>[0];

/**
 * The Better Auth client of core. The session user carries the last-used
 * Workspace, which a client cannot set.
 */
export const authClient = createAuthClient({
  ...authClientOptions,
  plugins: [
    organizationClient(),
    apiKeyClient(),
    inferAdditionalFields({
      user: {
        lastActiveOrganizationId: {
          type: "string",
          required: false,
          input: false,
        },
      },
    }),
  ],
});

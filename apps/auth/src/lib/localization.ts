import { authErrorMessage, authLocalization } from "@refref/ui/lib/auth-ui";

/**
 * The message for a Better Auth error on a page that the auth app builds
 * itself: the RefRef text of a known error, else the message of Better Auth.
 */
export function pageErrorMessage(error: {
  code?: string;
  message?: string;
  status?: number;
}): string {
  return (
    authErrorMessage(error) ?? error.message ?? authLocalization.errors.generic
  );
}

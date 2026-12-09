import {
  getAuthErrorCode,
  getProviderName,
  type AuthConfigOptions,
  type DeepPartial,
  type Localization,
} from "@better-auth-ui/core";
import type { OrganizationPluginOptions } from "@better-auth-ui/core/plugins/organization";
import { Google } from "@better-auth-ui/react";
import type { AuthAppConfig } from "@refref/types";

/**
 * The social sign-in providers that the pages offer. The list is fixed;
 * core enforces its own `ENABLED_SOCIAL_AUTH`, so a core without Google
 * refuses the button.
 */
export const socialSignInProviders = [
  { provider: "google", name: getProviderName("google"), icon: Google },
] as const;

/**
 * The query parameter that marks a sign-in after "Sign in again"; the sign-in
 * page then says why it asks.
 */
export { REAUTHENTICATION_QUERY_PARAM } from "@better-auth-ui/core";

/** The password rule of Better Auth, which core keeps at its defaults. */
export const passwordLength = { minLength: 8, maxLength: 128 };

const { minLength, maxLength } = passwordLength;

/** The placeholder of a field that sets a new password. */
export const newPasswordPlaceholder = `At least ${minLength} characters`;

/**
 * The Better Auth UI texts that the auth app and the Console replace:
 * sentence case, and texts that tell the user what to do next.
 */
export const authLocalization = {
  errors: {
    generic: "Something went wrong. Try again.",
    rateLimited: "Too many attempts. Wait a minute and try again.",
  },
  auth: {
    signIn: "Sign in",
    signUp: "Sign up",
    forgotPassword: "Forgot password",
    resetPassword: "Reset password",
    or: "or",
    emailPlaceholder: "you@company.com",
    namePlaceholder: "Your name",
    newPasswordPlaceholder,
    invalidEmail: "Enter a valid email address.",
    fieldRequired: "Fill in this field.",
    tooShort: "Use at least {{min}} characters.",
    tooLong: "Use at most {{max}} characters.",
    sendResetLink: "Send reset link",
    passwordResetEmailSent:
      "If an account uses this email, we sent it a link to reset the password.",
    resetLinkSentTo:
      "If an account uses {{email}}, we sent it a link to reset the password.",
    passwordResetSuccess: "Your password is changed. Sign in with it now.",
  },
  settings: {
    saveChanges: "Save",
    profileUpdatedSuccess: "Your profile is saved.",
    avatarChangedSuccess: "Your avatar is saved.",
    avatarDeletedSuccess: "Your avatar is deleted.",
    changeEmailSuccess: "Open the link in the email that we sent to confirm.",
    userProfile: "Profile",
  },
} satisfies DeepPartial<Localization>;

/**
 * The texts of the Workspace cards of the Console: Workspace for
 * organization, and sentence case.
 */
const organizationLocalization = {
  organization: "Workspace",
  organizations: "Workspaces",
  organizationProfile: "Workspace profile",
  organizationUpdatedSuccess: "The Workspace is saved.",
  namePlaceholder: "Acme",
  logoChangedSuccess: "The logo is saved.",
  logoDeletedSuccess: "The logo is deleted.",
  inviteMemberDescription:
    "We email them a link to join this Workspace. Choose the role that they get when they accept.",
  inviteMemberSuccess: "The invitation is sent.",
  invitationResent: "The invitation is sent again.",
  memberRemoved: "The member is removed.",
  memberRoleUpdated: "The role is updated.",
  changeMemberRoleDescription: "Choose the role of this member.",
  removeMemberWarning:
    "Remove this member from the Workspace? They lose access to its Projects.",
  removeSelectedMembersDescription:
    "Remove the selected members from this Workspace? They lose access to its Projects.",
  leaveOrganization: "Leave Workspace",
  leaveOrganizationDescription:
    "Leave this Workspace? You lose access to its Projects, and you need a new invitation to join again.",
  leftOrganization: "You left the Workspace.",
  organizationInvitationsEmptyDescription:
    "Invite a teammate to work in this Workspace.",
  onlyOwnerActionDisabled:
    "A Workspace needs an owner. Make another member an owner first.",
  membershipLimitReached: "This Workspace has reached its member limit.",
  invitationLimitReached: "This Workspace has reached its invitation limit.",
} satisfies OrganizationPluginOptions["localization"];

/** The options of the organization plugin of the Console's Workspace cards. */
export const organizationPluginOptions = {
  localization: organizationLocalization,
  // The slug does not change after creation.
  hideSlug: true,
  // Workspaces are created in the Console, not in these cards.
  allowOrganizationCreation: false,
  // A member has one role.
  allowMultipleRoles: false,
} satisfies OrganizationPluginOptions;

/**
 * The RefRef texts for Better Auth error codes, which replace the English
 * messages of Better Auth.
 */
const errorMessages: Partial<Record<string, string>> = {
  INVALID_EMAIL_OR_PASSWORD: "The email or the password is not correct.",
  EMAIL_NOT_VERIFIED:
    "Confirm your email address first. We sent you a new link.",
  INVALID_TOKEN:
    "This link is not valid or has expired. Request a new link and try again.",
  USER_ALREADY_EXISTS:
    "An account with this email already exists. Sign in instead.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL:
    "An account with this email already exists. Sign in instead.",
  PASSWORD_TOO_SHORT: `Use at least ${minLength} characters.`,
  PASSWORD_TOO_LONG: `Use at most ${maxLength} characters.`,
  TOO_MANY_ATTEMPTS: authLocalization.errors.rateLimited,
  RATE_LIMIT_EXCEEDED: authLocalization.errors.rateLimited,
};

/**
 * The RefRef text for a Better Auth error: the text of its code, or the
 * rate-limit text for status 429. `undefined` for any other error, so the
 * caller keeps its own message.
 */
export function authErrorMessage(error: unknown): string | undefined {
  const code = getAuthErrorCode(error);
  const known = code ? errorMessages[code] : undefined;
  if (known) return known;
  const status = statusOf(error);
  return status === 429 ? authLocalization.errors.rateLimited : undefined;
}

function statusOf(error: unknown): unknown {
  if (typeof error !== "object" || error === null) return;
  const body = "error" in error ? error.error : error;
  if (typeof body === "object" && body !== null && "status" in body)
    return body.status;
  return "status" in error ? error.status : undefined;
}

/**
 * The Better Auth UI provider options that the auth app and the Console
 * share, so the apps do not drift. The auth views are at the root of the
 * auth app. Callback URLs are absolute on the auth app, because Better Auth
 * resolves a relative callback URL against its base URL, the core URL. The
 * password method comes from the build variables of the app; the forms
 * check the password length of core before they send.
 */
export function authUIOptions(
  authAppURL: string,
  { signInMethods }: Pick<AuthAppConfig, "signInMethods">,
) {
  return {
    baseURL: authAppURL,
    basePaths: { auth: "" },
    emailAndPassword: {
      enabled: signInMethods.password,
      requireEmailVerification: true,
      minPasswordLength: minLength,
      maxPasswordLength: maxLength,
    },
    socialProviders: socialSignInProviders.map(({ provider }) => provider),
    localization: authLocalization,
  } satisfies Omit<AuthConfigOptions, "authClient">;
}

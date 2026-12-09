# @refref/auth

The shared [Better Auth](https://www.better-auth.com) configuration of core (`apps/core`) and the product API (`apps/api`). Core mounts the Better Auth handler. `apps/api` builds the same instance and only verifies API keys.

## Entry points

| Export                                   | Use                                                                                                   |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `getAuth(config)`                        | Makes the Better Auth instance (`Auth`).                                                              |
| `authEnvSchema(production)`              | The Zod schema of the auth environment variables. Core and `apps/api` join it to their own variables. |
| `authConfigFromEnv(env, runtime)`        | Makes the `getAuth` configuration from the parsed variables, the database, and the logger.            |
| `apiKeyEnvironment(configId)`            | The Project environment (`sandbox` or `live`) of an API key.                                          |
| `EmailSender`, `Email`, `logEmailSender` | The email boundary. See [Email](#email).                                                              |

The instance has:

- Email and password sign-in. A password account signs in only after it verifies its email. Password reset is on only with password sign-in.
- Optional Google sign-in.
- The Organization plugin as Workspaces, with the roles `owner`, `admin`, and `member`, and invitations. Only a user with a verified email can accept an invitation. A Workspace cannot be deleted, and its slug does not change after creation.
- A personal Workspace for each user. Sign-up creates it, and each new session repairs a user without a Workspace. `auth.leaveWorkspace(userId, workspaceId)` lets a member leave and refuses the last owner.
- The last-used Workspace (`user.lastActiveOrganizationId`), so that a new sign-in opens it.
- Workspace-owned API keys. Each key belongs to one Project environment: its `configId` is `sandbox` or `live`, and its prefix is `refref_sandbox_` or `refref_live_`. Owners and admins manage keys. Only server code creates keys.
- Prefixed row IDs from `@refref/id` for each Better Auth table.

## Environment

| Variable                                   | Use                                                                           | Local default                |
| ------------------------------------------ | ----------------------------------------------------------------------------- | ---------------------------- |
| `CORE_URL`                                 | The Better Auth base URL (core).                                              | `http://localhost:3004`      |
| `APP_URL`                                  | The webapp (Console).                                                         | `http://localhost:3000`      |
| `AUTH_APP_URL`                             | The auth app. Email links open it.                                            | `http://localhost:3006`      |
| `TRUSTED_ORIGINS`                          | Comma-separated origins of the browser apps.                                  | `APP_URL` and `AUTH_APP_URL` |
| `AUTH_COOKIE_SAME_SITE`                    | `lax`, or `none` when the apps are on different sites.                        | `lax`                        |
| `BETTER_AUTH_SECRET`                       | The Better Auth secret. Required in production.                               | None                         |
| `ENABLE_PASSWORD_AUTH`                     | `true` or `false`.                                                            | `true`                       |
| `ENABLED_SOCIAL_AUTH`                      | Comma-separated social providers: `google`.                                   | Empty                        |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth credentials. Required when `ENABLED_SOCIAL_AUTH` lists `google`. | None                         |

In production, each URL must be an `https://` origin and has no default.

## Email

Better Auth sends three emails: email verification, password reset, and Workspace invitation. `@refref/email-templates` renders them. Each email goes to an `EmailSender` with the recipient, the subject, the HTML, and the action link.

The default sender, `logEmailSender`, sends nothing. It writes the recipient, the subject, and the link to the server log, so that you can open the link during development. The link signs in or acts for the recipient, so do not use the default where other people can read the log.

To send real email, give `getAuth` your own sender:

```ts
import { authConfigFromEnv, getAuth, type EmailSender } from "@refref/auth";

const sendEmail: EmailSender = async (kind, { to, subject, html }) => {
  // Send `html` to `to` with your mail provider. Throw when it fails.
};

const auth = getAuth({
  ...authConfigFromEnv(env, { db, schema, logger }),
  sendEmail,
});
```

Better Auth catches a sender error and still answers with success, so log failures in your sender.

## Tests

`test/workspace-slug.test.ts` and `test/mail.test.ts` are unit tests. `test/api-keys.integration.test.ts` runs Better Auth on PostgreSQL. All of them run with `test:db`, which needs `TEST_DATABASE_URL` and the built workspace dependencies:

```bash
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5433/refref_test \
  pnpm turbo run test:db --filter=@refref/auth
```

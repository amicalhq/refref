# RefRef auth app

`@refref/auth-app` is the sign-in app of RefRef: a Vite single-page app with React 19 and TanStack Router. It has no server. Its pages call Better Auth on [core](../core) with the core session cookie. The [Console](../webapp) sends signed-out users here.

## Run and verify

```sh
pnpm -F @refref/auth-app dev         # http://localhost:3006
pnpm -F @refref/auth-app type:check
pnpm -F @refref/auth-app lint
pnpm -F @refref/auth-app test:run
pnpm -F @refref/auth-app build       # static files in dist/, and src/routeTree.gen.ts
```

The pages need a running core. `build` writes static files to `dist/`. Serve them from any static host that answers each path without a file with `index.html`, so that each route of the router loads.

## Configuration

Vite builds these `VITE_*` variables into the bundle. Each variable has the name of a core variable with a `VITE_` prefix, and the same default, so a local build matches a local core. An empty value counts as unset. [`src/lib/config.ts`](src/lib/config.ts) reads the variables, and `vite.config.ts` stops the build or the dev server when a flag is not `true` or `false`, or when a URL is not an origin (`http` or `https`, with no path or trailing slash). Start from [`.env.example`](.env.example).

| Variable                    | Use                                                                                                                        | Default                 |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `VITE_CORE_URL`             | The origin of core, where the Better Auth client sends its requests                                                        | `http://localhost:3004` |
| `VITE_APP_URL`              | The Console. The app opens it after sign-in when `redirectTo` is not safe, and when a signed-in user opens a sign-in page. | `http://localhost:3000` |
| `VITE_TRUSTED_ORIGINS`      | A comma-separated list of the origins that [`redirectTo`](#redirectto) accepts                                             | `VITE_APP_URL`          |
| `VITE_ENABLE_PASSWORD_AUTH` | Whether the pages offer email and password, `true` or `false`                                                              | `true`                  |

Core enforces its own sign-in methods and origin list. When a build value differs from core, only the pages change: for example, a page offers a method that core refuses.

The pages render the Better Auth UI components that `@refref/ui` keeps in `src/components/auth` and `src/lib/auth`. `authUIOptions` in `@refref/ui/lib/auth-ui` is the Better Auth UI provider configuration that the auth app and the Console share. The pages always offer Google sign-in (`socialSignInProviders`); core enforces `ENABLED_SOCIAL_AUTH`, so a core without Google refuses the button.

## Routes

The routes are files in [`src/routes`](src/routes). The TanStack Router Vite plugin generates [`src/routeTree.gen.ts`](src/routeTree.gen.ts) from them at each build and dev start. The file is checked in, so that `type:check` runs without a build. Do not edit it.

| Path                                        | Page                                                                                                                                                                            |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/sign-in`, `/sign-up`, `/forgot-password`  | The Better Auth UI views. A signed-in user goes to the Console. `redirectTo` is the page to open after sign-in. On `/sign-in` and `/sign-up`, `email` fills in the email field. |
| `/reset-link-sent`                          | The forgot-password page opens it after it sends the mail.                                                                                                                      |
| `/check-email`                              | A password sign-up, and a sign-in with an email that is not verified, open it. It can send the verification link again.                                                         |
| `/callback`                                 | Each sign-in method returns here. It opens the checked `redirectTo`. With an `error` from core, for example a failed social sign-in, it shows the error.                        |
| `/reset-password?token=`                    | The link of the password reset mail opens it. The page sends the token and the new password to core, then opens sign-in.                                                        |
| `/verify-email?token=`                      | The link of the email verification mail opens it. The page sends the token to core once and shows the result.                                                                   |
| `/accept-invitation/<invitation ID>?email=` | The link of the invitation mail opens it. See [Invitations](#invitations).                                                                                                      |
| `/sign-out`                                 | Signs out of core, then opens sign-in.                                                                                                                                          |
| `/`                                         | Opens sign-in.                                                                                                                                                                  |

When the build turns off password sign-in, `/sign-up` and `/forgot-password` open sign-in.

### `redirectTo`

Other apps send a signed-out user to `/sign-in?redirectTo=<absolute URL>`. A destination outside the auth app returns through `/callback?redirectTo=<base64url value>`, and that page does the cross-origin navigation. `safeRedirectTo` in [`src/lib/redirect-to.ts`](src/lib/redirect-to.ts) accepts only an absolute `http` or `https` URL without user information, on an origin of `VITE_TRUSTED_ORIGINS` other than the auth app. The path must have one leading `/`, and no `//`, backslash, control character, or encoded path separator, and it must not be an `/auth/*` or `/api/auth/*` route. Any other value opens the Console root.

## Invitations

Core builds the invitation link on the auth app: `<AUTH_APP_URL>/accept-invitation/<invitation ID>?email=<invited email>`.

- A signed-out user signs in or signs up on the invitation page. Better Auth accepts an invitation only for its email, so the page fills in the email of the link and locks it. A social sign-in returns to the invitation page, also after a failure.
- A signed-in user sees the Workspace, the role, and the inviter, and accepts. Better Auth makes the inviting Workspace the active Workspace, and the Console opens.
- When Better Auth refuses the invitation, the page says why, and offers "Use another account" and "Open RefRef".
- After a password sign-up, the page asks the user to check the email and can send the link again after a cooldown of one minute.

## Tests

`test:run` covers the email prefill, `safeRedirectTo` (accepted and refused paths, origins, normalization, and fallbacks), the `/callback` value, and the configuration (defaults, variables, and refused values).

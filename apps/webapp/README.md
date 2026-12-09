# RefRef Console

`@refref/webapp` is the Console of RefRef for the operators of a tenant: a Vite single-page app with React 19, TanStack Router, and TanStack Query. It has no server. It calls the Console REST API (`/apps/v1`) and Better Auth on [core](../core) with the core session cookie. A signed-out user goes to the [auth app](../auth).

## Run and verify

```sh
pnpm -F @refref/webapp dev         # http://localhost:3000
pnpm -F @refref/webapp type:check
pnpm -F @refref/webapp lint
pnpm -F @refref/webapp test:run
pnpm -F @refref/webapp build       # static files in dist/, src/routeTree.gen.ts, and the bundle size budget
```

The pages need a running core and auth app. `build` writes static files to `dist/`. Serve them from any static host that answers each path without a file with `index.html`, so that each route of the router loads.

## Configuration

Vite builds these `VITE_*` variables into the bundle. An empty value counts as unset. [`src/lib/env.ts`](src/lib/env.ts) reads them, and `vite.config.ts` stops the build or the dev server when a value is not valid: a URL must be an HTTP(S) origin with no path or trailing slash, and a flag must be `true` or `false`. Start from [`.env.example`](.env.example).

| Variable                    | Use                                                                         | Default                 |
| --------------------------- | --------------------------------------------------------------------------- | ----------------------- |
| `VITE_CORE_URL`             | Core: Better Auth and the Console API                                       | `http://localhost:3004` |
| `VITE_AUTH_APP_URL`         | The auth app: the sign-in page and the sign-out page                        | `http://localhost:3006` |
| `VITE_API_URL`              | The product API, in the install snippets of a Program                       | `http://localhost:3001` |
| `VITE_REFER_URL`            | The referral redirect service, the host of share links                      | `http://localhost:3002` |
| `VITE_ASSETS_URL`           | The Assets service, the host of the browser bundles                         | `http://localhost:3005` |
| `VITE_ENABLE_PASSWORD_AUTH` | Whether core offers a password; the Security page then changes the password | `true`                  |

Core must list the origin of the Console in its trusted origins.

## Routes

The routes are files in [`src/routes`](src/routes). The TanStack Router Vite plugin generates [`src/routeTree.gen.ts`](src/routeTree.gen.ts) from them at each build and dev start, and puts each route component in its own chunk. The file is checked in, so that `type:check` and the tests run without a build. Do not edit it.

The URL names the Workspace and the Project by ID, so every request of a page acts in the Workspace that the page shows.

| Path                                                             | Page                                                                                               |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `/`                                                              | Opens the last-used Workspace                                                                      |
| `/<workspaceId>`                                                 | Opens the Home of the default Project, or the Projects page when the Workspace has no Project      |
| `/<workspaceId>/projects`                                        | The Projects of the Workspace. An owner or admin creates a Project (the Live Project and Sandbox). |
| `/<workspaceId>/<projectId>/home`                                | Setup steps, period totals, the funnel, top referrers, and activity                                |
| `/<workspaceId>/<projectId>/analytics`                           | Totals with the previous period, the chart by metric, and the breakdowns                           |
| `/<workspaceId>/<projectId>/participants`, `…/participants/<id>` | The Customers list and a customer profile                                                          |
| `/<workspaceId>/<projectId>/referrers/<id>`                      | The Program actions of one customer: enrollments, share codes, and vanity links                    |
| `/<workspaceId>/<projectId>/referrals`                           | The referrals with their journey; an owner or admin records or voids a referral                    |
| `/<workspaceId>/<projectId>/rewards`                             | The Rewards with their calculation, delivery, and void                                             |
| `/<workspaceId>/<projectId>/programs`, `…/programs/new`          | The Programs, and the template gallery with the guided setup of a new Program                      |
| `/<workspaceId>/<projectId>/programs/<id>`                       | One Program: overview, rules, Widget (referral Programs), tracking, and settings                   |
| `/<workspaceId>/<projectId>/developers`                          | The event log, Workspace API keys, the Project client secret, and webhooks                         |
| `/<workspaceId>/<projectId>/settings/…`                          | Project settings: general (with the brand and the referral events), secrets, and custom units      |
| `/<workspaceId>/settings/…`                                      | Workspace settings: general, members and invitations, and API keys                                 |
| `/settings/account/…`                                            | Account settings: profile, security, and appearance                                                |

## Structure

- [`src/lib/console-client.ts`](src/lib/console-client.ts) is the typed client of the Console API. It encodes each request and parses each response with the contract of the operation in `@refref/api-contracts/apps/v1`. A refusal becomes a `ConsoleError`.
- [`src/lib/console.ts`](src/lib/console.ts) has the TanStack Query hooks of the Console operations. A query key holds the Workspace and the Project, so the data of one never shows on the page of another.
- [`src/lib/active-workspace.ts`](src/lib/active-workspace.ts) is the Workspace bootstrap that runs before each signed-in page.
- [`src/components`](src/components) has the page components; shared components and the design tokens are in `@refref/ui`.

A Program delivers each kind of reward through the product of the operator (`operator`: RefRef sends a webhook, and the product confirms the grant) or by hand (`manual`: the operator pays or grants the reward, then records it on the Rewards page).

## Bundle size budget

`vite.config.ts` fails the build when the first load of a page is larger than 350 kB gzip, or when a chunk outside the entry is larger than 100 kB gzip. Pages load heavy sections, such as the Widget designer and the data grids, in their own chunks.

## Tests

`test:run` runs the unit tests of `src/lib` and the page tests (`src/*.test.tsx`, `src/components/**/*.test.tsx`), which render the router in jsdom against a stub of `fetch` that answers the Console API and Better Auth routes.

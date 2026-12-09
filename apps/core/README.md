# RefRef core

The Fastify server of the first-party browser apps (the Console and the auth app). It has three parts:

- **Better Auth** at `/api/auth/*`: email and password sign-up with email verification, password reset, optional Google sign-in, Workspaces (the Better Auth `organization` model) with the roles `owner`, `admin`, and `member`, invitations, and Workspace API keys. The configuration is in `@refref/auth`.
- **The Console API** at `/apps/v1`: one route for each operation of `consoleContracts` in `@refref/api-contracts/apps/v1`. Each route is a thin adapter over a shared service of `@refref/referral`.
- **The referral worker**: a loop that decides attribution, earns Rewards, applies purchase adjustments, and sends webhooks.

## Routes

| Route                                  | Result                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------ |
| `GET /health`                          | 200 when the database answers, else 503                                        |
| `GET, POST /api/auth/*`                | The Better Auth handler; the responses are Better Auth responses               |
| `POST /api/auth/refref/api-keys`       | Creates a scoped Workspace API key for the session user (an owner or an admin) |
| `/apps/v1/workspaces/:workspaceId/...` | The Console API                                                                |

### Email

Core sends no email by itself. The default email sender of `@refref/auth` writes each email to the log at `info` level, with the recipient, the subject, and the link: `Email not sent (<kind>): open its link from this log`. To verify a new account locally, open the link of that log line. To send real email, pass a `sendEmail` function to `getAuth` in `src/app.ts`.

### The Console API

`consoleRoutes` of `@refref/api-contracts/apps/v1` gives the method and the path of each operation, and `src/console-routes.ts` maps each operation to its service. Every path starts with `/workspaces/:workspaceId`, and a Project route goes on with `/projects/:projectId`. A GET request sends its other fields in the query string, and another request in a JSON body. The Zod contracts validate each request and serialize each response; a `bigint` and a date are strings on the wire.

The guard of the scope (`src/console.ts`) checks each request in this order:

1. A request other than GET or HEAD needs an `Origin` of `TRUSTED_ORIGINS`. The scope reads only JSON bodies.
2. The session, from the session cookie only. An API key never authenticates a Console route.
3. The Workspace of the path has a `workspaceMember` row of the user. Another Workspace answers 404, as an unknown one does. The session's active Workspace plays no part.
4. A route for owners and admins refuses a member with 403.
5. The Project of the path belongs to that Workspace, else 404.
6. At most 600 requests of a user per minute, else 429.

Every response has `Cache-Control: private, no-store`. Error bodies use the API error envelope, `{ error: { code, message, details?, requestId } }`.

CORS allows credentials only for the origins of `TRUSTED_ORIGINS`.

### The referral worker

With `REFERRAL_WORKER_ENABLED=true` (the default), core runs one pass after another, with one second between two passes (`src/referral-worker.ts`). For each Project, a pass runs `processAttributionBatch`, `processRewardBatch`, and `processAdjustmentBatch` of `@refref/referral`. Then it sends the due webhook deliveries of all Projects (`processWebhookBatch`). The state and the retry times are in PostgreSQL, so a failed item stays for a later pass. Run the worker in only one core process.

## Environment

`src/env.ts` parses the environment once at startup: the variables of core and the auth variables of `authEnvSchema` in `@refref/auth`. A missing or invalid variable stops the start with a message that names each bad variable and shows no value. See `.env.example`.

| Variable                                   | Default                  | Meaning                                                                        |
| ------------------------------------------ | ------------------------ | ------------------------------------------------------------------------------ |
| `DATABASE_URL`                             | (required)               | A `postgres://` or `postgresql://` URL of a migrated database                  |
| `PORT`, `HOST`                             | `3004`, `0.0.0.0`        | The port and the host of the server                                            |
| `LOG_LEVEL`                                | `info`                   | A pino level, or `silent`                                                      |
| `NODE_ENV`                                 | `development`            | `development`, `test`, or `production`                                         |
| `CORE_URL`                                 | `http://localhost:3004`  | The public origin of core: the Better Auth base URL                            |
| `APP_URL`                                  | `http://localhost:3000`  | The origin of the Console                                                      |
| `AUTH_APP_URL`                             | `http://localhost:3006`  | The origin of the auth app: the base of the links in emails                    |
| `TRUSTED_ORIGINS`                          | the two app origins      | Comma-separated origins for CORS, Better Auth, and the Console API             |
| `AUTH_COOKIE_SAME_SITE`                    | `lax`                    | `lax`, or `none` when the apps and core are on different sites (needs HTTPS)   |
| `BETTER_AUTH_SECRET`                       | (required in production) | The secret of Better Auth                                                      |
| `ENABLE_PASSWORD_AUTH`                     | `true`                   | Email and password sign-in                                                     |
| `ENABLED_SOCIAL_AUTH`                      | (none)                   | `google` turns on Google sign-in                                               |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | (none)                   | Required with `ENABLED_SOCIAL_AUTH=google`                                     |
| `REFERRAL_WORKER_ENABLED`                  | `true`                   | Runs the referral worker in this process                                       |
| `TRUST_PROXY`                              | `false`                  | `true` behind a reverse proxy: the client IP comes from the forwarding headers |
| `WEBHOOK_ALLOW_PRIVATE_TARGETS`            | `false`                  | Lets webhooks go to http URLs and private addresses; production refuses `true` |

In production (`NODE_ENV=production`), the three origins and `BETTER_AUTH_SECRET` have no default, and each origin must be an `https://` origin.

Core writes JSON log lines to stdout with the Fastify (pino) logger. A request line has the path without its query string, so no log line holds a verification token or an OAuth code. The `cause` and `error` fields of a line have the class, the code, and a redacted message of the failure (`src/log-cause.ts`).

## Run and test

Migrate the database first: `DATABASE_URL=... pnpm -F @refref/coredb db:migrate`.

`pnpm -F @refref/core demo:setup` (`scripts/demo-setup.ts`) prepares the demo: a Console user with a verified email (`REFREF_DEMO_EMAIL`, default `demo@example.com`; `REFREF_DEMO_PASSWORD`, default `refref-demo-password`), and the demo configuration of `@refref/referral` in the Workspace of that user. It reads the environment of core. The defaults are for a local run only.

```sh
cp .env.example .env
pnpm -F @refref/core dev         # http://localhost:3004
pnpm -F @refref/core build && pnpm -F @refref/core start

pnpm -F @refref/core type:check
pnpm -F @refref/core lint
pnpm -F @refref/core test:run
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5433/refref_test pnpm -F @refref/core test:db
```

`test:run` runs the unit tests. `test:db` runs the tests on PostgreSQL: the Better Auth routes, the guard of the Console API, and the Workspace and Project isolation of each Console route. `TEST_DATABASE_URL` names an existing database on a local, disposable PostgreSQL server; each test file creates its own databases next to it.

# RefRef redirect service

The public Fastify service of referral share links. A visit records a click (a `touch`) and redirects the visitor to the Project's page with a short-lived handoff token. The landing script (`@refref/attribution-script`) exchanges the token with the product API for the browser's handle.

## Routes

| Route                     | Result                                                                 |
| ------------------------- | ---------------------------------------------------------------------- |
| `GET /:code`              | The share link of a `referralCode`                                     |
| `GET /:projectSlug/:slug` | A vanity link (`referralLink`) of the Project with that `project.slug` |
| `GET /`, `GET /health`    | Health                                                                 |

Each link route reads an optional `to` query parameter, the absolute URL of a page. A vanity link can also store a page (`referralLink.destinationUrl`).

- An accepted arrival goes to `to`, else to the link page, else to the landing page of the Program, with a 307 redirect. The service keeps the query parameters and the fragment of the page and adds `refref_handoff`, a signed token. It adds no name, email, participant ID, or referral code.
- The service accepts `to` and a link page only when the origin (scheme, host, and port) equals the origin of the Project `url` or of the Program landing page, and the URL has no user name or password (`arrivalDestination` of `@refref/referral`). It ignores any other value, so it is never an open redirect.
- `createTouch` of `@refref/referral` can reject an arrival, for example when the Program is not active. A rejected arrival is not an error: the service records no touch and redirects to the same page without `refref_handoff`, else to the Project `url`. A Project without a website answers 404.
- A code, a vanity slug, or a Project slug that does not resolve answers 404 `NOT_FOUND`.

Redirect responses have `Cache-Control: no-store` and `Referrer-Policy: no-referrer`. Error bodies use the API error envelope, `{ error: { code, message, requestId } }`. Public requests are limited to 10,000 per minute; the next request gets 429 `RATE_LIMIT_EXCEEDED`.

A redirect alone creates no participant, no referral, no Event, and no Reward.

## Environment

`src/env.ts` parses the environment once at startup. A missing or invalid variable stops the start with a message that names each bad variable and shows no value. See `.env.example`.

| Variable       | Default       | Meaning                                                       |
| -------------- | ------------- | ------------------------------------------------------------- |
| `DATABASE_URL` | (required)    | A `postgres://` or `postgresql://` URL of a migrated database |
| `PORT`         | `3002`        | The port of the server                                        |
| `HOST`         | `0.0.0.0`     | The host of the server                                        |
| `LOG_LEVEL`    | `info`        | A pino level, or `silent`                                     |
| `NODE_ENV`     | `development` | `development`, `test`, or `production`                        |

The service writes JSON log lines to stdout with the Fastify (pino) logger. A request line has the path without its query string.

## Run and test

```sh
cp .env.example .env
pnpm -F @refref/refer dev        # http://localhost:3002
pnpm -F @refref/refer build && pnpm -F @refref/refer start

pnpm -F @refref/refer type:check
pnpm -F @refref/refer lint
pnpm -F @refref/refer test:run
```

The tests use a mock database. `buildApp({ env, db })` takes a caller-owned database, where `env` comes from `parseEnv`.

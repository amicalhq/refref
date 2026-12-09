# RefRef

RefRef runs referral and loyalty programs for your product. Your backend sends RefRef its signups and purchases. RefRef decides which referral each one belongs to, earns the Rewards that your Program defines, and tells your product about them.

This repository is the **core edition** of RefRef: the open-source engine, its APIs, the Console, the Referral Widget, and a demo store. You can run it on your machine with one command and read how a referral is decided.

[Website](https://refref.ai) · [Documentation](https://refref.ai/docs) · [Concepts](docs/concepts.md)

## What the core edition contains

- **Workspaces and Projects.** Console users with the roles owner, admin, and member, invitations, Workspace API keys, and a Live and a Sandbox Project for each product.
- **Referral capture.** A redirect service for share links and vanity links, a landing script that keeps the referral handle of a browser, and identification of that handle when the account is created.
- **Facts.** Events (`signup`, `purchase`, and your own `custom_*` types), refunds and other purchase adjustments, Subscriptions, and paid-history evidence, all through an idempotent `/v1` API.
- **Attribution.** One decision for each Event, one referral for each referee, an attribution window, and no self-referral.
- **Programs.** `referral` Programs (your customers refer) and `loyalty` Programs (a customer earns for its own activity), with enrollment, referral codes, and a lifecycle from draft to ended.
- **Rewards.** Benefit rules with immutable terms versions, cash, credit, discount, and custom Rewards, allowances and caps, adjustments after a refund, voids, and a ledger.
- **Fulfillment.** Your product grants a Reward (`operator`), or a person does (`manual`), and RefRef records it.
- **Webhooks.** Signed outbound events with retries, and fulfillment by webhook.
- **The Referral Widget.** An embeddable Widget with the share link, the referrals, and the Rewards of a participant.
- **A demo store** that shows the whole integration from the side of a product.

## Core edition and RefRef Cloud

The core edition is a complete referral engine that you host yourself. [RefRef Cloud](https://refref.ai) is the hosted product. It adds features that this repository does not contain:

| Area                  | Only in RefRef Cloud                                                        |
| --------------------- | --------------------------------------------------------------------------- |
| Provider integrations | Ready-made integrations with billing, commerce, and sign-in providers       |
| Reward delivery       | Automatic delivery of Rewards through a provider, and payouts with tax data |
| Partner programs      | Programs for partners, with applications and a partner portal               |
| Operations            | Managed hosting, email delivery, custom link domains, and support           |

In the core edition, your backend sends the facts through the `/v1` API, and your product or a person delivers each Reward.

## Architecture

```mermaid
flowchart LR
  subgraph product["Your product (demo: apps/acme, port 3003)"]
    page["Pages<br/>landing script and Widget"]
    backend["Backend"]
  end
  subgraph refref["RefRef"]
    refer["apps/refer :3002<br/>share link redirects"]
    api["apps/api :3001<br/>/v1 API"]
    core["apps/core :3004<br/>Better Auth, Console API,<br/>referral worker"]
    assets["apps/assets :3005<br/>browser bundles"]
    engine["packages/referral<br/>the engine"]
    db[("PostgreSQL<br/>packages/coredb")]
  end
  subgraph operator["Operator"]
    console["apps/webapp :3000<br/>Console"]
    auth["apps/auth :3006<br/>sign-in"]
  end
  visitor(["Visitor"]) -- "opens a share link" --> refer
  refer -- "redirect with a handoff" --> page
  page -- "loads" --> assets
  page -- "capture, Widget" --> api
  backend -- "signups, purchases (API key)" --> api
  core -- "webhooks" --> backend
  console --> core
  auth --> core
  api --> engine
  refer --> engine
  core --> engine
  engine --> db
```

The API and core call the same services of [`packages/referral`](packages/referral), so each rule lives in one place. The API stores a fact and answers at once. The referral worker in core then decides attribution, earns Rewards, applies adjustments, and sends webhooks.

## Quick start with Docker

You need Docker with Compose. Clone this repository, then run this command in its folder:

```bash
docker compose up --build
```

The first build takes a few minutes. The stack starts PostgreSQL 16, applies the migrations, prepares the demo, and starts every service:

| Service          | URL                   | What it is                                    |
| ---------------- | --------------------- | --------------------------------------------- |
| Console          | http://localhost:3000 | The app of the operator                       |
| API              | http://localhost:3001 | The `/v1` API (`/openapi` has its definition) |
| Redirect service | http://localhost:3002 | Share links                                   |
| Demo store       | http://localhost:3003 | ACME, a store that uses RefRef                |
| Core             | http://localhost:3004 | Better Auth, the Console API, and the worker  |
| Assets           | http://localhost:3005 | The landing script and the Widget bundle      |
| Auth app         | http://localhost:3006 | Sign-in and sign-up                           |

If port 5432 is in use on your machine, set another host port for PostgreSQL: `POSTGRES_PORT=5434 docker compose up --build`. The other ports are fixed, because the browser apps are built with them.

### See a referral and a Reward

The demo setup creates a Console user, the ACME Project with a Live API key and a client secret, and a referral Program that pays its referrer 20% of each sale.

1. Open the demo store at http://localhost:3003 and sign up as a first user. This user is the referrer.
2. On the dashboard, open the Referral Widget and copy the share link.
3. Open the share link in a private window. The redirect service records the click and opens the signup page of the store. Sign up as a second user. This user is the referee.
4. Buy a plan as the second user.
5. Open the Console at http://localhost:3000 and sign in with `demo@example.com` and the password `refref-demo-password`. The ACME Project shows the referral and the Reward of the referrer. The Widget of the first user shows them too.

To do the same steps with a script, run the demo check while the stack runs (Node 24, no install):

```bash
node scripts/demo-check.mjs
```

It signs up a referrer and a referee in the demo store, opens the share link, sends a purchase, and reads the referral and the earned Reward from the `/v1` API.

### Your own Console account

Sign up at http://localhost:3006/sign-up. The core edition sends no email: core writes each email to its log. Open the verification link from the log:

```bash
docker compose logs core | grep "Email not sent"
```

Your account gets its own Workspace. Create a Project and a Program there, and a Workspace API key on the Developers page.

### Stop and reset

```bash
docker compose down      # stop; the database stays
docker compose down -v   # stop and delete the database
```

The secrets in [`docker-compose.yml`](docker-compose.yml) are defaults for a local run. Change each value that has a "CHANGE THIS" comment before another person can reach the services.

## Local development with pnpm

You need Node.js 24 and pnpm 11 (`corepack enable` installs the pnpm version of `package.json`).

```bash
pnpm install

# PostgreSQL 16 from the compose file, on localhost:5432.
docker compose up -d postgres

# The environment of each server; the defaults work for a local run.
cp apps/core/.env.example apps/core/.env
cp apps/api/.env.example apps/api/.env
cp apps/refer/.env.example apps/refer/.env
cp apps/acme/.env.example apps/acme/.env.local

# The schema and the demo (the same setup as the Docker stack).
export DATABASE_URL=postgres://postgres:postgres@localhost:5432/refref
pnpm db:migrate
pnpm demo:setup

# Every app in watch mode, on the ports of the table above.
pnpm dev
```

The Console and the auth app need no `.env` file: their defaults are the local ports. `pnpm demo:setup` is repeatable. `node scripts/demo-check.mjs` works against this setup too.

| Command             | Result                                                     |
| ------------------- | ---------------------------------------------------------- |
| `pnpm build`        | Builds every package and app                               |
| `pnpm type:check`   | Type check (TypeScript 7)                                  |
| `pnpm lint`         | ESLint with type-aware rules                               |
| `pnpm format:check` | Prettier on `**/*.{ts,tsx,md}`                             |
| `pnpm test:run`     | Unit tests                                                 |
| `pnpm test:db`      | Database tests on PostgreSQL (see [Testing](#testing))     |
| `pnpm db:migrate`   | Applies the migrations of `packages/coredb`                |
| `pnpm demo:setup`   | Prepares the demo user, Project, Program, and credentials  |
| `pnpm demo:check`   | Runs `scripts/demo-check.mjs` against the running services |

## Repository map

| Path                                                         | Responsibility                                                                  |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| [`packages/referral`](packages/referral)                     | The engine: intake, capture, attribution, earning, fulfillment, webhooks        |
| [`packages/coredb`](packages/coredb)                         | The Drizzle schema of PostgreSQL, its migrations, and its database guards       |
| [`packages/api-contracts`](packages/api-contracts)           | The HTTP contracts of the `/v1` API and the Console API, and the error envelope |
| [`packages/types`](packages/types)                           | Shared schemas and every closed value set                                       |
| [`packages/auth`](packages/auth)                             | The Better Auth configuration: users, Workspaces, invitations, API keys         |
| [`packages/widget`](packages/widget)                         | The embeddable Referral Widget                                                  |
| [`packages/attribution-script`](packages/attribution-script) | The landing script: exchanges a referral handoff for the handle of the browser  |
| [`packages/refref-better-auth`](packages/refref-better-auth) | A Better Auth plugin that sends signups to RefRef (MIT)                         |
| [`packages/ui`](packages/ui)                                 | Shared React components of the Console, the auth app, and the Widget            |
| [`packages/email-templates`](packages/email-templates)       | The emails of authentication                                                    |
| [`packages/utils`](packages/utils), [`id`](packages/id)      | Fastify plugins and error senders; prefixed IDs                                 |
| [`apps/api`](apps/api)                                       | The product API: intake, identity, management routes, and the Widget routes     |
| [`apps/core`](apps/core)                                     | Better Auth, the Console API (`/apps/v1`), and the referral worker              |
| [`apps/refer`](apps/refer)                                   | The redirect service of referral codes and vanity links                         |
| [`apps/assets`](apps/assets)                                 | Builds and serves the browser bundles                                           |
| [`apps/webapp`](apps/webapp)                                 | The Console, a Vite single-page app                                             |
| [`apps/auth`](apps/auth)                                     | The auth app: sign-in, sign-up, password reset, invitations                     |
| [`apps/acme`](apps/acme)                                     | The demo store, a Next.js app that integrates RefRef                            |
| [`scripts/demo-check.mjs`](scripts/demo-check.mjs)           | The scripted demo of a referral and a Reward                                    |
| [`docs/concepts.md`](docs/concepts.md)                       | The domain model                                                                |

## How a referral is decided

[`docs/concepts.md`](docs/concepts.md) explains each record. The code path of one referral is short:

1. **Click.** [`apps/refer/src/routes/r.ts`](apps/refer/src/routes/r.ts) finds the referral code and calls `createTouch` in [`capture.ts`](packages/referral/src/capture.ts). The touch is the evidence of the click. The visitor goes to the landing page with a signed handoff.
2. **Handle.** The landing script posts the handoff to `POST /v1/capture` (`captureHandle`), and keeps the handle that it gets in a first-party cookie. The handle is the record of one browser before RefRef knows the person.
3. **Identification.** When the account is created, the backend sends the signup with the handle. `identifyHandle` in [`identify.ts`](packages/referral/src/identify.ts) records that the handle belongs to that participant.
4. **Intake.** [`events.ts`](packages/referral/src/events.ts) stores each Event once, by its key and a hash of its facts, and queues it.
5. **Attribution.** The attribution pass in [`processing.ts`](packages/referral/src/processing.ts) gives each Event one decision. For the first qualifying Event of a referee, [`attribution.ts`](packages/referral/src/attribution.ts) selects the touch: a referral code on the Event, else the latest click inside the attribution window, from an enrolled referrer, and never a self-referral. The selection becomes the `referral`, and it stays.
6. **Reward.** The Reward pass in [`earning.ts`](packages/referral/src/earning.ts) evaluates each benefit rule of the Program with the terms version that was in effect when the Event occurred ([`qualification.ts`](packages/referral/src/qualification.ts), [`calculations.ts`](packages/referral/src/calculations.ts)). It checks the allowance and the cap, then writes the evaluation and the `earnedReward`.
7. **After the Reward.** [`fulfillment.ts`](packages/referral/src/fulfillment.ts) keeps the delivery record, [`adjustments.ts`](packages/referral/src/adjustments.ts) applies refunds, [`rewards.ts`](packages/referral/src/rewards.ts) and [`referral-void.ts`](packages/referral/src/referral-void.ts) apply voids, and [`webhooks.ts`](packages/referral/src/webhooks.ts) sends the signed events.

The database enforces the invariants below the services: the guards of [`packages/coredb/drizzle/0001_guards.sql`](packages/coredb/drizzle/0001_guards.sql) keep facts append-only and keep each row inside its Project. The [engine README](packages/referral/README.md) lists the guarantees and the lock order.

## Testing

```bash
pnpm type:check
pnpm lint
pnpm test:run
```

The database tests run the engine, the schema guards, Better Auth, and the HTTP routes on a real PostgreSQL 16 or later. They need a disposable local server with `fsync` off (never the database of your data) and an existing database on it:

```bash
docker run -d --name refref-test-db -p 5433:5432 -e POSTGRES_PASSWORD=postgres \
  postgres:16 -c fsync=off -c full_page_writes=off
docker exec refref-test-db createdb -U postgres refref_test

TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5433/refref_test pnpm test:db
```

The harness creates its own databases next to `refref_test` and drops them afterwards ([test databases](packages/coredb/README.md#test-databases)). Each package README lists its own commands.

## License

The repository is licensed under the [GNU Affero General Public License v3.0](LICENSE). The Better Auth plugin in [`packages/refref-better-auth`](packages/refref-better-auth) is licensed under the [MIT License](packages/refref-better-auth/LICENSE), so that you can use it in a product with any license.

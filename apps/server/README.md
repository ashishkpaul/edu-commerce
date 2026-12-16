# lcos — Vendure Server (Saa9vi marketplace)

This project was generated with [`@vendure/create`](https://github.com/vendurehq/vendure/tree/master/packages/create) and hosts the **Saa9vi** multi-seller education services marketplace backend (Vendure 3.8.3).

Architecture and decisions live in [`/docs`](../../docs/README.md) — see especially:

- [ADR-008: seller onboarding (verify-then-provision, email OTP, auto-provision)](../../docs/adr/ADR-008-seller-onboarding-auto-provision.md)
- [ADR-009: seller lifecycle notifications](../../docs/adr/ADR-009-seller-lifecycle-notifications.md)
- [Ops runbook (env vars, dashboard proxy)](../../docs/ops/RUNBOOK.md)

Useful links:

- [Vendure docs](https://www.vendure.io/docs) · [LLM-friendly docs index](https://docs.vendure.io/llms.txt)
- [Vendure Discord community](https://www.vendure.io/community)
- [Vendure on GitHub](https://github.com/vendurehq/vendure)
- [Vendure plugin template](https://github.com/vendurehq/plugin-template)
- [Multi-vendor marketplace example](https://github.com/vendurehq/vendure/tree/master/packages/dev-server/example-plugins/multivendor-plugin)

## Directory structure

* `/src` contains the source code of your Vendure server. All your custom code and plugins should reside here.
* `/src/plugins/seller-marketplace` — SellerMarketplacePlugin: seller onboarding, provisioning, verification, ServiceEnquiry.
* `/src/email/handlers/marketplace` — email handlers (seller verification, registration, review, approved/rejected, buyer enquiry). Handlers decrypt verification tokens in the worker; links carry the raw token.
* `/src/email/templates` (under `/static/email/templates`) — Handlebars templates for each handler.
* `/src/notifications` — phone OTP dispatcher (Twilio / dev terminal). **Phone OTP is deferred (ADR-008) — dispatcher code present but currently disabled.**
* `/static` contains static (non-code) files such as assets (e.g. uploaded images) and email templates.

## Development

```
npm run dev
```

will start the Vendure server, [worker](https://www.vendure.io/docs/developer-guide/vendure-worker/) and Dashboard.

Local access points:

| Surface | Dev URL | Public URL (Cloudflare tunnel) |
|---|---|---|
| Server + APIs | http://localhost:3000 | https://core.saa9vi.com |
| Dashboard | http://localhost:3000/dashboard | https://core.saa9vi.com/dashboard (tunnel-routed to Vite :5173 in dev) |
| Shop API | http://localhost:3000/shop-api | https://core.saa9vi.com/shop-api |
| Admin API | http://localhost:3000/admin-api | https://core.saa9vi.com/admin-api |

The email worker decrypts one-time tokens; `SELLER_NOTIFICATION_RECIPIENTS` and `STOREFRONT_URL` must be set in `.env` (see the [runbook](../../docs/ops/RUNBOOK.md) for the full inventory).

## Build

```
npm run build
```

will compile the TypeScript sources and build the Dashboard into the `/dist` directory.

## Production

For production, there are many possibilities which depend on your operational requirements as well as your production
hosting environment.

### APP_ENV and NODE_ENV

The `.env` file is for local development. It sets `APP_ENV=dev`, which turns on API debug mode, allows any
CORS origin and enables the EmailPlugin dev mailbox at `/mailbox`. The dev mailbox has no authentication, and in
dev mode no emails are sent. Do not deploy with `APP_ENV=dev`. In production, leave `APP_ENV` unset or set it to
`production`, set `NODE_ENV=production`, and set the other variables from `.env` in your hosting environment.

`.env` is listed in `.gitignore` and `.dockerignore`, so it is not committed and not copied into the Docker image.

Outside dev mode the EmailPlugin writes emails to `static/email/test-emails` and does not send them. Configure an
[email transport](https://docs.vendure.io/reference/core-plugins/email-plugin/) in `src/vendure-config.ts` before
you go live.

When `NODE_ENV` is `production`, Vendure refuses to start if `SUPERADMIN_PASSWORD` is the default `superadmin`.
Vendure uses `SUPERADMIN_PASSWORD` to set the password only when it creates the superadmin user. If the database
already has that user, for example because you created it in development, changing `SUPERADMIN_PASSWORD` does not
change its password. Change it in the Dashboard instead.

### CORS origins

Set the `CORS_ORIGINS` environment variable to a comma-separated list of the origins your browsers call
the API from, for example `https://example.com,https://admin.example.com`. If you leave it empty, the
server sends no `Access-Control-Allow-Origin` header and a separately hosted storefront or dashboard
gets a CORS error on every request. The dashboard served by the `DashboardPlugin` runs on the same
origin as the API, so it is not affected.

In development (`APP_ENV=dev`) any origin is allowed, so you do not need to set this locally.

### Running directly

You can run the built files directly with the `start` script:

```
npm run start
```

You could also consider using a process manager like [pm2](https://pm2.keymetrics.io/) to run and manage
the server & worker processes.

### Using Docker

We've included a sample [Dockerfile](./Dockerfile) which you can build with the following command:

```
docker build -t vendure .
```

This builds an image and tags it with the name "vendure". The image does not contain `.env`, so create a
`.env.production` file with the same variables, set `APP_ENV=production` in it and replace the development values.
We can then run the image with:

```
# Run the server
docker run -dp 3000:3000 --env-file .env.production -e "DB_HOST=host.docker.internal" --name vendure-server vendure npm run start:server

# Run the worker
docker run -d --env-file .env.production -e "DB_HOST=host.docker.internal" --name vendure-worker vendure npm run start:worker
```

Here is a breakdown of the command used above:

- `docker run` - run the image we created with `docker build`
- `-dp 3000:3000` - the `-d` flag means to run in "detached" mode, so it runs in the background and does not take
control of your terminal. `-p 3000:3000` means to expose port 3000 of the container (which is what Vendure listens
on by default) as port 3000 on your host machine. The worker command has no `-p` option, because the worker does not
serve HTTP requests and the server container already uses port 3000.
- `--env-file .env.production` - loads the environment variables from `.env.production` into the container.
- `-e "DB_HOST=host.docker.internal"` - the `-e` option allows you to define environment variables. In this case we
are setting the `DB_HOST` to point to a special DNS name that is created by Docker desktop which points to the IP of
the host machine. Note that `host.docker.internal` only exists in a Docker Desktop environment and thus should only be
used in development.
- `--name vendure-server` - we give the container a human-readable name.
- `vendure` - we are referencing the tag we set up during the build.
- `npm run start:server` - this last part is the actual command that should be run inside the container.

### Job queue and Redis

The job queue is chosen in `src/infrastructure/job-queue.config.ts` (ADR-019 §1):

| Situation | Queue |
|---|---|
| `REDIS_HOST` set | BullMQ on Redis, in any environment |
| `REDIS_HOST` not set, `APP_ENV=dev` | Vendure's database queue |
| `REDIS_HOST` not set, not dev | The server refuses to start |

Variables: `REDIS_HOST`, `REDIS_PORT` (6379), `REDIS_PASSWORD`, `REDIS_DB` (0), `REDIS_TLS=true`, and `REDIS_QUEUE_PREFIX` (required in production, for example `saa9vi-prod`, never `bull`). Production also requires a password unless `REDIS_ALLOW_NO_PASSWORD=true` records that the network is private. Run the server and the worker as separate processes (`start:server`, `start:worker`) with the same variables. Locally: `docker compose up redis`, then `REDIS_HOST=localhost REDIS_PORT=6479 REDIS_QUEUE_PREFIX=saa9vi-dev`.

Before switching an existing deployment, drain the old database queue (ADR-019 §1.8); BullMQ does not read `job_record`. To run the Redis integration test: `REDIS_HOST=localhost REDIS_PORT=6479 npx vitest run src/infrastructure`.

### Docker Compose

We've included a [docker-compose.yml](./docker-compose.yml) file which includes configuration for commonly-used
services such as PostgreSQL, MySQL, MariaDB, Elasticsearch and Redis.

To use Docker Compose, you will need to have Docker installed on your machine. Here are installation
instructions for [Mac](https://docs.docker.com/desktop/install/mac-install/), [Windows](https://docs.docker.com/desktop/install/windows-install/),
and [Linux](https://docs.docker.com/desktop/install/linux/).

You can start the services with:

```shell
docker-compose up <service>

# examples:
docker-compose up postgres_db
docker-compose up redis
```

## Plugins

In Vendure, your custom functionality will live in [plugins](https://www.vendure.io/docs/plugins/).
These should be located in the `./src/plugins` directory.

To create a new plugin run:

```
npx vendure add
```

and select `[Plugin] Create a new Vendure plugin`.

Planned plugin architecture (see [ADR-001](../../docs/adr/ADR-001-seller-channel-tenancy.md)):

| Plugin | Status | Owns |
|---|---|---|
| SellerMarketplacePlugin | partially implemented | SellerApplication + onboarding, provisioning, lifecycle (suspend/delete), listings, ServiceEnquiry |
| RazorpayCommercePlugin | planned (1.1) | Payment handlers, secrets, webhooks, platform Orders |
| FavoritesPlugin | implemented | Private Favorites (the wishlist), Shop API only |
| ReviewsPlugin | implemented | Reviews gated by completion evidence, moderation, Dashboard page |
| BigBlueButtonPlugin | planned (1.1+) | Rooms, grants, meetings, servers, recordings |

## Migrations

[Migrations](https://www.vendure.io/docs/developer-guide/migrations/) allow safe updates to the database schema. Migrations
will be required whenever you make changes to the `customFields` config or define new entities in a plugin.

To generate a new migration, run:

```
npx vendure migrate
```

The generated migration file will be found in the `./src/migrations/` directory, and should be committed to source control.
Next time you start the server, and outstanding migrations found in that directory will be run by the `runMigrations()`
function in the [index.ts file](./src/index.ts).

If, during initial development, you do not wish to manually generate a migration on each change to customFields etc, you
can set `dbConnectionOptions.synchronize` to `true`. This will cause the database schema to get automatically updated
on each start, removing the need for migration files. Note that this is **not** recommended once you have production
data that you cannot lose.

---

You can also run any pending migrations manually, without starting the server via the "vendure migrate" command.

---

## Current implementation state (2026-12-04)

- Seller onboarding currently provisions first and verifies after; restructuring to **verify-then-provision** (email OTP, auto-provision) is planned as Phase 2 — see [ADR-008](../../docs/adr/ADR-008-seller-onboarding-auto-provision.md) and the [AI implementation guide](../../docs/implementation/AI-GUIDE.md).
- Phone OTP is deferred (dispatcher disabled).
- The admin "review required" email and `SELLER_REVIEW_RECIPIENTS` have been replaced by the seller-provisioned notification (`SELLER_NOTIFICATION_RECIPIENTS`) per [ADR-009](../../docs/adr/ADR-009-seller-lifecycle-notifications.md); the old handler is removed (checked 16 Dec 2026). Onboarding is now verify-then-provision (ADR-008); this section is a 4 Dec snapshot, see the AI-GUIDE for current status.

## Troubleshooting

### Error: Could not load the "sharp" module using the \[OS\]-x\[Architecture\] runtime when running Vendure server.

- Make sure your Node version is ^18.17.0 || ^20.3.0 || >=21.0.0 to support the Sharp library.
- Make sure your package manager is up to date.
- **Not recommended**: if none of the above helps to resolve the issue, install sharp specifying your machines OS and Architecture. For example: `pnpm install sharp --config.platform=linux --config.architecture=x64` or `npm install sharp --os linux --cpu x64`

# lcos (Saa9vi) agent instructions

Multi-seller education marketplace (services, live learning; physical goods proposed) on Vendure 3.9.0 with a Next.js storefront. It is not an LMS.

## Layout

- `apps/server`: Vendure backend. `src/vendure-config.ts` (runtime config), `src/plugins/*` (domain code), `src/email`, `src/infrastructure` (job queue), `src/contracts`, `src/migrations`, `static/email` (templates).
- `apps/storefront`: Next.js storefront. **Read `apps/storefront/AGENTS.md` before changing it.**
- `docs`: architecture, ADRs, decisions, runbook.

Plugins: `seller-marketplace`, `razorpay-commerce`, `buyer-engagement/favorites`, `buyer-engagement/reviews`, `bigbluebutton`, `customer-avatar`.

## Runtime versions

- Node: `^20.19.0 || >=22.12.0` (the `@vendure/create` requirement). Prefer 22 or 24; the server Dockerfile uses 24. No `engines` field enforces this.
- TypeScript: server pins `5.8.2`; storefront uses `6.x`. Do not align or upgrade them as a side effect.
- Vendure `3.9.0`. All `@vendure/*` packages move together.

## Commands

Run from the repo root.

- After `git pull`: run `npm install` at the repo root (new dependencies land in `package-lock.json`), then `npx vendure migrate -r` in `apps/server`. A missing module such as `fast-xml-parser` means this step was skipped.
- Dev: `npm run dev` (server, worker, storefront `:3000`; Vendure `:3002`), or `dev:server` / `dev:storefront`
- Build: `npm run build`
- Lint and type check, both apps: `npm run lint`
- Server type check only: `npm run typecheck -w server` (tests: `typecheck:test`)
- Server tests: `npm test -w server -- --exclude '**/otp-concurrency.integration.spec.ts'`
  - Append a path to run a subset.
  - PostgreSQL migration tests are skipped unless `BBB_TEST_PG_ADMIN_URL` / `REVIEWS_TEST_PG_ADMIN_URL` / `DISPATCH_TEST_PG_ADMIN_URL` is set. Report skips; a skipped test is not a pass.
  - `apps/server/vitest.config.ts` lists test folders. Add yours if a new spec is not matched.
- End-to-end (real Vendure server on a throwaway local PostgreSQL): `E2E_PG_ADMIN_URL=postgres://<e2e-role>:<password>@localhost:5432/postgres npm run test:e2e -w server` (use a dedicated PostgreSQL instance and a dedicated `CREATEDB` role that is not a superuser; the run refuses a superuser). It drops and recreates databases named `e2e_<test file>`, so the guard in `apps/server/src/test-harness/pg-guard.ts` refuses non-local hosts, production, and a set `REDIS_HOST`. Not part of `npm test`. See `apps/server/src/test-harness/README.md`.
- Storefront: `npm test -w storefront`, `npm run upgrade:validate -w storefront`
- Commits: conventional commit messages.

CI (`.github/workflows/ci.yml`) runs typecheck, the default tests (`npx vitest run`) and `build:server` on pull requests and on `main`, with no secrets and no database. It does **not** run the PostgreSQL migration, race or e2e specs, the storefront, `typecheck:test` or the Dashboard build; those skip or do not run there. Run them yourself when your change needs them and say what you did not run.

## Verify API behaviour with curl

After changing a resolver, run its query or mutation against the running dev server, including a denied case. GraphiQL (dev only) helps you write the operation; curl runs it.

```bash
# Shop API
curl -s http://127.0.0.1:3002/shop-api -H 'Content-Type: application/json' \
  -H "vendure-token: $CHANNEL_TOKEN" \
  -d '{"query":"{ activeChannel { id code } }"}'

# Admin API: log in, then send the returned vendure-auth-token header as a bearer token
curl -s -D - http://127.0.0.1:3002/admin-api -H 'Content-Type: application/json' \
  -d "$(jq -n --arg u "$SUPERADMIN_USERNAME" --arg p "$SUPERADMIN_PASSWORD" \
    '{query:"mutation($u:String!,$p:String!){login(username:$u,password:$p){__typename}}",variables:{u:$u,p:$p}}')"
curl -s http://127.0.0.1:3002/admin-api -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $AUTH_TOKEN" -H "vendure-token: $CHANNEL_TOKEN" \
  -d '{"query":"{ activeAdministrator { id } }"}'
```

- Use port `3000` or your configured port if the server was not started by root `npm run dev`.
- Do not query or edit the database directly to set up or check behaviour.
- Never run test mutations against production.
- curl does not replace automated tests. PostgreSQL migration tests cover constraints and concurrency, and local SQLite (`synchronize`) does not run migrations.

## Dashboard (Admin UI)

- The Admin UI is the React Dashboard, served at `/dashboard` by `DashboardPlugin`. There is no Angular Admin UI.
- Extensions live in the plugin's `dashboard/` folder (`defineDashboardExtension`), registered through the `dashboard` property of `@VendurePlugin`.
- Dev: `npm run dev:dashboard -w server`. Its API target is set in `apps/server/vite.config.mts` (port `3000` locally).
  - Root `npm run dev` serves Vendure on `:3002` and the storefront on `:3000`. Check which one the Dashboard is reaching before debugging Admin API errors.
- Build: `npm run build:dashboard -w server` (output `dist/dashboard`). Rebuild after changing extensions or the Admin API schema.
- The build rewrites `src/gql/graphql-env.d.ts` from the running schema. If you changed the Admin API schema, commit that diff; if you did not, `git restore` it.
- Tables wider than the main column: use `<PageBlock column="full" ...>` and wrap the table in `overflow-x-auto`. Check new pages in a browser at desktop width, not only with type checks.
- Permissions are enforced in resolvers. Hiding UI is not access control.
- List pages over a `PaginatedList` use `PaginatedListDataTable` with a typed `graphql()` document (not a string passed to `api.query`) and map the search term to a server filter in `onSearchTermChange`; reset the page when search, sort or filters change; keep the component's page-size options (DEC-098, ARCHITECTURE §10). Existing string-query pages are migrated one page at a time, not as a side effect.
- **Channel isolation in Dashboard pages (DEC-092).** The Dashboard switches Channel without reloading the browser page: it swaps the Channel token (read by every API call when it is sent) and refetches its own queries, so a page that loads data in its own `useEffect` keeps showing the previous Channel's data.
  - A page that reads or changes Channel-scoped data renders its content under a parent that reads `useChannel()` and keys the content by `activeChannel.id` (see `ActiveChannelBound` in `seller-marketplace/dashboard/channel-binding.tsx`; each plugin keeps its own small copy). The key goes on the child, not on the component that calls the hook. Unmounting also stops a late response for the old Channel from reaching the new page.
  - Do not bind global data or configuration to the Channel (the seller category taxonomy, a strategy list). Decide per page and say which in the PR.
  - An action that acts on "the active Channel's seller" (pickup profile, the seller's own verification) calls `useChannelWriteGuard()` first and stops with a message when it returns false, because the token changes a moment before the page restarts.
  - Backend operations still take the Channel from `RequestContext` and check ownership. A Channel id from the client is never authorisation.
  - A new Channel-scoped page is checked in a browser by switching Default → Seller A → Seller B → Default without reloading, including a switch with an unsaved form and a switch while a request is pending.

## Production

- Build: `npm run build`. Start server, worker and storefront: `npm run start`.
- Set `APP_ENV` to a value other than `dev`. `REQUIRED_PROD_ENV` in `apps/server/src/infrastructure/production-env.ts` lists required variables (`vendure-config.ts` calls `assertProdEnv`); add new required ones there and a case in `test/production-env.spec.ts`. `MCP_TOKEN_SECRET` is required in dev too.
- Production needs PostgreSQL, Redis, SMTP or SES, and a separate worker process. GraphiQL and the dummy payment handler are off.
- Storefront: runs as a normal Next.js Node server (`next build`, then `next start`). `next.config.ts` deliberately has no `output: 'standalone'`; add it back only if the storefront is packaged in a container, together with a step that copies `public/` and `.next/static`.
- `VENDURE_INTERNAL_PORT` (rewrite target, default `3002`) and `NEXT_PUBLIC_*` variables are fixed at build time.
- Storefront rewrites currently expose `/admin-api`, `/dashboard`, `/mailbox` and `/graphiql`. Do not add more; ADR-013 calls for removing them in production.
- Follow the pre-launch checklist in `docs/ops/RUNBOOK.md`. Do not deploy without approval.

## Before you code

1. Find the governing ADR (`docs/adr/README.md`), including its cross-ADR amendments.
2. Check status. **Proposed** ADRs do not authorise coding. **Accepted (direction)** ADRs can still have open gates: before coding a capability, name the gates that apply to it (the ADR's "Open gates" and DECISION-REGISTER §3) and close them for that task. Acceptance never authorises payment implementation (the owner approves it separately, item 5), the Finance, Legal or operations approvals an ADR names, or a production release.
3. Check what is already built: status notes in `docs/implementation/AI-GUIDE.md` and `docs/governance/DECISION-REGISTER.md`. Task prompts there are historical and may be superseded.
4. When docs and code disagree, report it. Do not silently pick one.
5. For provisioning, auth, payments or tenancy, propose a plan and wait for approval.

## Before you review

Use this when reviewing a pull request, or when another reviewer's findings are pasted to you. A review that skips these steps is not complete.

1. **Check the current state first.** Read the PR's status, head commit and files changed from GitHub, and whether related PRs have merged. Do not rely on a summary, an earlier review or your memory of the branch.
2. **Find the governing record.** Name the ADRs, decisions (`docs/governance/DECISION-REGISTER.md`) and plan documents the change touches, and their status. A Proposed ADR or a plan does not authorise code. Say which gates are open.
3. **Check what already exists.** Search the repository for existing implementations, helpers and tests before calling something missing or new. Name the tests the change reuses and the ones it adds.
4. **Verify claims at our version.** Check Vendure behaviour against `node_modules/@vendure/*` or the `v3.9.0` tag, not memory. Reference projects are study-only.
5. **Say what was run and what was not.** CI covers only typecheck, default tests and `build:server`. State which other commands were run and by whom, and report skipped tests (for example PostgreSQL migration tests without their variable, which also skip in CI) as skips, not passes. A green CI run is not evidence for what it skips. Do not claim to have rerun something you did not.
6. **State what is not authorised.** Payment implementation, Finance and Legal approvals, production release and merging are never implied by an acceptance. Provisioning, auth, payments and tenancy need an approved plan.
7. **Check safety.** No secrets, tokens or personal data in the diff, PR text, logs or review output. New configuration is declared in `environment.d.ts`, `vendure-config.ts` and the RUNBOOK. No generated or migration files were edited by hand.
8. **Separate findings from decisions.** Report findings, evidence and risks. A recommendation in a pasted review is not an owner decision until the owner confirms it. The owner merges.

## Engineering direction and authorisation

Use this when planning or sequencing a multi-PR workstream. It keeps an owner-approval restriction from being reported as an engineering blocker.

Classify every open item as exactly one of:

| Class | Meaning |
|---|---|
| Owner authorisation gate | Work cannot start until the owner approves it. |
| Engineering dependency | Technical work that must exist first, inside or outside this repository (for example a driver-repository change). |
| Design decision | One specific unresolved technical or product decision, named as such. |
| Pilot or go-live gate | Blocks release, not earlier engineering. |
| Completed proof | Already implemented and verified; do not plan or build it again. |

Rules:

1. Before splitting work into PRs, write one concrete end-to-end completion criterion that can be checked in a test environment.
2. Keep one ordered roadmap that includes external dependencies. Do not scatter the sequence across separate planning documents.
3. State what is approved, what is approved conditionally and what still needs approval. Approval of one step never implies the next.
4. When an approval arrives, reassess the next engineering action straight away. Do not keep proposing documentation-only work only because an earlier stage was restricted. Reassessing the next engineering action means identifying and proposing the next step; it does not waive any existing plan, owner-approval or authorisation requirement before coding.
5. A plan for owner approval can be provided in the review reply; do not open another planning PR unless it resolves a real unresolved decision or the owner asks for it.
6. An acceptance or recommendation pasted into a session is not an owner decision until the owner confirms it. Nothing here authorises payment implementation, Finance or Legal approvals, or production release.

## Vendure rules

- Put domain features in plugins. Scaffold with `npx vendure add` (non-interactive flags).
- Read env vars in `vendure-config.ts` and pass them through `Plugin.init()`. No `process.env` in plugin runtime code.
- Pass `RequestContext` to services and `TransactionalConnection`. Put `@Transaction()` on mutations.
- Create job queues in `onModuleInit()` / `onApplicationBootstrap()` and reuse them. Job data holds IDs or `ctx.serialize()`, never a raw ctx or personal data. Jobs must be idempotent.
- Plugins communicate through DTOs and domain events. No plugin writes another plugin's tables; no dependency cycles.
- Quote camelCase column names in raw SQL (PostgreSQL).
- Dashboard UI uses `defineDashboardExtension` (React), not Angular.
- **List queries (DEC-098, ARCH-029).** A query that returns pages of records returns a `…List` type that `implements PaginatedList` and no `skip`/`take` arguments of its own; Vendure generates `options` (sort, filter, paging) from the GraphQL type. The resolver passes `options` to `ListQueryBuilder.build` with the Channel and ownership condition in the builder call, and a list that implements `PaginatedList` must honour `options`. Never declare the generated inputs by hand. Detail queries and small fixed sets are exempt. See `docs/architecture/ARCHITECTURE.md` §10.
- Verify Vendure behaviour against our installed version, not memory (see "Vendure source").

## Vendure source (read-only reference)

Check in this order:

1. Installed packages: `node_modules/@vendure/*` (types and compiled code).
2. Source and tests at our version: <https://github.com/vendurehq/vendure/tree/v3.9.0>. Never use `master` to decide how our code behaves. Update this tag when upgrading Vendure.

Useful paths in that tag:

- `packages/core/src`: services, entities, strategies
- `packages/core/e2e`: expected behaviour, e.g. `order-multi-vendor.e2e-spec.ts`, `*channel*.e2e-spec.ts`
- `packages/dashboard/src/lib`: Dashboard extension APIs
- `packages/dev-server/example-plugins/multivendor-plugin`: marketplace example (our ADRs win where they differ)
- `skills/vendure-cli`, `skills/vendure-troubleshooting`: CLI and debugging notes

Upstream `AGENTS.md` files are for Vendure contributors. Do not follow them here.
Study only: do not copy upstream example or core code into lcos.

## Custom fields

1. Define the fields in the owning plugin and push them to `config.customFields.<Entity>` in its `configuration` hook.
2. Type them in that plugin's `types.ts` with `declare module '@vendure/core/dist/entity/custom-entity-fields'`.
3. Generate a migration.
4. Regenerate GraphQL types (below) if the dashboard or server code uses them.

## Environment variables

For every new variable: declare it in `apps/server/src/environment.d.ts` (`ProcessEnv`, as `string`, optional if it can be unset), read it in `vendure-config.ts`, and document it in `docs/ops/RUNBOOK.md`. This file types `process.env` only, not custom fields. Older variables (Razorpay, reviews, email and others) are not declared there yet; add them when you touch them.

## Generated GraphQL files

Never edit these by hand.

| File in `apps/server` | Purpose | Regenerate |
|---|---|---|
| `src/gql/graphql-env.d.ts` | Admin API introspection types for `gql.tada` in dashboard extensions | `npm run build:dashboard -w server` |
| `src/gql/graphql.ts` | Typed `graphql()` helper, imported as `@/gql` | same |
| `src/gql/schema.graphql` | SDL snapshot, input to codegen. May be stale: the dashboard build does not write it | no known command |
| `src/gql-generated.ts` | Server argument and resolver types | `npm run codegen -w server` |

`codegen.ts` configures GraphQL Code Generator: it reads `src/gql/schema.graphql` and writes `src/gql-generated.ts`. It does not read the running server, so a new operation or field appears only after the SDL contains it. If it is missing, say so; do not patch the output.

## Migrations

- Generate with `npx vendure migrate` (in `apps/server`). Never hand-write or hand-edit a migration, or edit the database manually.
- `synchronize: true` is only for local SQLite and tests. Never for PostgreSQL staging or production data.

## Tenancy and security

- Seller = native `Seller` + `Channel`. No tenant entity or `tenantId`. One primary Channel per Seller, created only by the provisioning service.
- A Channel token selects a Channel; it is not authorization. Never trust a client-supplied Channel or Customer ID. Use `ctx.channelId`, `ctx.activeUserId`, `@Allow()` and an ownership check.
- `ChannelAware` is not isolation. Test across two seller Channels and from the Default Channel.
- Seller Roles get no write access to shared Facets, Collections or catalog, and cannot write quotas or caps.
- The Default Channel is the platform-wide administrative context, not a seller Channel (DEC-097). It holds channel-aware entities only; a custom entity that is not channel-aware needs its own permission check in the resolver. Seller-facing operations derive the Seller from the active Channel; platform operations take a `sellerId` behind a portal-only permission (`PORTAL_ONLY_PERMISSIONS`). Platform read access never implies write access. See `docs/architecture/ARCHITECTURE.md` §3.
- Never log, commit or expose secrets, tokens or buyer personal data.

## Money and gated work

- Vendure `Money` values are integers in minor units (paise for INR).
- Marketplace cart and checkout use the Default Channel; core's `OrderSplitter` creates seller Orders after payment. Never create them yourself.
- Razorpay Route transfers and automatic refunds stay disabled (`enableRouteTransfers`, `enableAutoRefunds`) until their gates are closed.
- No delivery fees or rider payouts (ADR-018 is deferred).
- Reference projects (`saa9vi.com`, Pinelab, BuyLits, PILOS) are study only. Never copy their code.

## Done means

- Build, type check and relevant tests pass; schema changes have a generated migration.
- New GraphQL operations have success and denial tests.
- Docs are updated when behaviour, env vars, routes or decision status change (`docs/ops/RUNBOOK.md` for env and operator steps).
- New seller permissions: existing Roles need the `reconcileSellerOwnerRoles` mutation; record it in the runbook.

## Vendure-first rule

Before proposing or building custom Vendure functionality:

1. Check the exact installed Vendure version (3.9.0) and the matching official source and docs, not `master`.
2. Check whether Vendure already provides it natively, then through configuration, then through a documented extension point.
3. Where the design depends on how Vendure behaves, prove it with an automated test on a disposable server. Reading source is not proof.
4. Record why native functionality is not enough (tier in `docs/architecture/VENDURE-ALIGNMENT.md`) before proposing custom code. Do not duplicate native features.
5. Test custom plugins at the layers that apply, including denial and Channel-isolation cases. A successful TypeScript build is not proof that a plugin works.

Detail: `docs/testing/VENDURE-PLUGIN-TESTING.md` (a proposed standard; its baseline is not yet verified by an automated run).

## Where to look

| Topic | Source |
|---|---|
| Invariants, plugin boundaries | `docs/architecture/ARCHITECTURE.md` |
| Vendure native vs project policy | `docs/architecture/VENDURE-ALIGNMENT.md` |
| Vendure plugin and test standard | `docs/testing/VENDURE-PLUGIN-TESTING.md` |
| Plugin order and rules | `docs/implementation/PLUGIN-ROADMAP.md` |
| Env, database modes, upgrades | `docs/ops/RUNBOOK.md` |
| Storefront routes | `docs/storefront/ROUTES.md` |
| BBB work | ADR-005, ADR-006, PLUGIN-ROADMAP §3.4, <https://docs.bigbluebutton.org/development/api/>. BBB calls are tested only against `plugins/bigbluebutton/test/fake-bbb-server.ts`; no real BBB server has been verified (AI-GUIDE Task 14.2 status) |
| Vendure docs: fetch the index, then only the pages you need | <https://docs.vendure.io/llms.txt> |
| Vendure source | "Vendure source" section above |
# Vendure plugin development and testing standard

**Status:** Proposed standard (26 Dec 2026). The e2e harness exists (smoke test only); the baseline is not yet verified by an automated run; see §7.
**Applies to:** every custom Vendure plugin or Vendure extension in this repository, on Vendure `3.9.0`.
**Related:** [VENDURE-ALIGNMENT](../architecture/VENDURE-ALIGNMENT.md) (what is native), [AI-GUIDE](../implementation/AI-GUIDE.md), [PLUGIN-ROADMAP](../implementation/PLUGIN-ROADMAP.md), `AGENTS.md` (the short mandatory rule).

This page says how to prove a capability is native before writing custom code, and how to test the custom code that remains. It does not decide any product behaviour; ADRs do that. Documentation is not proof: a capability or plugin counts as verified only when an automated test run shows it.

## 1. Vendure-first procedure

Before proposing or building custom Vendure functionality:

1. **Pin the version.** Read the `@vendure/*` versions from `package-lock.json` and `node_modules`. Use the matching tag of the official source (`v3.9.0`), not `master`.
2. **Look for a native capability.** Check the installed `@vendure/core` source and types first, then the official documentation (index: <https://docs.vendure.io/llms.txt>; fetch only the pages needed).
3. **Look for configuration, then an extension point.** Order of preference: native behaviour, configuration, a documented extension point (strategy, process, handler, event, job queue, scheduled task, custom field, Dashboard extension), then custom code.
4. **Prove it when the answer matters.** If a design depends on how Vendure behaves (a state machine, a transaction, a channel rule, a default strategy), demonstrate it with an automated test on a disposable server rather than relying on reading source. Source reading finds candidates; the test is the proof.
5. **Write the gap down.** A custom plugin or entity needs a line in [VENDURE-ALIGNMENT](../architecture/VENDURE-ALIGNMENT.md) giving its tier (A native, B extension point, C custom domain, D policy, or external integration) and why the native route is not enough.
6. **Do not duplicate.** A custom plugin must not reproduce something Vendure already supplies. If it does, the PR must explain why.

Classification used in the capability matrix: **Native**, **Configuration**, **Extension** (documented extension point), **Custom** (genuine business requirement), **External integration** (belongs to another system).

## 2. Test layers

| Layer | Proves | Where it runs |
|---|---|---|
| Unit | Business rules, policies, handlers, pure helpers | Vitest, no server |
| Integration | A plugin service with Vendure services and a real PostgreSQL database, including migrations and constraints | Vitest with a disposable PostgreSQL schema or database (existing `*.integration.spec.ts` convention; skipped without the `*_TEST_PG_ADMIN_URL` variables, and a skip is not a pass) |
| GraphQL/API | Admin API and Shop API operations: success, authentication, permission denial, Channel isolation | Disposable Vendure server |
| End-to-end | A real workflow through the server (order, payment, fulfilment, roll-up) including database effects | Disposable Vendure server |
| Regression | Native behaviour is unchanged when the plugin is registered | Same server, native flow run with the plugin present |

Rules for all layers:

- Test the rejected path as well as the successful one: authorization boundaries, Channel isolation (two seller Channels and the Default Channel), transaction rollback and state-transition side effects.
- A TypeScript build or type check is not proof that a plugin works.
- A new GraphQL operation needs a success test and a denial test (`AGENTS.md`).
- Set up fixtures through supported mechanisms (Admin API, Shop API, Vendure services, the population and import APIs). Do not seed by editing the database directly (`AGENTS.md`).
- Use dummy payment handlers and fake providers; never real credentials. Keep tests isolated from shared development and production databases.
- Fixtures are small and deterministic: two sellers and their Channels, physical products with stock tracking, service products that need no physical Fulfillment, at least two buyers with addresses, single-seller orders, and a multi-seller checkout where the current configuration supports it. Vendure's own CSV fixtures are references for the import format, not something to import wholesale.

## 3. Disposable server for API and end-to-end tests

Current repository fact (26 Dec 2026, harness PR): `@vendure/testing` 3.9.0 and `unplugin-swc` are dev dependencies, and `apps/server/src/test-harness` boots a real Vendure server on a throwaway local PostgreSQL (`npm run test:e2e -w server`, with `E2E_PG_ADMIN_URL`; see its README). It currently has one smoke test; it proves the harness works, not any marketplace behaviour. Existing specs remain Vitest unit and PostgreSQL integration tests.

Test database variables (checked against the code on 1 Jan 2027). Each needs a role that can create databases on a disposable local PostgreSQL, and each suite is skipped without its variable:
- `E2E_PG_ADMIN_URL`: the end-to-end harness (`apps/server/src/test-harness/pg-guard.ts`).
- `DISPATCH_TEST_PG_ADMIN_URL`: the dispatch migration and request-race integration specs.
- `BBB_TEST_PG_ADMIN_URL`: the BigBlueButton integration specs; they fall back to `REVIEWS_TEST_PG_ADMIN_URL` when it is unset.
- `REVIEWS_TEST_PG_ADMIN_URL`: the buyer-engagement (reviews) integration specs.
- `E2E_WITH_DISPATCH_PLUGIN=1` (exactly `1`) adds the dispatch plugin to the end-to-end harness; it is not a database variable.

Rules for end-to-end tests, partly learned in the dispatch veto spike:

- Vendure's PostgreSQL initializer drops and recreates a database named `e2e_<test file>` and sets `synchronize: true` on it. That is acceptable only on a disposable local database, so the harness guard refuses non-local hosts, a production environment and a set `REDIS_HOST`, and never reads the application `DB_*` variables. Use a dedicated PostgreSQL instance and a dedicated non-superuser role with only `CREATEDB`; the run refuses a superuser role. Synchronised schemas do not exercise migrations; migration tests stay in the `*.integration.spec.ts` files.
- The harness does not import `vendure-config.ts`; each test lists the plugins it needs, so no production secret or setting is involved.
- `mergeConfig` replaces arrays. A test that sets `shippingOptions.fulfillmentHandlers` must include `manualFulfillmentHandler`, or shipping methods that reference `manual-fulfillment` become invalid. A real plugin must push to the array in its `configuration` hook.
- The marketplace `SingleSellerOrderInterceptor` and the seller-readiness order process block paid orders in a bare seller Channel. A test that bypasses them proves Vendure mechanics, not the marketplace checkout; say so in the report. Marketplace checkout needs its own test through the real configuration (Default Channel cart, payment, core `OrderSplitter`).
- Scratch servers and harness databases never touch the production environment. Throwaway scratch scripts stay out of commits; committed tests belong in `src/**/test/e2e/`.

## 4. Plugin pattern checklist

A custom plugin follows Vendure 3.9.0 conventions:

- Registered in `vendure-config.ts`; options passed through `.init()`; no `process.env` in plugin runtime code (`AGENTS.md`).
- Services via dependency injection; permissions enforced in resolvers with `@Allow()` and an ownership check; Channel from `ctx`, never from client input.
- New entities have a migration generated by `npx vendure migrate -g <name>`, never hand-edited.
- Event handlers and jobs follow ADR-019: jobs carry identifiers or `ctx.serialize()`, never raw contexts or personal data, and are idempotent.
- Dashboard pages follow Channel isolation (DEC-092).
- New environment variables go in `environment.d.ts`, `vendure-config.ts` and `docs/ops/RUNBOOK.md`.

## 5. Acceptance criteria for a plugin PR

1. Vendure-first note: what was checked, tier, and why custom code is needed (§1.5).
2. Tests at the layers that apply (§2), including denial and isolation cases.
3. For a behaviour that depends on a Vendure internal, an automated test that exercises the real Vendure operation (not only a mock).
4. Build, type check, lint and the server tests pass; skipped tests are reported as skipped. CI (`.github/workflows/ci.yml`) runs typecheck, `npx vitest run` and `build:server` with no secrets and **no database**, so every PostgreSQL-gated spec (`DISPATCH_TEST_PG_ADMIN_URL`, `E2E_PG_ADMIN_URL`, `BBB_TEST_PG_ADMIN_URL`, `REVIEWS_TEST_PG_ADMIN_URL`) and all e2e specs skip there. A green run does not cover them: run them locally and list the results in the PR. A CI job with a PostgreSQL service is a separate follow-up.
5. Docs updated when behaviour, environment variables, routes or decision status change.

## 6. Worked example: dispatch veto (what "proved" looks like)

The Fulfillment veto and private worker-context marker were first designed from source, then run on a Vendure 3.9.0 scratch server (results in [DRIVER-SERVICE-CONTRACT-AMENDMENT](../implementation/DRIVER-SERVICE-CONTRACT-AMENDMENT.md) §4). That run is a manual scratch proof plus 13 unit tests; unit tests alone do not prove the real transition path. Turning the scratch proof into a repeatable automated test (committed, not a throwaway script) is part of the baseline work in §7.

## 7. What is not yet verified

This page is a standard, not evidence. The following are open and are closed only by an automated run with a recorded report:

- A native capability inventory for Vendure 3.9.0 (Sellers and Channels, roles, products and Channel assignment, orders, payments, shipping and Fulfillment handlers, state machines, events, jobs, scheduled tasks, assets, APIs, custom fields), each with package, configuration and extension points. [VENDURE-ALIGNMENT](../architecture/VENDURE-ALIGNMENT.md) holds the current partial map and its stated assumptions.
- A repeatable fixture builder and baseline suite (sellers, buyers, goods with stock, services, orders with dummy payment, Fulfillments, Channel isolation, permissions).
- A clean run of **all** migrations on a fresh disposable database. Today only the BBB and Reviews migrations have integration tests; the harness's synchronised schema does not replace this. Not in PR A.
- ~~A decision on adopting `@vendure/testing`~~ Done: adopted and smoke-tested on 3.9.0 and PostgreSQL (harness PR). Still open: it uses Vendure's `T_` test ID strategy, which marketplace code that assumes numeric IDs may not tolerate; the first fixture suite must show this.
- A repeatable automated version of the dispatch veto and marker proof, including the transition matrix, `copy()`, `withTransaction`, `deserialize()`, look-alike contexts, a job boundary, order roll-up and a `manual-fulfillment` regression.
- Proposed locations for that work (the folder `apps/server/src/test-harness/` now exists with the bootstrap; the rest is not created): `apps/server/src/test-harness/` for the fixture builder, `apps/server/src/plugins/fulfilment-dispatch/test/e2e/` for the dispatch suite, and `apps/server/src/plugins/seller-marketplace/test/e2e/` for the native-baseline and Channel-isolation suites.

Starting any of this needs its own approved plan. It does not authorise building a production plugin.

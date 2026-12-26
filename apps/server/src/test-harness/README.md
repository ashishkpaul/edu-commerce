# End-to-end test harness

Boots a real Vendure 3.9.0 server through `@vendure/testing` on a throwaway local PostgreSQL database, so tests exercise actual Vendure operations (Admin API, Shop API, state machines) instead of mocks.

## Run

```bash
E2E_PG_ADMIN_URL='postgres://<user>:<password>@localhost:5432/postgres' npm run test:e2e -w server
# Unix socket form used by the other integration tests:
E2E_PG_ADMIN_URL='postgres://postgres:<password>@localhost:5432/postgres?host=/tmp' npm run test:e2e -w server
```

Use a **dedicated PostgreSQL instance** (a container or a separate local cluster) and a **dedicated role** that has `CREATEDB` and nothing else:

```sql
CREATE ROLE e2e LOGIN CREATEDB NOSUPERUSER PASSWORD '<choose one>';
```

A local server is not automatically disposable. `global-setup.ts` refuses to run when the role is a superuser or lacks `CREATEDB`, so the role can only drop databases it created itself (it cannot drop a database owned by another role; a stale `e2e_*` database created by a superuser must be dropped by an administrator once).

The role needs permission to create databases. Each test file gets its own database `e2e_<file name>`, dropped and recreated on every run, created with `synchronize: true` (Vendure's initializer). That is allowed only here; it is why `pg-guard.ts` refuses a non-local host (exact spellings `localhost`, `127.0.0.1`, `[::1]` or a `?host=/socket/dir` only; other loopback forms such as `::ffff:127.0.0.1`, `127.0.0.2` or `0.0.0.0` are refused, as are `hostaddr`, `service` and multi-host URLs), a production environment and a set `REDIS_HOST`. It does not read `DB_HOST`, `DB_NAME` or any application database variable.

## What this does and does not prove

- Proves the harness boots, logs in and reaches both APIs (`test/e2e/smoke.e2e.spec.ts`).
- Does not exercise migrations (the schema is synchronised). Migration tests stay in the existing `*.integration.spec.ts` files.
- Does not load `vendure-config.ts`: plugins under test are listed explicitly in each test, so no production setting or secret is involved.

## Rules

- `mergeConfig` replaces arrays. A test that sets `shippingOptions.fulfillmentHandlers` must include `manualFulfillmentHandler`.
- Build fixtures through the Admin API, Shop API or Vendure services, never by editing the database.
- Dummy payment handlers and fake providers only; no real credentials.
- E2E tests live in `src/**/test/e2e/*.e2e.spec.ts` and run with `vitest.e2e.config.ts` (swc, for decorator metadata). `src/test-harness` is excluded from the production build (`tsconfig.json`).

Standard and open work: [docs/testing/VENDURE-PLUGIN-TESTING.md](../../../../docs/testing/VENDURE-PLUGIN-TESTING.md) (proposed in PR #90).

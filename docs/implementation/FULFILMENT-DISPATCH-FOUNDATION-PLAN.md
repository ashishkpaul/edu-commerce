# FulfilmentDispatchPlugin: foundation plan (PR A and PR B)

**Status:** Proposal for owner review (28 Dec 2026), **documentation only**. **No code is authorised.** [DEC-101](../governance/DECISION-REGISTER.md) says "no code authorised" and ADR-020 says nothing is built until ADR-017 Phase 10 starts. This page is the plan `AGENTS.md` requires before work on fulfilment and tenancy. It becomes actionable only if the owner both approves it and amends DEC-101 (question Q1). ADR-017 and ADR-020 keep their current status. Real Razorpay, refunds, returns, delivery fees and rider payouts are out of scope.

**Origin:** an external review (28 Dec 2026) recommended starting with a disabled-by-default plugin foundation and the Fulfillment veto. This plan checks that against the repository and splits it into reviewable steps.

## 1. Starting point (verified on `main` at `e778372`)

| Item | State |
|---|---|
| `apps/server/src/plugins/fulfilment-dispatch/` | `worker-context.ts` and `provider-transition-veto.ts` plus two unit specs (13 tests). Pure helpers, **not a Vendure plugin**, not imported anywhere, not in `vendure-config.ts`. |
| Scratch-server veto proof | Passed on Vendure 3.9.0 on 26 Dec 2026 (amendment draft section 4): worker marker survives `withTransaction`/`copy()` and not `deserialize()`; person transitions vetoed; `manual-fulfillment` unaffected. It ran on a scratch server, **not through a registered handler**. |
| `fulfilment-contracts` | Does not exist. ADR-020 proposes `apps/server/src/plugins/fulfilment-contracts/` (events and enums only). |
| Entities, migrations, env vars | None for dispatch. |
| Still gated (DEC-101, ADR-017 open gates) | Driver repository ADR-012 acceptance, final service-to-service API and event envelope, return workflow, Legal retention and consent, pilot pincode/seller/rider decisions, geocoding terms. None of these is needed for PR A or B; all stay closed. |

## 2. PR A: plugin foundation (disabled, no behaviour change)

Purpose: close ADR-020 gate "registering with all zones disabled has no effect" for the plugin shell, and fix names and boundaries.

- `fulfilment-dispatch/fulfilment-dispatch.plugin.ts`: `@VendurePlugin` with `FulfilmentDispatchPlugin.init(options)`. Options are passed in code; **no `process.env` in plugin runtime code**. Default `enabled: false`.
- `fulfilment-dispatch/index.ts`, `constants.ts`, `types.ts` following `customer-avatar`'s layout.
- `fulfilment-contracts/` (new, dependency-free): enums `DeliveryEvidenceLevel`, `FailureAttribution` and the delivery-outcome event class named in ADR-020 section 3. Nothing imports it yet except the plugin.
- Entities: **`DispatchZoneConfig` only** (ADR-017 section 8; `enabled` default `false`). `DispatchRequest`, inbox, handover code and drop pin come with later PRs, so PR A's migration stays small. Tables exist whether or not dispatch is on (ADR-020 section 1).
- Registration in `vendure-config.ts` with dispatch off. **No new environment variable** (nothing to mis-set); if a global switch is needed later (PR C) its variable goes in `environment.d.ts`, `vendure-config.ts` and `docs/ops/RUNBOOK.md` together.
- Migration generated with `npx vendure migrate -g dispatch-zone-config`; never hand-edited, no `synchronize`.

**Tests (completion evidence)**
1. Build and `tsc` (main and test configs; only the two known test-config errors allowed).
2. Import-boundary spec (default suite, scans source): `seller-marketplace` imports nothing from `fulfilment-dispatch`; `fulfilment-contracts` imports neither plugin; `fulfilment-dispatch` does not read seller tables.
3. Registered-plugin e2e on the real harness (`createMarketplaceE2eConfig(..., extraPlugins)`): with the plugin registered and no zone enabled, an existing seller fulfilment flow (`manual-fulfillment`, Created, Pending, Shipped, Delivered) behaves exactly as in the baseline specs under both ID strategies.
4. PostgreSQL migration test (gated on a `*_TEST_PG_ADMIN_URL`, skips reported as skips): migration runs on an empty database and on a populated one without any flag.
5. Existing suites unchanged and green (default suite and the e2e baseline).

## 3. PR B: Fulfillment safety (veto wired to persisted status)

Purpose: prove the veto and worker marker through a **registered handler** on Vendure 3.9.0 and tie them to a persisted dispatch status.

- Fulfillment custom field `dispatchStatus` (nullable string; ADR-020 section 1). `deliveryEvidence` waits for the evidence PR. Not public in the Shop API; read-only in the Admin API. Migration generated, not hand-written.
- `local-hub` `FulfillmentHandler` registered by the plugin. Its `onFulfillmentTransition` calls `evaluateProviderTransition` with the persisted `dispatchStatus` and `data.ctx`.
- **Exposure guard (important):** once the handler exists, sellers can see it in the available handlers. Until PR C, its `createFulfillment` refuses unless the Channel's zone is enabled; PR B never enables a zone. The only way the veto is exercised on a real Fulfillment is a test-only path (a test plugin or fixture override in the e2e harness, never in production code).
- `createSystemWorkerContext()` stays an internal factory: not exported from `index.ts`, not callable from any resolver, never fed from job data. A spec asserts it is not in the plugin's public exports.
- No worker, no job, no `DispatchRequest`, no provider calls, no events consumed.

**Tests (real Vendure 3.9.0 server, both ID strategies)**
1. Seller context: `Created -> Pending` allowed on a provider Fulfillment; `Pending -> Shipped`, `Shipped -> Delivered` and both `Cancelled` moves from `Shipped`/`Delivered` refused. `Pending -> Cancelled` allowed only while `dispatchStatus = QUEUED`, refused for `ACCEPTED` with the cancel-request message.
2. Administrator context: same results as seller (not a bypass).
3. Ordinary internal context with no user, and a context rebuilt from `serialize()`/`deserialize()`: refused (fail closed).
4. Trusted worker context (and its `copy()` inside a transaction): allowed.
5. `manual-fulfillment` Fulfillments unchanged for every context above.
6. Disabled-zone proof: `local-hub` Fulfillment creation refused; no `DispatchRequest`-like row or job is created; existing order and stock behaviour identical (reuse the stock e2e baselines).
7. Export-surface spec for `createSystemWorkerContext` (section above) and migration tests as in PR A.

## 4. After B (not part of this plan)
PR C (`DispatchRequest`, idempotent job, provider interface, retries, kill switch, test provider only), PR D (signed inbox; needs the driver contract), PR E (evidence, handover code, operations). Each needs its own plan and approval. Provider dispatch is never enabled in production by A or B.

## 5. Risks
| Risk | Control |
|---|---|
| A registered `local-hub` handler lets sellers create provider Fulfillments with no dispatch behind them | Creation refused until the zone is enabled (PR C), proven by test 6 |
| Worker context forged or reachable from outside | Private Symbol, not exported, export-surface test, never built from job data |
| Veto relies on `dispatchStatus` that PR B never sets in production | Only `QUEUED` cancel is allowed; any unknown status fails closed |
| Plugin adds tables to every environment | Small generated migration, empty and populated migration tests, no flag dependency |
| Scope creep into money, returns or provider integration | Out of scope here; gated by ADR-018, ADR-011 section 8 and the driver contract |

## 6. Owner decisions needed
- **Q1.** Authorise PR A and PR B as code work. This requires amending DEC-101's "no code authorised" for exactly this scope (disabled foundation and veto only). I do not change DEC-101 or ADR-017/ADR-020 in this PR.
- **Q2.** Confirm names and paths: `fulfilment-dispatch/` and `fulfilment-contracts/` under `apps/server/src/plugins/`.
- **Q3.** Confirm no global environment variable in PR A and B (dispatch off by construction).
- **Q4.** Confirm the `local-hub` handler is registered in PR B with creation refused until PR C (otherwise the veto cannot be proved through a handler).
- **Q5.** Operations page location (plugin Dashboard extension or Super Admin section) is **deferred** to its UI PR; no decision needed now.

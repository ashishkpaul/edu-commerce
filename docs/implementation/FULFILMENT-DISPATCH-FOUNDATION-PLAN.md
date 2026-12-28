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

**Tests (completion evidence): four checks, reusing what exists**

PR A changes no behaviour, so its evidence is deliberately small. It adds two specs and reuses the rest; it adds no new seller, stock or payment scenario.

| # | Check | New or reused |
|---|---|---|
| A1 | **Registration regression.** The existing `fulfilment-regression.e2e.spec.ts` (B4, manual path, roll-up, two sellers, permissions) runs with `FulfilmentDispatchPlugin` registered (dispatch off) through `createMarketplaceE2eConfig(..., extraPlugins)`, under both ID strategies, and passes unchanged. If the spec cannot take an extra plugin without edits, the only change is a one-line harness option, not new assertions. | **Reused** (B4); at most a harness option |
| A2 | **Import boundaries (ADR-020).** One default-suite architecture spec that scans source: `seller-marketplace` imports nothing from `fulfilment-dispatch`; `fulfilment-contracts` imports neither plugin; `fulfilment-dispatch` does not read seller tables. | **New** |
| A3 | **Migration.** A PostgreSQL integration spec runs the real migration chain on an empty database and on a populated one (existing seller, Channel and order rows) and checks `DispatchZoneConfig` exists with `enabled` defaulting to `false`. Gated on `DISPATCH_TEST_PG_ADMIN_URL` (see below). | **New** |
| A4 | **Build and types.** Server build and `tsc` for the main and test configs (the two known test-config errors stay the only ones). | **Reused** (existing scripts) |

The existing default suite and e2e baseline must stay green, but they are the regression net, not part of the new evidence. Stock and D3 proofs (`stock-rollback.e2e.spec.ts` B2, `stock-aggregate-cancel-baseline.e2e.spec.ts`, `stock-option-a-proof.e2e.spec.ts`) are **not** part of PR A or PR B (see section 3.3).

**The PostgreSQL migration-test variable (stated explicitly, not a wildcard).** The repository has two existing conventions: `E2E_PG_ADMIN_URL` (e2e harness, throwaway `e2e_<file>` databases) and one variable per plugin for migration integration specs (`BBB_TEST_PG_ADMIN_URL`, `REVIEWS_TEST_PG_ADMIN_URL`, both named in `AGENTS.md`). PR A follows the per-plugin convention: **`DISPATCH_TEST_PG_ADMIN_URL`**, a role that can create databases, read only by the new spec. PR A adds it to the testing paragraph of `AGENTS.md` next to the other two and to the spec's header comment. It is a test-only variable, so it is not added to `environment.d.ts`, `vendure-config.ts` or the RUNBOOK (those are for runtime variables). When it is not set the spec is skipped and the PR description must report the skip as a skip, not as a pass; the author reports the run with the variable set, and the owner decides whether that is enough evidence. (Alternative if the owner prefers fewer variables: reuse `E2E_PG_ADMIN_URL`; I recommend the plugin-specific one for consistency with BBB and Reviews.)

## 3. PR B: Fulfillment safety (veto wired to persisted status)

Purpose: prove the veto and worker marker through a **registered handler** on Vendure 3.9.0 and tie them to a persisted dispatch status.

- Fulfillment custom field `dispatchStatus` (nullable string; ADR-020 section 1). `deliveryEvidence` waits for the evidence PR. Not public in the Shop API; read-only in the Admin API. Migration generated, not hand-written.
- `local-hub` `FulfillmentHandler` registered by the plugin. Its `onFulfillmentTransition` calls `evaluateProviderTransition` with the persisted `dispatchStatus` and `data.ctx`.
- **Exposure guard (important):** once the handler exists, sellers can see it in the available handlers. Until PR C, its `createFulfillment` refuses unless the Channel's zone is enabled; PR B never enables a zone. The only way the veto is exercised on a real Fulfillment is a test-only path (a test plugin or fixture override in the e2e harness, never in production code).
- `createSystemWorkerContext()` stays an internal factory: not exported from `index.ts`, not callable from any resolver, never fed from job data. A spec asserts it is not in the plugin's public exports.
- No worker, no job, no `DispatchRequest`, no provider calls, no events consumed.

### 3.1 The `dispatchStatus` contract (PR B)

Values (ADR-017 sections 2, 4 and 8 item 8): `QUEUED`, `ACCEPTED`, `FAILED`, `CANCEL_REQUESTED`. PR B defines them as one exported union plus a runtime guard `isKnownDispatchStatus`. The field is nullable; **null never means "not provider-managed".** Whether a Fulfillment is provider-managed is decided by its handler code (`local-hub`), so a `local-hub` Fulfillment with a null status is an error state, not an exemption.

Rules for a person (seller or administrator), applied only to `local-hub` Fulfillments, fail closed:

| From to | `QUEUED` | `ACCEPTED` | `CANCEL_REQUESTED` | `FAILED` | null, unknown value, or status inconsistent with the Fulfillment state |
|---|---|---|---|---|---|
| `Created -> Pending` | allowed | allowed | allowed | allowed | allowed (runs in the seller's request, before any status exists) |
| `Pending -> Cancelled` | **allowed** (ADR-017 section 8 item 8: queued job dropped in PR C) | vetoed with "request cancellation" message | vetoed (waiting for provider acknowledgement; only the worker cancels) | vetoed (operations decide; see Q6) | vetoed |
| `Pending -> Shipped`, `Pending -> Delivered`, `Shipped -> Delivered` | vetoed | vetoed | vetoed | vetoed | vetoed |
| `Shipped -> Cancelled`, `Delivered -> Cancelled` | vetoed | vetoed | vetoed | vetoed | vetoed |

The system worker (marker) is allowed every transition; it decides which it performs. In PR B it is only exercised in tests. An "inconsistent" status means a status that cannot exist for the Fulfillment's current state (for example `QUEUED` on a `Shipped` Fulfillment); the veto reads the persisted status and the transition's `from` state and refuses to rely on a status it cannot explain. The existing helper takes `dispatchStatus` as a free string, so PR B tightens it to the union and adds unit cases for unknown and inconsistent values. The seller's `CANCEL_REQUESTED` action (a mutation) and the worker's acknowledgement path belong to PR C, not B; B only has to refuse correctly when the status is already `CANCEL_REQUESTED`.

### 3.2 How the tests exercise the real handler without a production bypass

The test must run the **registered** `local-hub` handler's `onFulfillmentTransition` (which calls `evaluateProviderTransition`), not the helper directly.

- A harness-only plugin, `src/test-harness/dispatch-test-lane.plugin.ts`, in the same style as the existing `failure-injection.plugin.ts`, is added to the e2e config through `extraPlugins`. It finds the registered `local-hub` handler in `config.shippingOptions.fulfillmentHandlers` and replaces **only its `createFulfillment`** with one that creates the Fulfillment and then sets a chosen `dispatchStatus` through `TransactionalConnection` inside the plugin (a service-level fixture, never SQL). The handler's `onFulfillmentTransition` is left exactly as the plugin registered it.
- Production has no switch: `FulfilmentDispatchPlugin.init()` takes no gate option, and its real `createFulfillment` always refuses in PR B. `vendure-config.ts` registers only `FulfilmentDispatchPlugin`.
- A default-suite spec fails if any file outside `src/test-harness` and `*.spec.ts` imports from `src/test-harness`, and if `vendure-config.ts` references the test plugin or sets a status.
- Seller and administrator contexts come from real logins in the e2e harness; the ordinary internal context and the job-rebuilt context are produced as in the 26 Dec scratch proof; the trusted worker context comes from `createSystemWorkerContext()` imported by the spec (the spec is the only non-plugin importer, asserted by the export-surface test).
- One extra test proves the seam is not live in production configuration: with only `FulfilmentDispatchPlugin` registered (no test plugin), creating a `local-hub` Fulfillment as seller and as administrator is refused and creates nothing.

### 3.3 PR B tests: reused, new, and kept out

**Reused unchanged**
- `fulfilment-regression.e2e.spec.ts` (B4) with the real plugin registered, which now also has the `local-hub` handler: the `manual-fulfillment` path and B4.5 (the "before" baseline that `Shipped`/`Delivered` can be cancelled under the default process) must still pass for `manual-fulfillment`.
- Unit specs `worker-context.spec.ts` and `provider-transition-veto.spec.ts`, extended only for the tightened status union (unknown and inconsistent values).
- A3's migration spec, extended for the `dispatchStatus` column (empty and populated database).

**New (real Vendure 3.9.0 server, both ID strategies; each runs through the registered handler, section 3.2)**
1. Seller context: the table in section 3.1 for every status value, including `CANCEL_REQUESTED`, `FAILED`, null, an unknown string and an inconsistent status. `Created -> Pending` is allowed; `Pending -> Shipped`, `Shipped -> Delivered` and both `Cancelled` moves from `Shipped`/`Delivered` are refused; `Pending -> Cancelled` is allowed only for `QUEUED`, refused for `ACCEPTED` with the cancel-request message.
2. Administrator context: same results as seller (not a bypass).
3. Ordinary internal context with no user, and a context rebuilt from `serialize()`/`deserialize()`: refused (fail closed).
4. Trusted worker context (and its `copy()` inside a transaction): allowed.
5. `manual-fulfillment` Fulfillments unchanged for every context above.
6. Production-only registration refuses `local-hub` creation as seller and administrator and creates nothing (the seam is not live in production configuration).
7. Export-surface spec: `createSystemWorkerContext` is not exported from the plugin `index.ts`; the test-harness import guard (section 3.2).

**Why the test lane is a harness wrapper and not an "enabled test zone".** A reviewer suggestion was to enable a test zone and create a real Fulfillment through the registered handler. That is the right shape for PR C, when a zone has dispatch behind it. In PR B it would need a production code path that accepts creation for an enabled zone, and with no `DispatchRequest`, no worker and no provider that path would let a seller create a provider Fulfillment that nothing ever dispatches, which is the exposure the plan is built to avoid. The harness wrapper replaces only `createFulfillment` in test configuration and keeps the real `onFulfillmentTransition`, so the veto under test is production code and production has no bypass. This choice is listed as owner question Q7.

**Kept out of A and B on purpose.** Stock and aggregate-cancel proofs (`stock-rollback.e2e.spec.ts`, `stock-aggregate-cancel-baseline.e2e.spec.ts`, `stock-option-a-proof.e2e.spec.ts`, and the D3 cases) belong to the stock-integrity workstream, whose D3 policy the owner has not yet approved. PR B's only stock-related statement is that `local-hub` creation is refused, so nothing allocates, deducts or releases stock; the existing B2 baselines are run as part of the regression net, not extended. No refund, gateway or payment test is in scope.

## 4. After B (not part of this plan)
PR C (`DispatchRequest`, idempotent job, provider interface, retries, kill switch, test provider only), PR D (signed inbox; needs the driver contract), PR E (evidence, handover code, operations). Each needs its own plan and approval. Provider dispatch is never enabled in production by A or B.

## 5. Risks
| Risk | Control |
|---|---|
| A registered `local-hub` handler lets sellers create provider Fulfillments with no dispatch behind them | Creation refused until the zone is enabled (PR C), proven by PR B new test 6 |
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
- **Q6.** What happens to a dispatch that ends `FAILED` after retries: ADR-017 section 2 says an operations alert and seller notification, with the fallback in section 6, but does not say who may cancel its Fulfillment. PR B refuses people (fail closed) and leaves the resolution to PR C and the audited override.
- **Q7.** Confirm that PR B's test lane is the harness-only wrapper of `createFulfillment` (section 3.2) rather than a production-enabled test zone, which I recommend leaving to PR C.
- **Q8.** Confirm the PostgreSQL migration-test variable: new `DISPATCH_TEST_PG_ADMIN_URL` (recommended, consistent with BBB and Reviews) or reuse of `E2E_PG_ADMIN_URL`.

Note on status of Q2 to Q4: a pasted review recommended approving them, but the owner has not confirmed them in this conversation, so they stay open here. Nothing in this plan authorises code.

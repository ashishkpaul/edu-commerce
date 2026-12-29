# FulfilmentDispatchPlugin: foundation plan (PR A and PR B)

**Status:** Proposal for owner review (28 Dec 2026), **documentation only**. **No code is authorised.** [DEC-101](../governance/DECISION-REGISTER.md) says "no code authorised" and ADR-020 says nothing is built until ADR-017 Phase 10 starts. This page is the plan `AGENTS.md` requires before work on fulfilment and tenancy. The owner approved the limited A/B scope in principle and DEC-101 Amendment 1 records it (28 Dec 2026), but **coding still needs the owner's explicit approval of this amended plan**; Q2 to Q4 are still open. ADR-017 and ADR-020 keep their current status. Real Razorpay, refunds, returns, delivery fees and rider payouts are out of scope.

**Origin:** an external review (28 Dec 2026) recommended starting with a disabled-by-default plugin foundation and the Fulfillment veto. This plan checks that against the repository and splits it into reviewable steps.

## 1. Starting point (verified on `main` at `e778372`)

| Item | State |
|---|---|
| `apps/server/src/plugins/fulfilment-dispatch/` | `worker-context.ts` and `provider-transition-veto.ts` plus two unit specs (13 tests). Pure helpers, **not a Vendure plugin**, not imported anywhere, not in `vendure-config.ts`. |
| Scratch-server veto proof | Passed on Vendure 3.9.0 on 26 Dec 2026 (amendment draft section 4): worker marker survives `withTransaction`/`copy()` and not `deserialize()`; person transitions vetoed; `manual-fulfillment` unaffected. It ran on a scratch server, **not through a registered handler**. |
| `fulfilment-contracts` | Does not exist. ADR-020 proposes `apps/server/src/plugins/fulfilment-contracts/` (events and enums only). |
| Entities, migrations, env vars | None for dispatch. |
| Still gated (DEC-101, ADR-017 open gates) | Driver repository acceptance (ADR-001 in `saa9vi-driver-platform`, the active driver-platform repository; it replaces the earlier ADR-012 gate raised against the reference repository `driver-micro-services`; see the roadmap section 4), final service-to-service API and event envelope, return workflow, Legal retention and consent, pilot pincode/seller/rider decisions, geocoding terms. None of these is needed for PR A or B; all stay closed. |

## 2. PR A: plugin foundation (disabled, no behaviour change)

Purpose: close ADR-020 gate "registering with all zones disabled has no effect" for the plugin shell, and fix names and boundaries.

- `fulfilment-dispatch/fulfilment-dispatch.plugin.ts`: `@VendurePlugin` with `FulfilmentDispatchPlugin.init(options)`. Options are passed in code; **no `process.env` in plugin runtime code**. Default `enabled: false`.
- `fulfilment-dispatch/index.ts`, `constants.ts`, `types.ts` following `customer-avatar`'s layout.
- `fulfilment-contracts/` (new, dependency-free): enums `DeliveryEvidenceLevel`, `FailureAttribution` and the delivery-outcome event class named in ADR-020 section 3. Nothing imports it yet except the plugin.
- Entities: **`DispatchZoneConfig` only** (ADR-017 section 8; `enabled` default `false`). `DispatchRequest`, inbox, handover code and drop pin come with later PRs, so PR A's migration stays small. Tables exist whether or not dispatch is on (ADR-020 section 1).
- Registration in `vendure-config.ts` with dispatch off. **No new environment variable** (nothing to mis-set); if a global switch is needed later (PR C) its variable goes in `environment.d.ts`, `vendure-config.ts` and `docs/ops/RUNBOOK.md` together.
- Migration generated with `npx vendure migrate -g dispatch-zone-config`; never hand-edited, no `synchronize`.

**Tests (completion evidence): four checks**

PR A adds no dispatch behaviour. Its tests establish that registering the disabled plugin is inert, that the module boundaries hold, and that the schema migration is safe. Reuse existing regression coverage rather than adding new seller, stock or payment scenarios.

| # | Check | Required evidence |
|---|---|---|
| A1 | **Disabled-registration regression.** Run the existing `fulfilment-regression.e2e.spec.ts` (B4) with `FulfilmentDispatchPlugin` registered and dispatch disabled, using `createMarketplaceE2eConfig(..., extraPlugins)`. Run under both supported ID strategies. The existing B4 assertions must pass unchanged. If needed, make only the minimal harness change required to pass `extraPlugins`; do not duplicate or broaden B4 assertions. | Existing B4 suite reused; at most a harness option change. |
| A2 | **Import boundaries.** Add one default-suite architecture spec proving: `seller-marketplace` does not import `fulfilment-dispatch`; `fulfilment-contracts` imports neither plugin; and `fulfilment-dispatch` does not import or query seller-owned tables. | One new spec. |
| A3 | **PostgreSQL migration.** Add one integration spec that applies the real migration chain against both an empty database and a populated database containing existing seller, Channel and Order rows. Verify the `DispatchZoneConfig` table exists and its `enabled` column defaults to `false`. | One new PostgreSQL spec; no hand-written migration or schema synchronization. |
| A4 | **Build and types.** Run the existing server build and TypeScript checks for the main and test configurations. The two already-known test-configuration errors must remain the only known errors; report them explicitly rather than treating them as newly passing. | Existing scripts reused. |

The normal default suite and e2e baseline remain required regression checks, but are not additional feature scenarios. Do not add stock, aggregate-cancellation, payment or D3 assertions to PR A.

**PostgreSQL migration-test variable.** Use the explicit, plugin-specific `DISPATCH_TEST_PG_ADMIN_URL`, following the existing `BBB_TEST_PG_ADMIN_URL` and `REVIEWS_TEST_PG_ADMIN_URL` convention. Add it to the PostgreSQL testing instructions in `AGENTS.md` and to the new spec's header comment. It is test-only: do not add it to `environment.d.ts`, `vendure-config.ts` or the runtime RUNBOOK. If it is unset, the migration spec is skipped; report that as **SKIPPED**, never as passed. The author must also report a run with the variable set. Reusing `E2E_PG_ADMIN_URL` remains the alternative owner decision in Q8.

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

### 3.2 Test lane: exercise the registered handler without a production bypass

The purpose of this lane is to test the production `local-hub` handler's real `onFulfillmentTransition` callback and veto. It must not replace or mock the transition callback.

- Add a harness-only plugin, `src/test-harness/dispatch-test-lane.plugin.ts`, following the existing `failure-injection.plugin.ts` pattern. Register it only through the e2e harness's `extraPlugins`.
- In test configuration, locate the registered `local-hub` handler and replace **only** its `createFulfillment` function. The replacement creates a real Fulfillment and sets the requested `dispatchStatus` through `TransactionalConnection` in a service-level fixture; it must not use direct SQL.
- Leave the registered handler's `onFulfillmentTransition` untouched. All transition assertions must pass through Vendure's real transition pipeline and the production veto implementation.
- The harness wrapper is not available in production. `FulfilmentDispatchPlugin.init()` has no test-gate option; `vendure-config.ts` registers only the production plugin. The production `createFulfillment` continues to refuse `local-hub` creation until PR C enables a functioning dispatch path.
- Add a default-suite architecture spec that fails if production source imports `src/test-harness`, or if `vendure-config.ts` references the test plugin or assigns a test dispatch status. The test plugin must not be exported from production plugin barrels.
- Use real seller and administrator logins from the e2e harness. Build ordinary internal and deserialized contexts using the existing context utilities / scratch-proof approach. Obtain the trusted worker context through the private factory in the focused test; assert that the factory is not exported from the plugin's public `index.ts`.
- Add a production-configuration check with no test plugin: seller and administrator attempts to create a `local-hub` Fulfillment are refused and create no Fulfillment.
- Run the real-server cases under both supported ID strategies. Keep test-only fixture setup isolated from production configuration and production source imports.

Do not enable a test Dispatch Zone in PR B. Without a worker or provider behind it, that would permit seller-created provider Fulfillments that cannot be dispatched. An enabled-zone creation path belongs to PR C, where dispatch work exists.

### 3.3 PR B tests: reuse, additions and exclusions

**Reused regression coverage**

| Existing test | PR B use |
|---|---|
| `fulfilment-regression.e2e.spec.ts` (B4) | Run with the real plugin registered. Preserve the existing `manual-fulfillment` lifecycle, seller-order roll-up, two-seller behaviour and permission assertions unchanged. In particular, B4.5 remains the control proving that the dispatch veto does not alter cancellation behaviour for `manual-fulfillment`. |
| `worker-context.spec.ts` | Retain the existing worker-marker and context-copy coverage; extend the existing spec only where needed for the current worker-context contract. |
| `provider-transition-veto.spec.ts` | Retain the existing pure-helper coverage and extend it for the tightened status union, unknown values and inconsistent status/state combinations. The helper spec supplements, but does not replace, the registered-handler e2e tests below. |
| PR A migration spec | Extend the same PostgreSQL spec to verify the nullable `dispatchStatus` column and its migration on both empty and populated databases. Do not create a second migration-test harness. |

**New registered-handler tests**

Add focused status-matrix and context coverage only. Run the relevant real-server cases under both ID strategies and route transition assertions through the registered `local-hub` handler using the section 3.2 test lane.

1. **Person-context status matrix (seller and administrator).** Verify the transition table in section 3.1 for each applicable status: `QUEUED`, `ACCEPTED`, `CANCEL_REQUESTED`, `FAILED`, `null`, an unknown value and a known-but-inconsistent status. Both seller and administrator must receive the same decision; administrator context is not a bypass. Cover:
   - `Created -> Pending` remains allowed before a dispatch status exists.
   - `Pending -> Cancelled` is allowed only for `QUEUED`; it is refused for `ACCEPTED` with the request-cancellation message and refused for `CANCEL_REQUESTED`, `FAILED`, null, unknown or inconsistent status.
   - Provider-managed shipment transitions (`Pending -> Shipped`, `Pending -> Delivered`, `Shipped -> Delivered`) are refused for people.
   - Cancellation from `Shipped` or `Delivered` is refused for people, regardless of status.
2. **Untrusted and reconstructed contexts.** Verify that an ordinary internal context with no user and a context reconstructed through `serialize()`/`deserialize()` are refused (fail closed) for provider-managed transitions.
3. **Trusted worker context.** Verify that the trusted worker context is allowed through the veto, including its `copy()` inside a transaction. This proves the worker marker survives the supported transaction/copy path; do not infer trust from job data or deserialization.
4. **Manual-handler isolation.** Reuse B4's existing `manual-fulfillment` assertions; do not add a duplicate matrix for the manual handler. Its transitions remain unchanged for the contexts already covered by B4.
5. **Production creation guard.** With only `FulfilmentDispatchPlugin` registered and no harness plugin, verify seller and administrator creation attempts for `local-hub` are refused and create no Fulfillment.
6. **Test-boundary and export checks.** The default-suite architecture spec verifies no production import of `src/test-harness`, no test-plugin registration in `vendure-config.ts`, and no public export of `createSystemWorkerContext`.

The new PR B evidence is therefore limited to the status matrix, context cases and production-configuration creation guard. Do not duplicate B4, the two existing unit specs or the migration spec.

**Explicit exclusions from PR A and PR B.** Do not add or extend stock or aggregate-cancellation tests: `stock-rollback.e2e.spec.ts` (B2), `stock-aggregate-cancel-baseline.e2e.spec.ts`, `stock-option-a-proof.e2e.spec.ts`), or the D3 cases. They belong to the separate stock-integrity workstream and remain outside this dispatch plan. The B2 baseline may continue to run as part of the repository's ordinary regression suite, but it is not dispatch acceptance evidence and must not be modified by PR A or B. No refund, gateway, payment, return or rider-payout tests are in scope.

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
- **Q1. Approved in principle by the owner, 28 Dec 2026, conditional.** PR A and PR B as code work, limited to the disabled foundation and the veto, with provider execution, enabled zones and production activation excluded. [DEC-101 Amendment 1](../governance/DECISION-REGISTER.md) records this. It is **not** permission to start coding: the owner must still approve this amended plan explicitly. ADR-017 and ADR-020 are unchanged.
- **Q2. Approved by the owner, 29 Dec 2026.** Names and paths: `fulfilment-dispatch/` and `fulfilment-contracts/` under `apps/server/src/plugins/`.
- **Q3. Approved by the owner, 29 Dec 2026.** No global environment variable in PR A and B (dispatch off by construction).
- **Q4. Approved by the owner, 29 Dec 2026.** The `local-hub` handler is registered in PR B with creation refused until PR C (otherwise the veto cannot be proved through a handler).
- **Q5. Approved by the owner, 29 Dec 2026: deferred.** The operations page (location: plugin Dashboard extension or Super Admin section) is decided in its own UI PR, which the owner placed at PR E.
- **Q6. Approved by the owner, 28 Dec 2026.** A dispatch that ends `FAILED` is resolved only by an **audited operator action**; sellers and ordinary administrators cannot cancel it. PR B refuses people on `FAILED` (fail closed) and builds no operator action; that action belongs to a later PR together with the audited override.
- **Q7. Accepted by the owner, 28 Dec 2026.** PR B's test lane is the harness-only wrapper of `createFulfillment` (section 3.2) rather than a production-enabled test zone, which is left to PR C. This approves the test design only; it authorises no code.
- **Q8. Accepted by the owner, 28 Dec 2026.** The PostgreSQL migration-test variable is the new `DISPATCH_TEST_PG_ADMIN_URL` (consistent with BBB and Reviews), not `E2E_PG_ADMIN_URL`. This authorises no code.

**Sequencing rules (owner, 29 Dec 2026).** PR A and PR B are authorised **independently**: approval of PR A does not imply approval of PR B, and PR A must be completed and reviewed before PR B can be authorised. PR C is a separate later stage with its own approval and release gates. Documentation approval does not authorise implementation, and successful implementation does not authorise production activation. Q1's conditional approval is unchanged, and the Q6 audited operator-only rule is unchanged; the additional condition (no direct Fulfillment transition without verified provider evidence or a documented manual-delivery process) was proposed in a review and is **not** recorded as an owner decision until the owner confirms it.

No planning question is open: Q1 to Q8 are approved (Q1 conditionally). **Q1 stays conditional:** PR A and PR B coding is blocked until the owner explicitly approves this amended plan. Nothing in this plan authorises code, provider execution, enabled zones or production activation.

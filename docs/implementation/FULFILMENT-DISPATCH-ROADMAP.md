# Fulfilment dispatch: delivery roadmap (PR A to PR D, driver repository, pilot gates)

**Status:** Roadmap of 29 Dec 2026, status column refreshed 2 Jan 2027 (PR A, B, C1, C2a and the zone and enrolment API are merged; #128 and #129 also merged). **Documentation only.** This roadmap **authorises no code**. Each step below needs its own plan and the owner's explicit approval before coding starts. It does not authorise payment implementation, Finance or Legal approvals, or any production release.

**Purpose:** one page that shows the order of work, what each step proves, and what stays gated, so reviews of individual PRs can be judged against the same finish line. It sits on top of [ADR-017](../adr/ADR-017-automated-fulfilment-integration.md), [ADR-020](../adr/ADR-020-fulfilment-dispatch-plugin.md), [DEC-101](../governance/DECISION-REGISTER.md) (with Amendment 1), the [foundation plan](FULFILMENT-DISPATCH-FOUNDATION-PLAN.md) and the [driver-service contract amendment](DRIVER-SERVICE-CONTRACT-AMENDMENT.md). If this page disagrees with one of them, the ADR or decision register wins and this page is corrected.

## 1. Completion criterion for the Saa9vi side (vertical slice)

The dispatch work on the Saa9vi side is "done" for engineering purposes when all eight statements hold **in a test environment**:

1. An order in an enabled, Channel-owned zone creates a `local-hub` Fulfillment.
2. Saa9vi persists a `DispatchRequest` and queues a durable job.
3. The worker sends **one** idempotent, signed request to a **fake driver server** (the same pattern as `fake-bbb-server.ts` for BigBlueButton).
4. The fake accepts the request and returns a signed event.
5. Saa9vi validates and persists the event **before** applying the authorised Fulfillment transition.
6. A valid delivered event moves the Fulfillment to Delivered and the order rolls up.
7. Duplicate, invalid, replayed and out-of-order events do not corrupt state.
8. `FAILED` and `CANCEL_REQUESTED` follow the approved rules (DEC-101 Amendment 1: a failed dispatch is resolved only by an audited operator action).

**What this does and does not prove.** The fake driver must exercise the same signed-request and event-validation boundaries as the real contract (signature over `timestamp + "." + raw body`, timestamp window, `dispatchRequestId` idempotency, unique event id, versioned envelope). It then proves **Saa9vi's side only**. It does **not** prove interoperability with the real driver service. That needs the driver repository work in section 4 and a joint test.

## 2. Sequence

| Step | Scope | Proves | Status |
|---|---|---|---|
| **PR A** | Plugin shell (`enabled: false`), `fulfilment-contracts`, `DispatchZoneConfig` table and migration, boundary and migration tests | Registering the disabled plugin changes nothing; module boundaries hold; the migration is safe on populated data | **Merged** (#114, 29 Dec 2026) |
| **PR B** | Registered `local-hub` handler, Fulfillment veto wired to a persisted `dispatchStatus`, worker marker, harness-only test lane | People cannot move a dispatched Fulfillment by hand; no production bypass; `local-hub` creation refused until PR C | **Merged** (#119) |
| **PR C1** | Provider contracts, signing, client and the fake driver server | Criterion items 3 and 4 against a fake | **Merged** (#122) |
| **PR C2a** | `DispatchRequest`, seller enrolment and audit tables, eligibility service, ShippingMethod mapping guard, create-time dispatch request with no sending | Criterion items 1 and 2 | **Merged** (#123) |
| **PR C2b** | Queue, worker, claim, recovery task, provider wiring, env vars (`DISPATCH_ENABLED`, `DISPATCH_LOCAL_HUB_*`), sending to the fake driver, retries, FAILED with an event | Criterion items 3 and 4 end to end | **Not approved, and blocked** until the Stage 0 contract freeze. Signing details and handover-verifier derivation were decided on 2 Jan 2027 (DEC-117). Still open: Partner #1 OTP ownership, driver-repository ADR-001 ratification, the outbound and inbound env var names, and the owner's approval of the C2b plan. The builder notes are in [the alignment page](DISPATCH-DRIVER-CONTRACT-ALIGNMENT.md) section 8.3 |
| **Operator and seller zone and enrolment API** | GraphQL to enable zones and enrol sellers, with audit; closes the first-write enrolment race | Zones and sellers can be enabled without the database | **Merged** (#130, 2 Jan 2027; plan approved as DEC-115). See [the plan](DISPATCH-ZONE-ENROLMENT-API-PLAN.md). Its plan (#129) and the related hygiene changes (#128: OTP concurrency spec on a throwaway database, fresh-database runbook section) are also merged |
| **PR D** | Signed inbound events: inbox table, signature and replay checks, event-to-transition mapping, duplicate and out-of-order handling, FAILED and CANCEL_REQUESTED rules | Criterion items 5 to 8 | Needs the event contract from section 4; own plan and approval |
| **PR E** (later) | Evidence levels in review eligibility, handover code, operator screens and the audited operator action for FAILED | Operating the pilot | Operations UI deferred to PR E (owner decision 29 Dec 2026); proposed Dashboard scope in section 4.1 |

**Reminder for PR C2b and PR D (Vendure `JobQueue`):** job data holds IDs or `ctx.serialize()`. `RequestContext.serialize()` does **not** carry the system-worker marker that the PR B Fulfillment veto recognises. Job code must rebuild the `RequestContext` and then attach the worker marker itself, and must never expect the marker to survive serialisation. Add a test that a rebuilt context without the marker is still vetoed.

Rules already decided and not reopened here: PR A and PR B are authorised independently; PR A is completed and reviewed before PR B can be authorised; PR C comes later; no global environment variable in PR A or PR B; production behaviour is unchanged until each step is approved.

## 3. Test shape per step (summary)

Each step brings its own focused evidence instead of repeating earlier ones.

- **PR A:** disabled-registration regression, import boundaries, PostgreSQL migration (empty and populated), build and type checks.
- **PR B:** veto behaviour for people and for the worker, persisted-status rules, `local-hub` registration with creation refused, existing manual fulfilment regression.
- **PR C:** idempotent outbound (one request per `dispatchRequestId` across retries and worker restarts), signature correctness, kill switch, fake driver acceptance.
- **PR D:** valid, duplicate, replayed, invalid-signature, stale-timestamp and out-of-order events; transitions applied only after the event is persisted; delivered roll-up.
- **Across all steps:** CI runs typecheck, default tests and `build:server` only, so the PostgreSQL migration, race and e2e evidence stays author-run and listed in each PR. PostgreSQL-gated specs are reported as skipped when their variable is unset.

## 4. Driver repository workstream (parallel, outside this repository)

Nothing here can be changed from this repository. It runs in `ashishkpaul/saa9vi-driver-platform` under that repository's own review. That is the active driver-platform repository. `driver-micro-services` was used as read-only reference and as the target of a proposed ADR-012 profile (driver PR #1, open, never accepted); its ADR-001 counterpart in the active repository calls it reference-only. Earlier Saa9vi documents that name `driver-micro-services` and its ADR-012 are corrected by the update note in the [contract amendment](DRIVER-SERVICE-CONTRACT-AMENDMENT.md).

**State found by a read-only review on 29 Dec 2026 (commit `2624f96`; nothing was run or changed there).** A modular monolith: Express API plus separate worker, PostgreSQL with Drizzle, Firebase authentication, an operations console, a rider PWA, a transactional outbox with quarantine and reconciliation, and a fake Saa9vi Shipping adapter, with a CI workflow. Its own documents say ADR-001 is Proposed, the contract is "pending freeze" and live integration is disabled. Its operational zones are deliberately separate from Saa9vi's commercial `DispatchZoneConfig`: Saa9vi decides commercial eligibility, the driver platform decides operational coverage and fleet availability.

| Item | Needed for |
|---|---|
| The driver repository's owner accepts ADR-001 and the integration contract. Whether this closes the earlier "Option A" gate is for the Saa9vi owner to confirm. | Any real integration |
| **Event delivery (proposed, pending owner acceptance).** Signed push of events from the driver platform's transactional outbox to a Saa9vi inbound endpoint, with bounded retries; the existing `read` operation is used for reconciliation and recovery, not as the main delivery path. This matches the direction already written in the contract amendment (outbound signed webhooks, inbox keyed by provider and event id, reconciliation as an inbox item). The driver contract today lists only create, cancel, set-handover-verifier and read, and its outbox publishes to an in-process fake adapter only, so the delivery operation and its endpoint are missing. | PR D design (decide **before** PR D is planned), real integration |
| **Failure facts, not attribution.** The driver platform reports a factual cause from an agreed list; today `DELIVERY_FAILED_V1` carries only a free-text `failureReason`. Saa9vi Shipping applies the commercial attribution policy (ADR-015 section 4, ADR-017 section 6), so an external provider cannot decide whether a seller is penalised. `FailureAttribution` in `fulfilment-contracts` is Saa9vi's own mapped event, not a driver wire field. | PR D mapping |
| Signing: key identifier header, signature encoding (hex or base64url), raw-body canonicalisation, credential scopes, rotation and revocation, replay rules (the driver's own contract lists these as pending) | PR C and PR D contract |
| **Production startup gates in the driver platform.** In production mode it should refuse to start when `INTEGRATION_HMAC_SECRET` is absent or invalid, when `ALLOW_DEMO_MODE=true`, or when Firebase or durable PostgreSQL configuration is invalid; the ephemeral HMAC key and the demo handover-verifier pepper stay confined to demo and test mode. Found today: a random per-process HMAC key is used when the secret is unset; an explicit `ALLOW_DEMO_MODE=true` overrides production mode while its `.env.example` says demo routes are hard-disabled in production and ships the value `true`; no startup refusal was found in the files read. | Any production use (independent of dispatch) |
| Handover verifier: freeze the production key-derivation and byte encoding (the current derivation is explicitly demo-only), no plaintext storage, lockout and proximity results | Pilot |
| Align the driver documents and operator UI with the Saa9vi direction already recorded for cancellation (`CANCEL_REQUESTED`, acknowledgement before Fulfillment cancellation; ADR-017 section 8): they still call it pending a formal amendment and present it as a proposed workflow. Returns stay evidence-only until ADR-011 defines the workflow. | Contract freeze |
| **Driver acceptance versus provider receipt (DEC-106).** The driver platform's event mapping currently says `DELIVERY_ASSIGNED_V1` records `dispatchStatus=ACCEPTED` (`shared/stateMachine.ts`, commit `2624f96`). Under DEC-106, `ACCEPTED` is set by the verified create response; driver assignment is separate evidence that never sets `dispatchStatus` again. Correct the mapping and give the create operation explicit "durably accepted" response semantics, in that repository. | Contract freeze, PR D mapping |
| **Cross-repository contract alignment (DEC-107, DEC-108, DEC-109).** Field-by-field comparison of the create request, `providerLane` removal, driver wire names, `maxDeliveryAttempts` ownership, unknown-field policy and the reserved `quoteRef` are in [DISPATCH-DRIVER-CONTRACT-ALIGNMENT](DISPATCH-DRIVER-CONTRACT-ALIGNMENT.md). PR C2b's request shape follows the aligned contract, so C2b stays unapproved until the owner accepts the aligned shape. | Contract freeze |
| Retention and purge implementation (Legal confirms the periods) | Pilot |

The fake driver in PR C and PR D must be updated to match the published contract. When the real contract differs from the provisional shapes in `fulfilment-contracts`, the contracts folder is corrected in a small follow-up before PR D. The driver platform may prepare its side in parallel once the contract is agreed, but must not redefine the Saa9vi contract on its own, and live integration is not enabled without the owner's explicit approval in that repository.

### 4.1 Vendure Dashboard scope (belongs to PR E; proposed, not approved)

The operations UI is deferred to PR E (owner decision, 29 Dec 2026). When PR E is planned, keep the Vendure Dashboard to the commercial control plane and do not rebuild the driver platform's console (fleet, riders, assignment, tracking, operational evidence) inside Vendure. Proposed pages:

| Page | Audience | Scope |
|---|---|---|
| Fulfilments | Seller | Dispatch status, tracking and delivery evidence for the seller's own fulfilments |
| Dispatch Zones | Super Admin | Channel-owned commercial zones, pincode allowlist and kill switch |
| Dispatch Requests | Super Admin | Requests and attempts, inbox events, audit history, failures and the audited operator resolution (a detail view, not a fourth page) |

Every page must follow Channel isolation (DEC-092), take Channel ownership from the active `RequestContext`, and never show plaintext handover codes or unmasked buyer information. Pages and permissions need success and denial tests like any other operation.

## 5. Pilot readiness gates (not engineering completion)

Finishing section 1 does **not** make the lane ready. These gates stay open and belong to people other than the coding workstream (full list in ADR-017 "Open gates"):

- Driver repository (`saa9vi-driver-platform`) acceptance of ADR-001 and the integration contract, and a joint interoperability test against the real service.
- Return workflow (ADR-011 section 8); until then `RETURNED` is evidence only.
- Legal confirmation of retention, purge and the location-capture consent wording; Finance confirmation of statutory order-record retention.
- Final pilot pincode allowlist, pilot sellers, and the riders or fleet partner.
- Geocoding provider terms (fallback only).
- Whether masked calling is required before widening the pilot.
- Money, tax and labour questions stay under ADR-018 and its sign-off pack; no charge or payout is built by this roadmap.

## 6. What this roadmap does not decide

- It does not approve PR B, PR C, PR D or PR E coding.
- It does not enable any zone, call any provider or add any environment variable.
- It does not change manual fulfilment.
- The Q6 extra condition (no direct Fulfillment transition without verified provider evidence or a documented manual-delivery process) is only a proposed safeguard and is not an owner decision.

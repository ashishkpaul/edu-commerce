# ADR-020 — Plugin Ownership for Automated Fulfilment: `FulfilmentDispatchPlugin`

**Status:** Accepted (direction); nothing is built until ADR-017 Phase 10 starts  
**Date:** 11 December 2026  
**Owners:** Architecture / Engineering  
**Releases:** 1.1+ (with ADR-017)  
**Amends:** [ARCHITECTURE.md](../architecture/ARCHITECTURE.md) §4 (adds a plugin to the target layout; §14 rule 2 requires an ADR for this)  
**Extends:** [ADR-017](ADR-017-automated-fulfilment-integration.md) (which defines the behaviour but never names the plugin that owns it)  
**Related:** [ADR-001](ADR-001-seller-channel-tenancy.md), [ADR-015](ADR-015-seller-compliance-and-operational-standards.md), [ADR-019](ADR-019-production-runtime-infrastructure.md), [ADR-024](ADR-024-saa9vi-shipping-strategy.md) (courier and aggregator adapters are future providers behind the same interface)

---

## Context

ADR-017 specifies a lot of new code: a fulfilment handler per provider, a provider interface, `DispatchRequest`, a signed inbound inbox with a public endpoint, a worker that is the only caller of Fulfillment transitions on provider lanes, delivery evidence, the handover code, the buyer drop pin, per-zone configuration, a reconciliation task and an operations page. It does not say **which plugin** owns this.

The obvious home, `SellerMarketplacePlugin`, is already the largest plugin in the repository. Its implemented part is about 7.1 thousand lines of TypeScript across 53 files, excluding tests (onboarding, applications, enquiries, listing rules, the Dashboard pages), and the accepted ADRs add much more to it: categories (ADR-012), physical goods (ADR-011), marketplace checkout (ADR-013), tax profile, pincode reach and reliability metrics (ADR-015), and the delivery promise (ADR-016). Adding provider integrations and a public webhook endpoint to the same plugin would put very different kinds of code together.

The architecture rules that apply (ARCHITECTURE §4): plugins communicate through DTOs and domain events, no plugin writes another plugin's tables, and dependencies are acyclic.

### What differs about dispatch code

| Property | Seller marketplace code | Dispatch code |
|---|---|---|
| Who calls it | Sellers and buyers through the Shop and Admin APIs | Also an external system, through a signed public endpoint |
| Secrets | Seller-facing tokens | Provider signing secrets and keys |
| Failure impact | One seller or order | Every in-flight delivery in a zone |
| Rollout | By release | By zone, behind a kill switch (ADR-017 §8) |
| Dependencies | Vendure only | Provider clients, geocoding, later courier SDKs |
| Change rate | Follows seller features | Follows provider contracts |

---

## Decision

### 1. A new plugin, `FulfilmentDispatchPlugin`, owns dispatch

It owns, and only it writes:

- the provider interface and registry, and each provider's `FulfillmentHandler` (`local-hub` first; `manual` stays Vendure's native `manual-fulfillment`);
- `DispatchRequest`, the inbound event inbox and its public, signed, idempotent endpoint;
- the worker that is the only caller of `transitionFulfillmentToState` on provider lanes, and the `onFulfillmentTransition` veto that closes manual `Shipped` and `Delivered` there;
- `DeliveryHandoverCode`, `DeliveryDropPin`, `DispatchZoneConfig` (ADR-017 §8);
- the Fulfillment custom fields `dispatchStatus` and `deliveryEvidence`;
- the reconciliation task (ADR-019 §1.6) and the operations Dashboard page (zone settings, quarantined events, kill switch).

It is registered with its tables always present, so database migrations do not depend on a feature flag. Dispatch is switched on per zone with `DispatchZoneConfig.enabled` plus one global flag.

### 2. What stays in `SellerMarketplacePlugin`

Seller-owned data and rules stay with the seller:

- `SellerPickupProfile` (seller data, and the source of `shipFromPostalCode` used by ADR-011 readiness) and the seller's GPS capture screen;
- `PincodeRegion`, service areas, the tax profile, reliability events and metrics (ADR-015);
- the delivery estimate calculator and the binding promise (ADR-016).

### 3. Dependencies, acyclic

```
FulfilmentDispatchPlugin ──reads──► SellerMarketplacePlugin   (pickup profile, pincodes, service areas)
        │                                   ▲
        │ publishes events                  │ subscribes (reliability, readiness)
        ▼                                   │
   fulfilment-contracts  ◄──────────────────┘   (event classes and enums only, no imports of either plugin)
        ▲
        │ subscribes (review eligibility)
ReviewsPlugin
```

- `fulfilment-contracts` is a small folder with no dependencies: the event classes (for example a delivery-outcome event carrying evidence level and failure attribution) and the enums `DeliveryEvidenceLevel` and `FailureAttribution`. Both sides import it; neither imports the other. This keeps `SellerMarketplacePlugin` free of any import from the dispatch plugin, so ADR-015's rule that provider failures do not count against a seller is enforced by data carried in the event, not by shared code.
- `ReviewsPlugin` decides review eligibility (ADR-004, with the ADR-017 §5 minimum) from the same event, not by reading Dispatch's tables.
- The dispatch plugin reads seller data through `SellerMarketplacePlugin` services, never by touching its tables.
- The driver service is an external delivery-facts provider only: it has no Vendure credentials, API access or Fulfillment authority. The Saa9vi dispatch worker independently verifies its signed events and owns Saa9vi Fulfillment transitions (ADR-017 §4 and the approved Saa9vi profile in the [contract amendment draft](../implementation/DRIVER-SERVICE-CONTRACT-AMENDMENT.md)).

### 4. Money stays out

Delivery fees, netting and rider or partner payouts are decided by ADR-018 and its sign-off pack. This ADR reserves no code for them. If ADR-018 is approved, the fee netting rides on the `PortalServicesPlugin` mechanism (ADR-014) and the rider ledger stays in the delivery system; the dispatch plugin only supplies the verified-delivery events they depend on.

### 5. Providers are classes inside the plugin

`courier-api` and `hyperlocal-partner` become further provider classes registered through the plugin's `init()` options. A provider moves to its own plugin only if it brings a heavy dependency or a different release cadence; that would be a later ADR.

---

## Alternatives considered

- **Put it all in `SellerMarketplacePlugin`.** Rejected: that plugin is already the largest and carries six accepted ADRs of work; a public webhook endpoint with provider secrets, per-zone rollout and provider SDKs have different risk, ownership and release rhythm; a bug here would sit in the same module as seller onboarding.
- **One plugin per provider (`LocalHubPlugin`, `CourierPlugin`, …).** Rejected for now: ADR-017 puts every provider behind one interface, and the shared parts (inbox, worker, evidence, veto) would have to live somewhere anyway.
- **Put it in `PortalServicesPlugin`.** Rejected: that plugin is billing and entitlements. Delivery state is not a billing concern, and ADR-018's money questions are not decided.
- **Move Vendure Fulfillment management into `driver-micro-services`.** Rejected: the driver service reports facts only; Saa9vi independently verifies events and owns its Fulfillment state. The driver repository must formally accept the Saa9vi-specific ADR-012 profile before this integration is implemented.
- **Let the plugins import each other's event classes directly.** Rejected: it makes a cycle between the dispatch and seller plugins the first time a reliability event flows back, which ARCHITECTURE §4 forbids.

---

## Consequences

- The target layout becomes six plugins, with one further repository plugin outside it (`CustomerAvatarPlugin`; `MixedFulfillmentPlugin` was deleted on 12 Dec 2026, DEC-064): see [PLUGIN-ROADMAP.md](../implementation/PLUGIN-ROADMAP.md).
- ARCHITECTURE §4 gains the plugin in the diagram and its statement of ownership; the implementation-status paragraph is brought up to date.
- ADR-017 §3 and §7 name this plugin as the owner of the new entities and endpoint.
- A `fulfilment-contracts` folder is created before the first event crosses a plugin boundary, and a lint or import rule keeps it dependency-free.
- Review of ADR-015 Task 8.4 (reliability events) is affected: it consumes the contract event for provider outcomes.

---

## Validation

- Import check: `SellerMarketplacePlugin` has no import from `FulfilmentDispatchPlugin`; `fulfilment-contracts` imports neither.
- A provider failure event does not change a seller's reliability counters; a seller-fault event does (ADR-015, ADR-017 §6).
- On a provider-managed Fulfillment a person cannot set `Shipped` or `Delivered`, nor cancel a `Shipped` or `Delivered` one, while `Created → Pending` still works in the seller's request (ADR-017 §4 item 4). The system worker is recognised by a private marker that survives `withTransaction` and `copy()` but not a job or `deserialize()`, and no seller, administrator or ordinary internal context can impersonate it (proved on a Vendure 3.9.0 scratch server on 26 Dec 2026; design, tests and results: [amendment draft](../implementation/DRIVER-SERVICE-CONTRACT-AMENDMENT.md) section 4).
- With every zone disabled, no dispatch job is created and a seller-created Fulfillment with `manual-fulfillment` behaves as before.
- With the dispatch plugin registered, a migration run on an empty database and on a populated one succeeds without any flag set.
- A review on a provider lane becomes possible only after the contract event carries `VERIFIED_HANDOVER` (or `CARRIER_REPORTED` for future courier lanes).

---

## Open gates

| Gate | Owner |
|---|---|
| Final plugin name and folder (`apps/server/src/plugins/fulfilment-dispatch/`) and the home of `fulfilment-contracts` (a shared folder under `plugins/`). *Proposed 25 Dec 2026: `apps/server/src/plugins/fulfilment-contracts/`; file names are settled in the implementation PR* | Engineering |
| Confirm that registering the plugin with all zones disabled has no effect on existing fulfilment behaviour, using the installed Vendure version. *Source re-read on Vendure 3.9.0 on 25 Dec 2026 (see ADR-017 §4 item 4); the run on a scratch server is outstanding* | Engineering |
| Whether the operations page is part of this plugin's Dashboard extension or of the platform Super Admin section (ADR-007) | Product / Engineering |

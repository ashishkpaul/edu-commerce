# Dispatch and driver-platform contract alignment

**Status:** Owner directions recorded 31 December 2026 (DEC-107, DEC-108, DEC-109). Documentation only. No code is authorised by this document, no contract is frozen, and nothing here changes `saa9vi-driver-platform`, which Saa9vi cannot change from this repository.
**Date:** 31 December 2026
**Checked against:** `edu-commerce` `main` at `41a16dc` plus open draft PR #123 (C2a); `saa9vi-driver-platform` `main` at `921ec16` (read only). A reviewer working in the driver repository's own workspace reports unpushed local changes there; this document reflects only what is on GitHub.

This page records the agreed split of responsibilities between Vendure checkout, Saa9vi Shipping (the dispatch plugin) and the Driver Platform, compares the two sides' create-request shapes, and lists what must be settled at the contract freeze. It sits beside [ADR-017](../adr/ADR-017-automated-fulfilment-integration.md), [ADR-018](../adr/ADR-018-platform-delivery-fees-and-settlement.md), [ADR-024](../adr/ADR-024-saa9vi-shipping-strategy.md) and the [dispatch roadmap](FULFILMENT-DISPATCH-ROADMAP.md).

## 1. Who owns what

| Layer | Owns | Does not own |
|---|---|---|
| **Vendure checkout** | Buyer-facing ShippingMethod, eligibility and charge (`ShippingEligibilityChecker`, `ShippingCalculator`, `ShippingLine`, Order totals) | Fleet-partner cost, rider economics, driver assignment |
| **Saa9vi Shipping** (the dispatch plugin) | Commercial eligibility (seller opt-in and approval, zone allowlist, pickup point, distance cap), which lane or provider type serves an order, the dispatch request, mapping verified facts to Vendure Fulfillment state | Which partner or driver delivers inside the local lane |
| **Driver Platform** | Fleet partners and their drivers, partner dashboards, availability, offers, assignment, tracking, evidence, the partner's own delivery records, and an operational partner rate or cost reference (information only) | Buyer charges, Vendure state, payments, and any fee, commission, payout, settlement or money movement (ADR-001 and ADR-018 keep these out of the Driver Platform) |

Saa9vi is the e-commerce operator and provides the delivery application to registered fleet partners' drivers. A fleet partner sees its own records in the application. This holds even for drivers Saa9vi itself would hire: they belong to a separate Saa9vi-owned fleet company, with an operations manager overseeing fulfilments in the Driver Platform (DEC-107).

**One request per delivery.** Saa9vi sends a single create request per delivery. Within the local lane the Driver Platform decides which fleet partner and driver take it. Saa9vi picks the lane (local hub, courier, aggregator) and never a specific partner or driver.

**No ShippingMethod per provider.** Checkout offers one Local Delivery ShippingMethod; `local-hub` is a `FulfillmentHandler`. The dispatch guard checks that the order's ShippingMethod uses that handler (PR #123).

## 2. Corrections to earlier descriptions

- The Driver Platform is **not** only a demo. It has Cloud SQL PostgreSQL persistence (Drizzle schema, two migrations, an integration repository, a PostgreSQL worker, Firebase-verified sign-in with PostgreSQL authorisation, and PostgreSQL integration tests in its CI). What remains unapproved is **production cutover** and **live Saa9vi Shipping integration**, which is disabled pending the Stage 0 contract freeze. A local demo mode still exists and is refused in production mode.
- The ADR-001 wording "provider selection belongs to Saa9vi Shipping" means selection of the **lane or provider type**. Selection of the partner and driver inside the local lane belongs to the Driver Platform (DEC-107). ADR-024 section 3.2 carries a matching note.

## 3. Create-request comparison (provisional shapes on both sides)

Driver side: `CreateDeliveryCommandSchema` in `shared/schemas.ts`. Saa9vi side: `fulfilment-contracts/dispatch-create-request.ts` (C1, provisional, unreleased).

| Driver platform field | Saa9vi C1 field | Note |
|---|---|---|
| `schemaVersion` | `contractVersion` | Name differs. DEC-109: Saa9vi adopts the driver names. |
| `dispatchRequestId` | `dispatchRequestId` | Same name. The Saa9vi value `dr_<uuid>` meets the driver's length rule. |
| `saa9viFulfillmentRef` (2 to 120 characters) | `fulfillmentId` | Name differs. A single-digit Vendure id would fail the 2-character minimum: prefix the reference (for example `FUL-7`) or relax the driver minimum at the freeze. |
| `channelId` (opaque routing context, 2 to 120 characters) | not sent | Saa9vi would send an opaque value, never seller business data. The same single-digit id problem applies, so use an opaque prefixed token. |
| `saa9viZoneId` | not sent | The zone code is held on the Saa9vi request row. |
| `pincode` (top level) | only inside `pickup` and `drop` | Derivable. |
| `providerLane` | not sent | Removed from the cross-repo contract (DEC-107). |
| `distanceKm` | computed at creation, not sent | Derivable. |
| `acceptanceWindowMinutes` (default 15, range 1 to 120) | `acceptanceWindowMinutes` | Same meaning; the driver default and range apply. |
| `constraintsNote`, `correlationId` (optional) | not sent | Optional; `correlationId` helps tracing. |
| `pickup` and `drop`: `label` (1 to 120), `phone` (6 to 24), `addressLine` (3 to 240), `pincode` (5 to 8 digits), `location {lat, lng, accuracyM?}` or null, `coordSource` | `name`, `phone`, `addressLines[]`, `pincode`, `latitude`, `longitude`, `coordSource` | Shape differs. `coordSource` values match (`BUYER_PIN`, `GEOCODED`, `MISSING`). `accuracyM` is the known `coordAccuracyM` gap. Flattening `addressLines[]` needs a defined join separator and length handling: the pickup lines include the landmark but no province, the drop lines include the province but no landmark. Phone is only stripped of spaces and punctuation on our side; the driver enforces length only, so the exact format (for example E.164) is also a freeze item. |
| (none) | `orderId`, `itemCount`, `maxDeliveryAttempts`, `requestedAt` | The driver schema is non-strict, so these are dropped silently today. |

## 4. To settle before the freeze

1. **`providerLane` removal (DEC-107).** The Driver Platform treats Saa9vi-owned drivers as a Saa9vi-owned fleet partner. Its code that branches on `LOCAL_HUB` versus `LOCAL_FLEET_PARTNER` changes accordingly, in that repository. Today `providerLane` is required both in `CreateDeliveryCommandSchema` (`shared/schemas.ts`) and as the `NOT NULL` column `deliveries.provider_lane` (`src/db/schema.ts`), so removal needs a schema change and a migration or deprecation plan there. Saa9vi keeps `local-hub` as its own handler and provider code.
2. **Naming (DEC-109).** One naming direction on the wire, with no permanent translation layer: the Driver Platform's names (`schemaVersion`, `saa9viFulfillmentRef`, flat `addressLine`, `location {lat, lng}`). Saa9vi changes the provisional C1 contract in a later approved code PR. `addressLines[]` becomes a single joined `addressLine`.
3. **`maxDeliveryAttempts` ownership.** Saa9vi sends it; the Driver Platform currently ignores it and uses its zone setting. The owner must decide which side is authoritative (a sensible rule is the lower of the two, but this is not decided).
4. **Unknown-field policy.** The driver schema silently strips unknown keys, which hides contract drift. At the freeze, document either a strict schema or an explicit versioned unknown-field rule, and add conformance fixtures shared by both repositories.
5. **Selection inside the local lane.** Today offers go to every eligible driver and the first to accept wins. There is no ranking, no use of a partner's `dailyCapacity` in selection, and offers start from an operator action rather than automatically on create (the workers expire offers and time out assignment). That may suit a one-partner pilot; several competing partners need an approved selection policy first.
6. **Two allowlists.** The Driver Platform re-checks pincode and the 7 km cap against its own zones (defense in depth). Saa9vi's commercial zone config stays authoritative; Operations must keep both in sync.
7. **Already open elsewhere:** `DELIVERY_ASSIGNED_V1` must stop mapping to `ACCEPTED` (DEC-106); signing details; retention (see the roadmap). **Cancellation:** in this repository the acknowledgement-first sequence (`CANCEL_REQUESTED`) is the owner's accepted direction and is written in ADR-017 section 8 item 8. The driver repository still labels it pending a formal amendment (`shared/stateMachine.ts`, its ADR-001), so it should keep that label until the amendment is accepted there, and its UI wording should follow once it is.
8. **Provisional builder placeholders.** The eligibility service validates against the C1 shapes with placeholder ids (`dr_validation_only`, `pending`); C2b must replace them with real ids and the DEC-109 field names. Length limits also differ in storage: Saa9vi holds `dispatchRequestId` in a 64-character column and the driver allows 120, which `dr_<uuid>` (39 characters) satisfies on both sides.

## 5. Delivery quote and buyer charge (DEC-108)

- A live checkout quote from the Driver Platform is **out of v1**. The pilot keeps one Local Delivery ShippingMethod whose price comes from a flat zone-based Vendure calculator, as ADR-018 section 3 describes; the pilot lane charges the buyer nothing until Finance approves otherwise.
- The contract reserves an optional, nullable `quoteRef` (create request and the stored shipping line) so that a later read-only quote can be added without a breaking change. It carries no meaning in v1 and must not be sent or stored until a quote contract is approved.
- A future quote would return serviceability, an estimated window and indicative provider cost, with a version, a validity period and a timeout; if it fails, that option is simply not offered. The buyer charge stays a Vendure calculator applying approved Finance policy.
- Fleet-partner cost, rider economics, platform subsidy and pilot exposure caps are not decided here. A written subsidy or cost-overrun cap needs Finance approval before any provider can charge more than the flat pilot fee. ADR-018 remains Proposed.

## 6. What this document does not do

It does not change PR #123, accept any ADR, freeze a contract, authorise PR C2b or any driver-platform integration, choose a coordinate source, or approve fees, payouts or subsidies.

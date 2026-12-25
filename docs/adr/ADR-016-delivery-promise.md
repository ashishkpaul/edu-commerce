# ADR-016 — Delivery Promise (Estimated Delivery Date)

**Status:** Accepted as a direction (10 December 2026); open gates below  
**Date:** 10 December 2026  
**Owners:** Product / Architecture / Operations  
**Releases:** 1.1+ (see Release plan)  
**Amends:** ADR-015 §3.2 and §4.1 (the single `promisedDeliveryDays` and `dispatchWithinHours` values are replaced by the zone days and calendar in this ADR)  
**Related:** ADR-004 (what `Delivered` means), ADR-011 (physical goods, shipping), ADR-013 (checkout and payment boundary), ADR-015 (pin-code service areas, reliability standards)

---

## Context

A buyer of a physical product needs to know *when it will arrive*, and the platform needs a dated promise to measure seller reliability against (ADR-015 §4). The platform needs to distinguish an estimated delivery window from actual operational service coverage. The platform cannot infer that a delivery provider or rider is available merely because two pincodes can be classified into one of the zones below. It can compute a **promise** from facts it already holds.

### Reference material studied (design reference only, nothing copied)

| Source | What it shows | Used here? |
|---|---|---|
| Pinelab `vendure-plugin-shipping-extensions` | A shipping *price* calculator: store location is an argument on each shipping method, extra data is returned in the calculator's `metadata`, and it falls back to a safe default when the address cannot be resolved. It has no delivery-time feature and only a UK postcode lookup. Its haversine helper multiplies by the cosine of a longitude where a latitude belongs, so it should not be reused | **Pattern yes** (per-method arguments, `metadata`, safe fallback). **Code no** |
| `ashishkpaul/driver-micro-services` (platform last-mile: dispatch, proof of pickup and drop, webhooks) | Its v1 rules say "no ETA promises". Its v2 draft proposes an ETA from straight-line distance, a fixed average speed and a pickup buffer, with SLA tiers (STANDARD up to 90 minutes, EXPRESS up to 45, SCHEDULED) measured **after the fact** and never auto-cancelling or refunding. In the code, expected pickup and delivery times are optional fields the caller supplies and a once-a-minute job marks breaches; no ETA calculation exists yet | **Concept yes** (a promise is an estimate; measure it, do not automate refunds). **Implementation deferred** (section 8) |
| `driver-micro-services` README and its ADR-012 | The README has driver events moving the Vendure order to Shipped and Delivered; its ADR-012 forbids driver events from causing Fulfillment transitions | Must be settled before the driver service is adopted (section 8) |

### What Vendure gives us (checked against Vendure `master`, 10 Dec 2026)

| Vendure behaviour | Source | Consequence here |
|---|---|---|
| `ShippingCalculationResult.metadata` is documented for "data on estimated delivery times"; it is returned to the storefront as `ShippingMethodQuote.metadata` when listing eligible shipping methods | `shipping-calculator.ts`, `common-types.graphql` | The estimate is returned with each shipping option. It is display data, so we store the binding promise ourselves |
| A `ShippingCalculator` receives `(ctx, order, args, method)`; its `args` are configured per `ShippingMethod`, and `ShippingMethod` is Channel-aware. Args support lists (`list: true`) | `shipping-calculator.ts`, `configurable-operation.ts` | Zone days, cut-off and days off can be arguments on each seller's own shipping method, with no new table |
| The default calculator takes `rate`, `includesTax` and `taxRate` | `default-shipping-calculator.ts` | Our calculator keeps those three so price and tax behave as today |
| Seller Roles can edit their own shipping methods (ADR-001) | ADR-001 | A seller can type any argument value, so **platform bounds are enforced when the estimate is computed** (clamping), not by trusting saved values |
| `Delivered` is a workflow transition, not evidence of delivery | ADR-004 | Delivery lateness is informational in v1; only dispatch lateness has consequences |

---

## Decision

### 0. Principles

1. **A promise is an estimate, not a guarantee.** It is shown as a date range and labelled "Estimated".
2. **One function** computes the estimate for the product page, the cart, checkout and the stored promise, so they cannot disagree.
3. **No coordinates in v1.** Zones come from pin codes (ADR-015 §3); no geocoding, no distance maths.
4. **The binding promise is stored at checkout, once.** Later changes in the seller's settings never rewrite a promise the buyer already saw.
5. **Seller-fulfilled delivery only for now.** A platform-driver mode may plug in later through the same interface (section 8).

### 1. Inputs

| Input | Source |
|---|---|
| Ship-from pincode | Seller custom field `shipFromPostalCode` (ADR-011 §5), validated against `PincodeRegion` (ADR-015 §3.1) |
| Buyer pincode | The order's shipping-address pincode at checkout; before an address exists, the validated session pincode (ADR-015 §3.3) |
| Order time | Payment-step time in `Asia/Kolkata` |
| Seller calendar and transit days | Arguments on the seller's shipping method (section 3) |
| Platform bounds | Super Admin settings: default, minimum and maximum days per zone (section 3) |

### 2. Zones

Each (ship-from, buyer) pair is classified from `PincodeRegion`, first match wins:

1. `SAME_PINCODE`
2. `SAME_DISTRICT` (same state and normalised district)
3. `SAME_STATE`
4. `OTHER_STATE`

*Amended 25 Dec 2026 by [ADR-024](ADR-024-saa9vi-shipping-strategy.md) §4: these values classify **delivery estimates only**. They are not provider coverage zones and never establish that a rider, fleet partner or carrier serves a destination; each provider supplies or confirms its own service area.*

An unknown pincode yields **no estimate** (the page asks for a valid pincode). `ENROLMENT_NUMBER` sellers (ADR-015 §2) never reach `OTHER_STATE` for goods.

### 3. Seller setting: a delivery-estimate shipping calculator

A custom `ShippingCalculator` (code `seller-delivery-estimate-calculator`) replaces the rate-0 default calculator that provisioning creates for each seller shipping method (ADR-011 §4). Its arguments:

| Argument | Notes |
|---|---|
| `rate`, `includesTax`, `taxRate` | As in the default calculator, so price and tax are unchanged |
| `daysMin` and `daysMax` per zone | Eight integers (two per zone) |
| `cutoffTime` | `HH:mm`; orders at or before it on a working day dispatch that day |
| `weeklyOffDays` | List of integers 0 to 6 |
| `closedDates` | List of `YYYY-MM-DD` dates (holidays, leave) |

**Platform bounds** live in Super Admin settings: for each zone a default, a minimum and a maximum for `daysMin`/`daysMax`, plus the earliest allowed `cutoffTime` and the longest allowed run of `closedDates`. Because sellers can edit their own shipping method, the estimate **clamps** every value to the bounds when it is computed, treats a missing value as the platform default, and the seller Dashboard warns when a saved value is out of bounds. Out-of-bounds values never produce a faster promise than the platform allows.

### 4. The estimate

A pure function `estimateDelivery(args, bounds, zone, placedAt)`:

1. **Dispatch day:** if `placedAt` is on a working day (not in `weeklyOffDays` or `closedDates`) and at or before `cutoffTime`, dispatch is that day; otherwise the next working day.
2. **Delivery window:** from `dispatchDay + daysMin` to `dispatchDay + daysMax`, counted in calendar days in v1 (an open gate below covers whether delivery should skip days off).
3. **Output:** `{ dispatchBy, deliverFrom, deliverTo, zone, modelVersion }`. `dispatchBy` is the end of the dispatch day.

It is shown as a date range, for example "Get it by 17-18 Dec", labelled "Estimated".

### 5. Where it appears

- **Checkout and cart:** each eligible shipping method returns the estimate in `ShippingMethodQuote.metadata`.
- **Product page:** a Shop query `estimatedDelivery(productVariantId)` uses the session pincode and the seller's fastest eligible shipping method, calling the same function. With no pincode it shows a prompt, not a date.
- Online, live-online and digital listings have no delivery estimate.

### 6. The binding promise

- When the buyer enters `ArrangingPayment`, the guard (ADR-013 §5) computes the estimate per seller group from the **shipping-address pincode** and stores it on the aggregate as `deliveryPromises` (keyed by seller). At split, each seller Order receives a copy as custom fields `promisedDispatchBy`, `promisedDeliveryFrom`, `promisedDeliveryTo`, `deliveryZone`, `estimateModelVersion`.
- The stored promise is what the buyer saw. A payment retry keeps it unless the cart or the address changed, in which case it is recomputed and shown again before payment.
- Stored promises are not edited by sellers or by changes to a seller's settings. A Super Admin correction is an audited action.

### 7. Use in seller standards (amends ADR-015)

- **Late dispatch** (ADR-015 §4.1) is measured against `promisedDispatchBy`, replacing the fixed `dispatchWithinHours`. The 50% and 90% reminders are computed from the time between payment and `promisedDispatchBy`.
- **Late delivery** is shown to Super Admin and the seller as information. It has no consequence in v1, because `Delivered` is a workflow state (ADR-004), until delivery evidence exists.
- ADR-015's seller-level `promisedDeliveryDays` is removed; the zone days replace it.

### 8. Later: other promise sources (not in v1)

The calculator and the stored promise use a small interface, `DeliveryPromiseProvider`, with `SELLER_ZONE` as the only v1 provider. Two later providers fit it without changing the storefront:

- **Courier APIs** (Shiprocket, Delhivery) returning real transit estimates, under the existing courier-integration gate.
- *(Amended 25 Dec 2026 by [ADR-024](ADR-024-saa9vi-shipping-strategy.md) §3 and §4: courier and aggregator providers are separate adapters under Saa9vi Shipping, offered only where their serviceability is confirmed, and the driver service is the local lane only.)* **Platform drivers** (the separate driver service): a minutes-based ETA and SLA tier. It needs pickup and drop **coordinates at delivery creation only** (geocoded on demand), not in search, so the ADR-015 pin-code model is untouched. Before adoption: settle whether driver events may move the Vendure order to Shipped and Delivered (the driver service's README and its ADR-012 disagree; owner direction of 25 Dec 2026: a Saa9vi worker verifies signed driver events and performs the transitions, pending acceptance of an ADR-012 profile in the driver repository, DEC-101), and decide who may set `Delivered`. Proof of drop-off would give `Delivered` real evidence and resolve the ADR-004 concern. This is a separate ADR, only when the driver service is approved: see [ADR-017](ADR-017-automated-fulfilment-integration.md) (technical integration, including the Shipped/Delivered ownership question) and [ADR-018](ADR-018-platform-delivery-fees-and-settlement.md) (money).

### 9. Release plan

1. Calculator, platform bounds in Super Admin, `estimatedDelivery` query and checkout estimates, labelled "Estimated" (no consequences).
2. Store the binding promise at `ArrangingPayment` and copy it at split.
3. Connect late-dispatch metrics (ADR-015 §4) to `promisedDispatchBy`, still in shadow mode.
4. Courier or platform-driver providers, by separate ADR.

---

## Alternatives considered

- **One "delivers in N days" per seller:** rejected, too coarse to be a useful promise.
- **A per-pincode table entered by the seller (Amazon style):** rejected for v1, heavy for sellers and a large table to maintain; zones achieve most of the value.
- **Distance-based estimate from coordinates:** rejected for v1, needs geocoding and a distance rule we removed in ADR-015.
- **Pinelab's distance calculator:** it prices delivery by distance and has no time estimate; its haversine helper looks incorrect.
- **Courier or driver ETA only:** nothing to show until an integration exists; kept as later providers.
- **A new table of delivery settings instead of shipping-method arguments:** rejected, shipping methods are already per seller and Channel-aware, and the Dashboard edits them natively.
- **Per-product delivery time:** deferred; the seller-level zone model covers v1.

---

## Consequences

- Sellers configure delivery in the shipping method they already have; the provisioning code must create it with the new calculator.
- A new Super Admin settings area for zone bounds.
- A stored promise per seller Order, which ADR-015's reliability metrics depend on.
- The estimate is only as honest as the seller's settings and the bounds; a wide range is shown rather than a false precision.
- The platform offers a courier option only when the provider's serviceability is confirmed for the route; the displayed transit window remains labelled "Estimated". A direct contract or aggregator connection does not itself guarantee coverage.

---

## Validation

- Clamping: a seller who saves zone days below the platform minimum still gets the minimum in the estimate.
- Cut-off: an order at or before the cut-off on a working day dispatches that day; one after it, or on a day off or closed date, dispatches the next working day (table-driven tests including month and year ends).
- Zone classification covers all four zones and the unknown-pincode case; `ENROLMENT_NUMBER` sellers never get `OTHER_STATE` for goods.
- The product page, the cart, the checkout quote and the stored promise return the same dates for the same inputs.
- The stored promise is unchanged by later edits to the seller's shipping method, and is recomputed only when the cart or address changes before payment.
- A missing or invalid pincode returns a prompt and no date, never an error at checkout.
- Late dispatch is computed from `promisedDispatchBy`; late delivery produces no consequence.

---

## Open gates

| Gate | Owner |
|---|---|
| Default, minimum and maximum days per zone; earliest cut-off; limit on closed dates | Product / Operations |
| Whether transit days skip weekly off days and holidays (v1 counts calendar days) | Product |
| Whether and how the buyer is told when a seller flags a delay | Product |
| Normalisation of district names in `PincodeRegion` so same-district matching is reliable (ADR-015 §3.1 dataset) | Engineering |
| Settings store for the platform bounds (Vendure `SettingsStore` or a plugin table) | Architecture |
| Courier-integration and platform-driver providers (section 8), including the Shipped/Delivered mapping and who sets `Delivered` | Architecture / Product |

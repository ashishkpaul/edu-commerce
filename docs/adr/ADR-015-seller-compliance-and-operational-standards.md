# ADR-015 — Seller Compliance and Operational Standards

**Status:** Accepted as a direction (10 December 2026); tax and enforcement paths are held by the Legal/Finance gates below  
**Date:** 9 December 2026  
**Owners:** Product / Finance / Legal / Architecture / Operations  
**Releases:** 1.1+ (see Release plan)  
**Amends:** ADR-014 §4 (reach is by serviceable pin codes, not by radius). **Amended by:** [ADR-016](ADR-016-delivery-promise.md) (delivery promise replaces the seller-level delivery and dispatch values)  
**Related:** ADR-001 (tenancy), ADR-007 (Dashboard), ADR-008 (onboarding), ADR-011 (physical goods), ADR-012 (taxonomy), ADR-013 (storefronts and checkout), ADR-014 (portal revenue services)

---

## Context

Running the marketplace in production needs rules about *who may sell what, where, and how reliably*. Today the docs leave these open:

- ADR-008 collects a business name, email and phone. GSTIN capture and GST invoicing are listed as Legal/Finance gates in ADR-011 §6 with no model behind them.
- ADR-011 tracks inventory and lets sellers fulfil their own orders, but defines no promised dispatch time, no record of why a seller cancelled, and no consequence for repeated cancellations.
- ADR-014 proposed a 5 km radius around the seller's `StockLocation`. That needs coordinates, a geocoding provider, and a single distance rule shared by search and checkout.

A review of how Amazon India handles the same problems (Local Shops on Amazon, GST registration for small sellers, ads) was used as an outside reference. What could and could not be confirmed:

| Reference claim | Status |
|---|---|
| Local Shops: sellers own a physical store, deliver same-day, next-day or within 2 days with their own staff or a courier, and choose the pin codes they serve | Confirmed on Amazon's [Local Shops page](https://sell.amazon.in/sell-online/local-shops-on-amazon) |
| GST: Notification 34/2023-Central Tax exempts small suppliers from registration for **intra-State** supplies of goods **through an e-commerce operator** that must collect tax at source; PAN and state declared on the GST portal give an enrolment number, one per State/UT; it stops being valid on registration; in force 1 Oct 2023 | Confirmed from the [notification text](https://gstcouncil.gov.in/sites/default/files/2024-05/gst-ct-34-2023.pdf). It names the turnover limit only by reference to the section 22 threshold. Later amendments were not checked |
| Amazon cancellation consequences | Only a graded fee on seller-initiated cancellations (10/8/5/2% by order value, from 17 Aug 2026, Easy Ship and Self Ship) was confirmed ([Inc42](https://inc42.com/buzz/amazon-flipkart-revise-seller-fees-penalties-ahead-of-festive-season/)). A "2% cancellation rate suspends the badge" rule, the stock-quantity rules and the document list were **not** confirmed and are not used here |
| Amazon ad prices and minimums | Not confirmed (only agency estimates found); not used |

This ADR takes the *structure* from that reference (serve-by-pin-code, a measured seller commitment, a tax status per seller) and sets its own parameters.

### What Vendure gives us, and what it does not (checked against Vendure `master`, 9 Dec 2026)

| Vendure behaviour | Source | Consequence here |
|---|---|---|
| `Seller`, `StockLocation`, `Order` and `TaxCategory` accept custom fields | `custom-field-types.ts` | Small values (status flags, ship-from pincode) can be custom fields. Structured records need our own entities |
| `CancelOrderInput` has an optional free-text `reason` and nothing else; cancellation writes an `ORDER_CANCELLATION` history entry | `order.api.graphql`, `order-modifier.ts` | Vendure does not record *who* cancelled or a reason **code**. We add that ourselves |
| `OrderProcess.onTransitionStart/End` can check or react to state changes | `order-process.ts` | Used to guard cancellations from seller contexts and to record events |
| `ScheduledTask` and `schedulerOptions.tasks` exist | `scheduler/`, `vendure-config.ts` | Nightly metrics and reminders can be scheduled tasks |
| Tax is by global `TaxCategory`/`TaxRate`/`Zone`; `TaxZoneStrategy.determineTaxZone` can be replaced; the shipped `AddressBasedTaxZoneStrategy` is **country-based** | `tax-zone-strategy.ts`, `address-based-tax-zone-strategy.ts` | State-level GST handling (CGST+SGST versus IGST on the invoice) is not provided; it is a Finance/Legal design item |
| `OrderInterceptor`, `ShippingEligibilityChecker` and a custom `OrderProcess` are the supported checkout control points | verified for ADR-014 §4.3 | Serviceability is enforced there, not in a transport-level interceptor |

---

## Decision

### 0. Principles

1. **Tax status is a platform-verified fact about a seller, never a seller-editable one.** Sellers declare, the platform verifies, and listing rights follow the verified status.
2. **One rule, one data source.** What a buyer is shown and what a buyer may buy come from the same function and the same table.
3. **Consequences affect marketplace visibility only.** Never existing Orders, never a seller's own storefront, never the account itself, and no new fees in this ADR.
4. **Measure first, then act.** Every standard starts in shadow mode (computed and shown, no consequence) and is switched on only after the numbers are reviewed.
5. **Thresholds are platform settings, not constants.** Numbers in this document are proposals for Product, not facts borrowed from another marketplace.

### 1. Seller tax profile

A platform-owned entity `SellerTaxProfile` (one per Seller, in `SellerMarketplacePlugin`):

| Field | Notes |
|---|---|
| `status` | `GSTIN`, `ENROLMENT_NUMBER`, `EXEMPT_GOODS_ONLY`, `NONE_DECLARED` |
| `pan`, `gstin`, `enrolmentNumber` | Encrypted at rest, masked in every UI (last four characters), never logged, never in job payloads |
| `registeredStateCode` | GST state code; for `ENROLMENT_NUMBER` the single State/UT declared |
| `legalName`, `tradeName` | As on the registration |
| `declaredAt`, `verifiedAt`, `verifiedBy`, `verificationMethod` | `MANUAL` in v1 (Super Admin review queue, ADR-007); a verification provider is an open gate |

- **Format checks** (GSTIN structure and checksum, PAN pattern, state code exists) run locally on declaration. They are not verification.
- **Sellers submit a declaration** through a dedicated mutation; they cannot write `status`, `verifiedAt` or `verifiedBy`. Permissions `ManageSellerCompliance` and `ReadSellerCompliance` are never granted to seller Roles; a seller sees only their own masked profile and its state.
- **ADR-008 is unchanged.** Onboarding, the free BBB room and provisioning stay as they are. The tax profile is a **listing-readiness** requirement: `SellerReadinessPolicy.canListPhysicalGoods` (ADR-011 §9) additionally requires a `verifiedAt` tax profile whose status permits the listing (section 2).
- Status changes are audited, and existing listings are re-evaluated. A listing that no longer qualifies is put on **marketplace hold** with a notice, not deleted.

### 2. What each status permits

| Status | Physical goods | Reach | Category limits |
|---|---|---|---|
| `GSTIN` | Yes | Any reach the seller buys (section 4) | None from this ADR |
| `ENROLMENT_NUMBER` | Yes | Serviceable pin codes limited to the declared State/UT; no national reach for goods; promoted national visibility not available for goods | None |
| `EXEMPT_GOODS_ONLY` | Only variants whose `TaxCategory` is a platform-marked GST-exempt category (custom field on `TaxCategory`, platform-written) | Per their rights above | `ServiceListingPolicy` rejects a taxable category; a taxable listing later added is rejected, not silently allowed |
| `NONE_DECLARED` | No | Services and digital listings only (ADR-003), pending Legal | Physical categories hidden from the seller's category picker (ADR-012) |

- **Turnover signal.** The platform can compute only *marketplace* turnover per seller and financial year, not the seller's offline turnover. For `ENROLMENT_NUMBER` and `EXEMPT_GOODS_ONLY` sellers it shows that figure to the seller and Super Admin, raises a notice at a configurable share of the threshold, and requires an annual seller attestation. What to do at the threshold is a Legal decision.
- **Inter-state sales** for `GSTIN` sellers are not blocked by this ADR. The tax *amount* for a given rate is the same either way; what differs is the invoice presentation and the reporting, which are the ADR-011 §6 invoice gate.
- **Own-domain storefronts.** The notification exempts supplies made through an e-commerce operator required to collect tax at source. Whether the portal is that operator for supplies on a seller's own domain (ADR-013 §6, ADR-014 §5) is a Legal question. Until answered, the same tax-profile rule applies everywhere.
- E-commerce-operator duties of the portal itself (tax collected at source, income-tax deduction on payouts, periodic returns) depend on whether the platform collects payment (ADR-013 §8). They are a Finance/Legal gate, not designed here.

### 3. Seller storefront and marketplace discovery by pin code

This section **replaces ADR-014 §4.1–4.3 radius model**.

#### 3.1 Reference data

`PincodeRegion` (platform-owned, read-only to sellers): `pincode` (6 digits, unique), `locality`, `city`, `district`, `stateCode`, `stateName`, `source`, `importVersion`. Imported by an admin job, never edited ad hoc. A pincode that is not in the table is "unknown": it cannot be added to a seller's area, and a buyer entering it is told it cannot be confirmed and is shown national-reach listings.

#### 3.2 Seller service area

`SellerServiceArea` (`sellerId`, `pincode`, `source` = `INCLUDED | PURCHASED`, `entitlementId?`, `addedAt`; unique on `(sellerId, pincode)`, indexed by `pincode`), plus a seller-level **reach scope** from entitlements (ADR-014 §1): `PINCODES`, `DISTRICT`, `STATE` or `NATIONAL`. District and state scopes are resolved from `PincodeRegion` at match time, so new pincodes are included without copying.

- **Default for location-bound listings** (`PHYSICAL_GOODS`, in-person services): the seller's **ship-from pincode** plus up to `freeExtraPincodes` more that the seller chooses. Decided: 10 (D1). This replaces the 5 km default.
- **Paid reach** (ADR-014 rate card): extra-pincode packs, then `DISTRICT`, `STATE`, `NATIONAL`. `ENROLMENT_NUMBER` sellers are capped at `STATE` of their declared State for goods (section 2).
- **Online, live-online and digital listings** default to national reach. Pin-code rules do not apply to them.
- **Own storefronts are unaffected** by reach and its price (ADR-014 §4.1). Delivery limits there are the seller's own shipping methods and eligibility checker (ADR-011).
- **Ship-from pincode** must exist in `PincodeRegion`. Its state must match `registeredStateCode` for `ENROLMENT_NUMBER` sellers; a mismatch blocks verification.
- **Changes are audited and rate-limited.** Removals apply immediately. If an entitlement expires, surplus purchased pincodes are deactivated by a deterministic rule (the ship-from pincode and the earliest-added included ones stay), with a notice, so a seller cannot keep paid reach after the term.
- **Promised delivery and dispatch commitment:** defined in [ADR-016](ADR-016-delivery-promise.md): zone days, order cut-off and days off set as arguments on the seller's shipping method within platform bounds, stored as a binding promise at checkout.

#### 3.3 Buyer location

In order: the pincode of a saved address, or a pincode the buyer enters. It is validated against `PincodeRegion` and held server-side in the session (not trusted from request arguments). **No coordinates, geolocation or geocoding are used in v1**, so the ADR-014 geocoding gate and the location-consent exposure for coordinates do not arise. Browser geolocation could later be reverse-geocoded to a pincode and is not part of v1.

#### 3.4 One rule

A single function `isServiceable(sellerId, buyerPincode, listingClass)` backs both search and checkout, so nothing is shown that cannot be bought and nothing is rejected that was shown.

- **Discovery** (`marketplaceSearch`, ADR-014 §4.3):
  - Option B (private Facet tokens on native search): reachable sellers come from one indexed lookup of `SellerServiceArea.pincode = buyerPincode`, plus sellers whose scope covers the buyer's district, state or the nation; the result drives `facetValueFilters`. No bounding box or haversine.
  - Option A (Elasticsearch community plugin): project `servicePincodes`, `scopeDistrictCodes`, `scopeStateCodes` and `national` onto the indexed document; `mapQuery` filters with a `terms`/`should` clause using the buyer's pincode, district and state, which the server looks up. No `geo_distance`, no circuity factor. Plugin API remains an ADR-014 gate. Sort is relevance, with an optional boost for the buyer's own pincode.
- **Checkout** (ADR-014 §4.3 control points): `OrderInterceptor` on add **and** adjust, using the session pincode; the aggregate `OrderProcess` guard at `ArrangingPayment`, per seller group, using the **shipping address pincode** as the authority; and the seller-scoped shipping eligibility checker (ADR-011). A buyer who changes the address to an unserviceable pincode is stopped at the guard.
- Sellers cannot set service-area scope, entitlements or `PincodeRegion` rows through any seller path (ADR-012 rule, extended). Only `SellerServiceArea` rows within the free allowance or an active entitlement are accepted.

### 4. Seller reliability standards

#### 4.1 Events and metrics

An append-only `SellerOrderEvent` (`sellerId`, `orderId`, `type`, `reasonCode?`, `occurredAt`):
`SELLER_CANCELLED`, `BUYER_CANCELLED`, `AUTO_CANCELLED`, `DISPATCHED_ON_TIME`, `DISPATCHED_LATE`, `DELIVERED`.

- **Why our own record:** Vendure keeps only a free-text cancel reason and cannot tell the parties apart (table above).
- **Seller cancellation** goes through a plugin mutation that requires a reason code (`OUT_OF_STOCK`, `UNABLE_TO_DELIVER`, `PRICE_ERROR`, `BUYER_UNREACHABLE`, `OTHER` with a note) and wraps the native cancel. An `OrderProcess` guard rejects a seller-context transition to `Cancelled` that did not come through it. The seller Role permission that exposes the native `cancelOrder` must be checked in the installed version; the guard is the control either way.
- **Metrics** are computed nightly by a `ScheduledTask` into `SellerPerformanceSnapshot` over a rolling window (initial proposal: 30 days): `sellerCancelRate` (seller-initiated cancellations over orders placed; buyer-requested and agreed force-majeure codes excluded) and `lateDispatchRate`. A minimum order count (proposal: 10) applies before any action, to avoid noise from small samples. Return and dispute rates join when the ADR-011 returns SLA gate closes.
- **Dispatch clock:** an Order is late when no Fulfillment is created by its `promisedDispatchBy` (ADR-016 §6). Reminders go to the seller at 50% and 90% of the time between payment and `promisedDispatchBy` and the Order is flagged in the Dashboard. **Automatic cancellation** after the window is a separate switch, off by default, because it triggers refunds (ADR-011 §8 refunds are seller-managed) and needs its own gate.

#### 4.2 Stock accuracy

- Physical variants keep `trackInventory = TRUE` (ADR-011 §5). Offline sales are the seller's to enter, so the Dashboard needs a fast **bulk stock update** and a one-click **pause listing**; both are in scope.
- An `OUT_OF_STOCK` seller cancellation is the signal that matters for the metric; it is not a penalty by itself in shadow mode.

#### 4.3 Consequence ladder (after shadow review)

1. Notice and Dashboard banner.
2. Marketplace visibility reduction for the affected listings, then marketplace hold.
3. Super Admin review with a reinstatement path and a recorded decision.

No fees, no blocking of open Orders, no effect on the seller's own storefront or free BBB room. Thresholds are Product settings (decided starting values (D2), after a 60-day shadow period and recalibrated on that data before any consequence: warning at 2% and restriction at 5% seller-cancel rate). **A cancellation fee is not part of this ADR**; it would be a new seller charge and would need ADR-002 review.

Sellers see their own metrics and events; Super Admin sees all in a "Seller standards" screen (ADR-007).

### 5. Release plan

1. **Reference data:** `PincodeRegion` import; ship-from pincode validation.
2. **Tax profile:** declaration, review queue, listing readiness in **warn-only** mode.
3. **Service area and `marketplaceSearch`:** pin-code model (replaces the ADR-014 radius step C1); enforcement at checkout; pilot.
4. **Events and metrics in shadow mode;** reminders; bulk stock update and pause.
5. **Enforce** tax-status rules, then consequences, only after shadow review.
6. **Paid reach** by pincode packs and scopes (ADR-014 step C2).

---

## Alternatives considered

- **Keep the radius model (ADR-014 as first proposed):** rejected by decision. It needs coordinates, a geocoding provider and one distance metric across two code paths, and it collects location data we otherwise do not need.
- **Radius and pin codes together:** rejected, two sources of truth that can disagree.
- **City-level or state-level areas only:** too coarse for hyper-local sellers; the scopes exist as paid tiers instead.
- **Copy Amazon's thresholds and fees:** rejected; the numbers were not confirmed and the context differs.
- **Block all inter-state goods sales until invoicing is designed:** not required, the tax amount does not depend on it; only `ENROLMENT_NUMBER` sellers are intra-state by law.
- **Collect tax documents during onboarding (ADR-008):** rejected, it would add a review step that ADR-008 deliberately removed; readiness gating achieves the control.

---

## Consequences

- New plugin-owned data: `SellerTaxProfile` (sensitive identifiers), `PincodeRegion`, `SellerServiceArea`, `SellerOrderEvent`, `SellerPerformanceSnapshot`. All migrations through `npx vendure migrate`.
- A maintained pin-code reference dataset with a licence and refresh process.
- A compliance review queue becomes an operational duty for Super Admin.
- Sensitive identifiers (PAN, GSTIN) now live in our database: encryption, access control, masking and retention need explicit handling and a Legal retention decision.
- ADR-014 loses its coordinate custom fields, geocoding and radius tiers; paid reach is now pincode packs and scopes.
- Listing rights depend on a manual verification step until a provider is chosen.

---

## Validation

**Tax profile**
- A seller cannot write `status`, `verifiedAt` or `verifiedBy` by any API or role.
- PAN and GSTIN never appear in logs, job payloads or API responses beyond the masked form.
- `ENROLMENT_NUMBER`: a service area outside the declared State/UT is rejected; national reach for goods cannot be purchased.
- `EXEMPT_GOODS_ONLY`: a taxable variant is rejected at publish; a status change re-evaluates existing listings to hold.

**Service area**
- A pincode absent from `PincodeRegion` cannot be added or entered.
- Discovery and checkout agree: every listing returned for a buyer pincode passes the add-to-cart and `ArrangingPayment` checks, and every rejection was not shown (property test over random sellers and pincodes).
- Changing the shipping address to an unserviceable pincode is stopped at `ArrangingPayment`, whatever the search arguments said.
- Entitlement expiry leaves the ship-from pincode and the allowed free set, and removes the rest.
- A seller cannot create service-area rows beyond the allowance.

**Reliability**
- A seller cancellation without a reason code, or through the native mutation, is rejected.
- Buyer-requested cancellations never count against the seller.
- Metrics ignore sellers below the minimum order count; shadow mode never changes visibility.
- Reminders fire once per threshold; the nightly task is idempotent.

---

## Decisions (10 December 2026)

| # | Decision |
|---|---|
| D1 | Free local reach is the ship-from pincode plus 10 extra pin codes chosen by the seller |
| D2 | Reliability thresholds start at a 2% warning and a 5% restriction (seller-cancel rate), after a 60-day shadow period, minimum 10 orders in the window |
| D3 | A late dispatch triggers reminders and an operations queue only; **no automatic cancellation or refund in v1** |
| D4 | Verified in Vendure source: `cancelOrder` requires `Permission.UpdateOrder`, which seller Roles need to fulfil orders. The native mutation therefore cannot be withheld from them, so the `OrderProcess` guard on seller-context cancellations (section 4.1) is the control |
| D5 | `SellerReadinessPolicy.canListPhysicalGoods` is extended with the tax profile, and `TaxCategory` gets a platform-written exempt marker (sections 1 and 2) |
| D6 | Elasticsearch is adopted for the reach phase (ADR-014 D1); the pin-code projection in section 3.4 option A applies |

---

## Open gates

| Gate | Owner | Blocks |
|---|---|---|
| Whether the portal is an e-commerce operator for supplies on seller own domains; e-commerce-operator duties (tax collected at source, deduction on payouts, returns) by payment model | Legal / Finance | Tax-rule enforcement |
| Current conditions of the small-supplier exemption (the text was read as published in 2023; check later amendments) and per-state turnover thresholds | Legal | `ENROLMENT_NUMBER` listings |
| Action at the turnover threshold for `ENROLMENT_NUMBER` and `EXEMPT_GOODS_ONLY` sellers; whether `NONE_DECLARED` services need any registration | Legal | Enforcement |
| Invoice format and issuer; CGST/SGST versus IGST presentation; state-aware tax-zone design | Finance / Legal | Physical goods go-live |
| Tax-identifier verification provider, retention period, encryption key handling for PAN/GSTIN | Engineering / Legal | Tax profile |
| Pin-code dataset: India Post's directory on the government open-data portal is monthly, has district and state, has no coordinates (not needed), and the listing does not state a licence; confirm terms, refresh and normalisation | Engineering / Legal | Reach pilot |
| Pack sizes and scope prices (blank at launch, ADR-014 D9) | Finance / Product | Paid reach |
| Reliability window, reinstatement and appeal rules (30-day window and 10-order minimum are proposals) | Product / Operations | Consequences |

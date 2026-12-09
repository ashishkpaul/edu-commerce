# ADR-014 — Optional Portal Revenue Services

**Status:** Proposed  
**Date:** 9 December 2026  
**Owners:** Product / Finance / Architecture / Operations  
**Releases:** 1.1+ (see Release plan)  
**Related:** ADR-002 (zero commission), ADR-005/006 (BBB), ADR-007 (Dashboard), ADR-011 (physical goods), ADR-012 (taxonomy), ADR-013 (storefronts and checkout)

---

## Context

ADR-002 keeps registration, listing and seller-to-buyer sales free of percentage commission and says the platform monetises *optional infrastructure*. Four optional services are now proposed. Each is opt-in, none blocks a seller from selling:

1. BBB room capacity on a monthly basis.
2. A fixed per-order marketplace fee, charged to the **seller**, never to the buyer.
3. Paid visibility: by default a product is visible only to buyers within 5 km of the seller's stock location; sellers pay to reach wider audiences and to be promoted in search, featured collections and banners.
4. Paid hosting plans for a seller-branded storefront on the seller's own domain.

The platform has no delivery system, so a seller can only serve buyers they can reach themselves; the 5 km default reflects that.

### What Vendure gives us, and what it does not (checked against Vendure `master`, 9 Dec 2026)

| Vendure behaviour | Source | Consequence here |
|---|---|---|
| `Surcharge` is an Order-level modification of the **buyer's** total (`addSurchargeToOrder`) | `order.entity.ts`, `order.service.ts` | Not usable for a seller-borne fee: it would change what the buyer pays. The seller fee lives in a separate ledger |
| `OrderSellerStrategy.afterSellerOrdersCreated` runs after the buyer has been charged and seller Orders exist | `order-seller-strategy.ts`, `order-splitter.ts` (ADR-013 §3) | The natural trigger for per-order fee accrual, but it must never throw or block: the buyer is already charged |
| `SearchInput` has `term`, facet filters, collection filters, sort by name/price, paging. No geo, seller or channel filter | `common-types.graphql` | Distance and seller reach cannot be expressed natively; a custom layer is required |
| The default search strategy is chosen by database type and is not a public configuration point | `search-strategy/*`, `default-search-plugin.ts` | We cannot swap in a geo-aware strategy inside the default plugin |
| Private Facet values are indexed in `facetValueIds`, are usable in `facetValueFilters`, and are hidden from the Shop API facet list (`isPrivate` filtered in the search resolver) | `indexer.controller.ts`, `fulltext-search.resolver.ts` | A private "reach" Facet can carry visibility tokens through the **native** search, keeping relevance, paging and counts |
| `StockLocation` is ChannelAware, has `name`, `description` and supports custom fields; it has no coordinates | `stock-location.entity.ts` | Latitude, longitude and pincode are added as custom fields; the repository has no geo code today |
| `ShippingEligibilityChecker.check(ctx, order, args, method)` can read the order's shipping address | `shipping-eligibility-checker.ts` | Purchase eligibility for location-bound listings can be enforced at checkout |
| Orders may hold several Payments; Dashboard has `routes`, `navSections`, `pageBlocks`, `dataTables`, `detailForms`, `widgets`, `alerts` | `order.service.ts`, `extension-api-types.ts` | Super Admin controls are Dashboard extensions (ADR-007) |

Not verified here: the official Elasticsearch plugin's geo-query support (relevant only to the scaling path), Razorpay product behaviour, and tax treatment (Finance/Legal).

---

## Decision

### 0. Principles

1. **Every service is optional and off by default.** A runtime flag per service (settings store, ADR-005) gates UI, accrual and enforcement. With a flag off there is no charge and no behaviour change.
2. **The free path is unchanged.** Registration, listing, seller storefront on a platform subdomain and 0% percentage commission stay as in ADR-002.
3. **Sellers are charged, buyers are not.** No buyer-facing line, no `Surcharge`, no change to Order totals, Payments or refunds.
4. **Money records are append-only.** Charges, credits and reversals are ledger entries with idempotency keys; corrections are new entries.
5. **No stored-value wallet.** Optional services are sold as fixed-term prepaid purchases, and per-order fees are invoiced in arrears. This avoids holding seller balances; whether a balance model would be acceptable is a Finance/Legal question.
6. **Prices and rates are data, not code.** Rate card, defaults and per-seller overrides are edited by Super Admin in the Dashboard with an audit trail.

### 1. Shared foundation: `PortalServicesPlugin` (proposed fifth plugin)

The services share catalog, entitlement, ledger and invoice logic. Putting that in each of `SellerMarketplacePlugin` and `BigBlueButtonPlugin` would duplicate it and create cross-plugin table writes, which ARCHITECTURE forbids. A new plugin is proposed; this amends the "four-plugin target" and needs acceptance. Plugins talk through DTOs and events only.

| Entity | Purpose |
|---|---|
| `PortalPrice` | Rate card: service code, plan code, amount (paise), term, `effectiveFrom/To`. The default price of each service lives here |
| `SellerPriceOverride` | Negotiated rate for one seller and service, with `effectiveFrom/To`, reason, created-by. Never edited in place; a change ends the old row and starts a new one |
| `SellerLedgerEntry` | Append-only: seller, service, kind `CHARGE | CREDIT | REVERSAL | ADJUSTMENT`, amount, rate snapshot, reference (type and id), `idempotencyKey` (unique), `occurredAt`, status `OPEN | INVOICED | SETTLED` |
| `SellerInvoice` (+ lines) | Monthly statement for arrears items: period, amount, tax lines, status, payment reference |
| `PortalEntitlement` | What a seller currently holds: service, plan, `startsAt`, `endsAt`, source (purchase Order line, complimentary, migration). Consumed by BBB, hosting and reach |

**Purchases (prepaid items).** Fixed-term items (BBB capacity, reach tiers, ad placements, hosting plans) are bought through a platform-owned catalogue in the Default Channel and paid with the platform's own Razorpay merchant, as ADR-006 already specifies for room grants. When the Order reaches `PaymentSettled` a subscriber issues the entitlement, idempotently, keyed by the OrderLine. Browser redirects never grant entitlements.

Dependency: ADR-013 §3 treats a line with no seller Channel as a boundary failure. Platform-owned lines need an explicit "platform" owner that `setOrderLineSellerChannel` and `splitOrder` leave in the aggregate and do not route to a seller. Until that is designed, portal purchases cannot use the marketplace cart (open gate).

### 2. Service A: BBB room capacity, monthly

This is the existing `BbbRoomGrant` of ADR-006 (30-day term, paid platform Order, no auto-renew). Additions:

- Super Admin sets price and plan variants in the rate card (e.g. capacity tiers), not in code.
- Buying while a grant is active **extends** it: new term starts at `max(now, current endsAt)`.
- A renewal reminder notification goes out before expiry (ADR-009 pattern). It is a reminder, not an auto-charge.
- Auto-renewal is **not** introduced. It would need Razorpay recurring mandates and an amendment of ADR-002's rejected alternative.

### 3. Service B: fixed per-order marketplace fee, charged to the seller

**Scope.** The fee applies only to split seller Orders created by marketplace (Default Channel) checkout. Orders on a seller's own storefront never touch the marketplace and carry no fee. Interpretation to confirm: "multi-seller storefront" means the marketplace storefront, not "an order that contains several sellers".

**Unit.** One fixed amount per **seller Order** (not per aggregate, not per line). A cart with three sellers creates three seller Orders and three separate charges, each to its own seller. Initial default ₹5, a rate-card value that can be set to ₹0; zero-total and non-prepaid items (postpaid enquiries) carry no fee.

**Rate control.** Effective rate = active `SellerPriceOverride` for the seller if any, else the rate-card default. The rate used is copied onto the ledger entry. The Super Admin UI (section 7) shows the default, every override, history, and who changed it and why.

**Accrual.**
- A subscriber on `afterSellerOrdersCreated` enqueues a job; the job writes `CHARGE` with key `ORDER_FEE:<sellerOrderId>`.
- The hook must not throw and must not do slow work: the buyer is already charged. A nightly reconcile job finds seller Orders without a fee entry and creates it, so a lost job cannot lose revenue or double-charge.
- Cancellation or full refund before fulfilment writes a `REVERSAL`. The exact rule is an open gate.

**Collection.** Monthly `SellerInvoice` in arrears, payable through the platform Razorpay merchant (payment link or platform Order). Netting the fee out of the Razorpay Route transfer is **deferred**: it changes the "pass-through" settlement described in ADR-013 §2 and is a Finance/Legal decision.

**Non-payment.** Escalation is reminder, then a *marketplace listing hold* (the seller's products stop appearing in marketplace search). It never suspends the account, blocks existing Orders, or touches a seller's own storefront. Thresholds are an open gate.

**Rollout.** Start in **shadow mode**: accrue entries and show statements without invoicing, to check volumes and reconcile before charging anyone.

### 4. Service C: reach and advertising

#### 4.1 Recommendation on the 5 km default

The 5 km rule is right for what it protects (a seller serving buyers they can reach) but wrong if applied to everything:

- **Apply the local-radius default to location-bound listings only**: `PHYSICAL_GOODS` and in-person services. Online, live-online and digital listings, which are the core Saa9vi offering for coaching sellers, default to **national reach**. Otherwise an online course would be invisible beyond 5 km and paid reach would become a tax on the core product.
- The default per classification is a Super Admin setting (`LOCAL_RADIUS` or `NATIONAL`). If you want every listing local, set it so; the mechanism below supports either.
- **Discovery and purchase must agree.** Without delivery, a buyer outside a seller's reach who arrives by direct link must not be able to buy goods the seller cannot deliver. For location-bound listings the checkout eligibility check (ADR-011 shipping checker) requires the delivery address to be within the seller's current reach radius. Online and digital listings have no such restriction.
- **Own storefronts are unaffected.** On a seller's own host (ADR-013 §6) every buyer who arrives sees that seller's products. Reach rules apply to marketplace discovery only.

#### 4.2 Model

- **Seller location** is the seller's `StockLocation` coordinates: new custom fields `latitude`, `longitude`, `pincode`. They are set at registration (validated and geocoded server-side) and changing them is an audited, rate-limited action, otherwise a seller could move the pin into a busy area.
- **Seller reach radius** is a seller-level value, default 5 km. Paid tiers (for example 15, 50 km, or national) are entitlements from the rate card. Radius is per seller, not per product, which keeps the query simple.
- **Promoted national reach** is product-level: a paid campaign makes one product nationally visible for a period.
- **Buyer location** comes from, in order: a saved address, a pincode the buyer enters, or browser geolocation (explicit consent). It is held in the session or a cookie and is not stored unless the buyer saves an address. With no location, the marketplace shows nationally-reachable listings and prompts for a pincode. The pincode-to-coordinates dataset and its licence are an open gate.

#### 4.3 Implementation on Vendure: reach tokens in native search

Because native search cannot filter by distance or seller (see table above), visibility is expressed as **private FacetValues** and filtered natively:

- A system Facet `reach` with `isPrivate: true`, owned by the platform. Values: `seller:<sellerId>` (one per seller, assigned to all that seller's products) and `national`.
- A Shop query `marketplaceSearch(input, location)` resolves sellers whose circle contains the buyer (bounding-box prefilter, then haversine; PostGIS only if already available), then calls the **native** search with `facetValueFilters` = the buyer's own filters AND (`seller:<id>` for the reachable sellers OR `national`). Relevance, paging, totals and facet counts remain native.
- Products get `national` automatically when their classification defaults to national, or while a paid campaign is active. A scheduled task removes expired tokens and the change is reindexed, so a campaign ends in search within one task interval (target 5 minutes). Product pages, direct links and the seller's own storefront are unaffected.
- **Sellers must never set reach tokens.** They are written only by a system service under a platform context. The ADR-012 `ServiceListingPolicy` rejects any seller-supplied value of the `reach` Facet, and the seller Role has no permission to edit it. This is a privilege-escalation boundary, not a UX detail.
- **Scale.** The reachable-seller list grows with the seller count. This design is for the launch range (thousands of sellers). A threshold is set; past it, move search to the official Elasticsearch plugin with a native geo query (to be verified at that time). The Shop query contract does not change.

#### 4.4 Paid placements

Search ranking cannot be boosted natively (sort is name and price only). So "promoted in search" is a **separate sponsored slot**, not a rank change:

| Placement | Behaviour |
|---|---|
| `SEARCH_SPONSORED` | N labelled "Sponsored" slots above or within results, matched to the search context (collection, term) and the buyer's reach |
| `COLLECTION_FEATURED` | Featured slot on a Collection page, optionally including descendant Collections |
| `BANNER` | Home or collection banner with a creative (image, link), moderated before it goes live |

- **Pricing v1:** fixed price per placement per time window from the rate card, with a capacity of slots per placement, bought prepaid as a platform Order. No auction and no pay-per-click in v1: those need click-fraud handling and billing in arrears.
- **Reporting only:** impressions and clicks are recorded as append-only events and aggregated for the seller's report. Per-click pricing would be a later ADR.
- **Rules:** paid placements are always labelled "Sponsored"; creatives and products pass moderation (ADR-007 queue); a suspended seller's campaigns pause; proration or refund of unused time is an open gate.
- Paid reach tiers (radius or national for a seller or product) and placements are separate rate-card items; a seller can buy either.

### 5. Service D: hosting plans for branded storefronts

Builds on ADR-013 §6 and does not weaken any of its invariants.

- **Free tier:** a platform subdomain per seller (for example `<code>.saa9vi.com`). **Paid tier:** the seller's own domain. This keeps ADR-002's free promise and charges for the custom domain only. Alternative to confirm: charging for both.
- `SellerHostBinding`: seller, hostname (unique), kind `PLATFORM_SUBDOMAIN | CUSTOM_DOMAIN`, status `PENDING_DNS | VERIFYING | ACTIVE | GRACE | DISABLED`, `paidThrough`, TLS status, verification token.
- **Ownership proof:** a DNS TXT record carrying a per-binding token, re-checked periodically, plus a CNAME or A record to the platform edge. A hostname already bound to another seller, or on a reserved list, is rejected.
- **The host map becomes derived data.** `SELLER_HOST_MAP_FILE` stays the runtime artefact, but a sync job generates it from `ACTIVE` and `GRACE` bindings. Exact-match, server-side, fail-closed and "browser never selects the token" (ADR-013 §6–7) are unchanged.
- **Certificates:** automatic issuance at the edge must be gated by an allow-list callback to the platform (only hostnames with a non-disabled binding get a certificate). The edge product is a deployment choice recorded in the runbook.
- **Lifecycle:** `paidThrough` ends, then a 7-day grace (configurable), then `DISABLED` and the host returns 404 fail-closed. Seller `SUSPENDED` or deleted disables immediately (ADR-013). The marketplace listing is never affected by hosting status.
- **Activation gate:** every new host runs the G-STORE checks (ADR-013) before `ACTIVE`.
- **Branding scope v1:** logo, display name, colours, footer links, stored per Channel and read by the seller storefront. Theme code and custom pages are out of scope.
- Plans are fixed-term (monthly, annual) and non-auto-renewing, with a reminder, consistent with section 2.

### 6. Tax, invoicing and money handling

- Platform fees, ads, hosting and BBB capacity are the platform's own services to sellers. Whether GST applies, the SAC codes, the invoice format and the issuing entity are decided by Finance/Legal; the model carries tax lines on `SellerInvoice` and on purchase Orders but fixes no rates.
- The ledger is append-only and INR in paise. Corrections are `ADJUSTMENT` or `REVERSAL` entries with a reason and actor.
- Manual adjustments require `ManagePortalRevenue` and are audited.

### 7. Super Admin UI (ADR-007)

A "Portal revenue" Dashboard section, behind new permissions `ManagePortalRevenue` and `ReadPortalRevenue` (never granted to seller Roles):

| Screen | Contents |
|---|---|
| Services | Per-service on/off flags, defaults |
| Rate card | Prices and plans, effective dates |
| Seller rates | Per-seller overrides with history and reason; also shown as a `pageBlock` on the Seller detail page |
| Reach and ads | Default reach per classification, radius tiers, slot capacity, campaign calendar, moderation queue |
| Hosting | Bindings, DNS and TLS status, grace, force-disable |
| Statements | Invoices, payment status, listing-hold actions |
| Ledger | Read-only explorer with filters, export, manual adjustment with reason |

Sellers see their own statements, entitlements, campaigns and hosting in the seller Dashboard, read-only for money records, and cannot see other sellers' data.

### 8. Release plan

1. **Foundation:** plugin, rate card, ledger, flags, Super Admin screens, platform-line handling in ADR-013.
2. **A. BBB monthly:** rides on ADR-006 (cheapest; first real use of the entitlement path).
3. **B. Per-order fee in shadow mode,** then invoicing once reconciled.
4. **D. Hosting:** after gate G-STORE and ADR-013 seller-host work.
5. **C. Reach and ads:** largest. First the location fields, local reach and `marketplaceSearch` (it changes the marketplace's default behaviour, so it needs its own pilot), then paid reach tiers, then placements.

---

## Alternatives considered

- **Vendure `Surcharge` for the per-order fee:** rejected, buyer-facing.
- **Deduct the fee from the Razorpay Route transfer now:** deferred, changes the settlement model and needs Finance/Legal.
- **Seller prepaid wallet:** rejected for v1, stored-value and regulatory exposure. Fixed-term purchases and arrears invoicing instead.
- **Post-filter search results by distance in application code:** rejected, breaks paging and totals.
- **Rank boosting for ads:** rejected, native search cannot do it; sponsored slots instead.
- **Auction or pay-per-click ads in v1:** deferred, needs click-fraud controls and arrears billing.
- **Elasticsearch now:** deferred until volume requires it; the reach-token contract is designed so the swap does not change the Shop query.
- **Local-radius default for every listing:** not recommended; see 4.1.
- **Hosting fully free or charged for subdomains too:** open product choice; recommendation is free subdomain, paid custom domain.
- **Separate billing code in each plugin:** rejected, duplication and cross-plugin writes.

---

## Consequences

- ADR-002 is amended: "zero commission" means zero percentage commission, and the optional fixed per-order fee charged to sellers is an explicit, flag-controlled exception, off until Finance approves.
- A fifth plugin enters the target layout; ARCHITECTURE is amended once accepted.
- The marketplace default changes from "show everything" to "show what is reachable", for location-bound listings. This needs a pilot and clear buyer prompts for location.
- Sellers gain a statement, entitlements and campaign view; Super Admin gains the Portal revenue section.
- New reach Facet and tokens must be excluded from seller edit paths (ADR-012 amendment).
- Reach and ads depend on new geo data capture (seller and buyer) that has privacy implications.

---

## Validation

**Foundation**
- Every service flag off: no accrual, no UI, no change in marketplace behaviour.
- Ledger entries are append-only; duplicate `idempotencyKey` is a no-op; a retry never double-charges.
- Entitlements are issued only after `PaymentSettled`, once per OrderLine.

**Per-order fee**
- A three-seller cart creates three seller Orders and exactly three entries, each at that seller's effective rate; the buyer's totals are unchanged.
- Seller-storefront Orders create no entry.
- An override changes only future entries; past entries keep their rate snapshot.
- A failing fee job does not affect the placed Order; the nightly reconcile creates the missing entry once.
- Cancellation before fulfilment creates a `REVERSAL` per the chosen rule.
- Overdue invoice moves marketplace listings to hold and nothing else.

**Reach**
- A buyer 4 km away sees a 5 km-radius seller's product; at 6 km they do not; with a paid 15 km tier they do.
- With no buyer location only national-reach listings and a location prompt appear.
- Online and digital listings are visible at any distance under the default.
- Paging and totals are correct with reach filtering applied.
- A seller cannot attach, edit or remove a `reach` Facet value by any API; policy rejects it.
- A campaign's `national` token disappears within one task interval after it ends.
- A buyer outside the radius cannot check out a location-bound product reached by direct link; an online listing is unaffected.
- A seller moving their pin triggers the audit record and rate limit.
- The reach Facet never appears in Shop facet lists.
- Sponsored slots are labelled, respect capacity, and pause for suspended sellers.

**Hosting**
- A host without a verified TXT proof cannot become `ACTIVE`.
- A hostname bound to another seller is rejected.
- After `paidThrough` plus grace the host returns 404 and the Channel token is never resolved from the request.
- Certificate issuance is refused for any hostname without a non-disabled binding.
- G-STORE passes before activation.

**BBB**
- Buying during an active grant extends the term; the reminder fires; no automatic charge is ever created.

---

## Open gates

| Gate | Owner |
|---|---|
| GST/tax treatment, SAC codes, invoice issuer and format for each service | Finance / Legal |
| Whether fee netting from Route transfers is acceptable; whether any balance model is acceptable | Finance / Legal |
| Sponsored-content disclosure wording and ad moderation rules | Legal / Product |
| Buyer and seller location consent and retention (privacy law) | Legal |
| Apply the local-radius default to online/digital listings or not (4.1) | Product |
| Rate card: default per-order fee (₹5 proposed), BBB, reach tiers, placements, hosting | Product / Finance |
| Fee reversal rule on cancellation/refund; non-payment thresholds | Product / Finance |
| Platform-owned line handling in `OrderSellerStrategy` for portal purchases (ADR-013 §3) | Architecture |
| Pincode-to-coordinates dataset and licence; geocoding provider | Engineering |
| Seller count threshold at which search moves to Elasticsearch | Engineering |
| Slot capacities per placement; proration/refund of unused ad or plan time | Product |
| Hosting: edge/certificate product, grace length, free-subdomain policy | Operations |
| Acceptance of a fifth plugin (`PortalServicesPlugin`) | Architecture |

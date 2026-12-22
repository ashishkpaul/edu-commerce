# ADR-014 — Optional Portal Revenue Services

**Status:** Accepted as a direction (10 December 2026); money-handling and tax paths are held by the Legal/Finance gates below  
**Date:** 9 December 2026  
**Owners:** Product / Finance / Architecture / Operations  
**Releases:** 1.1+ (see Release plan)  
**Scheduling note (12 Dec 2026, DEC-064):** reach, ads, hosting plans and the Elasticsearch community plugin are built after the 1.0 payments, reviews and free-room scope  
**Reference (study only):** BuyLits (`ashishkpaul/buylits`), not a dependency  
**Amended by:** [ADR-015](ADR-015-seller-compliance-and-operational-standards.md) §3 — local reach is by **serviceable pin codes**, not a radius. Where this ADR says radius, coordinates, geocoding or distance, ADR-015 §3 governs  
**Amended (19 Dec 2026, DEC-088, accepted as direction; implementation gated):** §2a BBB plan tiers. Acceptance does not authorise payment work (`PORTAL_SERVICE` needs the owner's separate approval), Finance or Legal sign-off, or a production release  
**Related:** ADR-002 (zero commission), ADR-005/006 (BBB), ADR-007 (Dashboard), ADR-011 (physical goods), ADR-012 (taxonomy), ADR-013 (storefronts and checkout)

---

## Context

ADR-002 keeps registration, listing and seller-to-buyer sales free of percentage commission and says the platform monetises *optional infrastructure*. Four optional services are now proposed. Each is opt-in, none blocks a seller from selling:

1. BBB room capacity on a monthly basis.
2. A fixed per-order marketplace fee, charged to the **seller**, never to the buyer.
3. Paid visibility: by default a location-bound product is visible only to buyers in the seller's serviceable area (originally proposed as a 5 km radius around the stock location; replaced by serviceable pin codes, see ADR-015 §3); sellers pay to reach wider audiences and to be promoted in search, featured collections and banners.
4. Paid hosting plans for a seller-branded storefront on the seller's own domain.

The platform has no delivery system, so a seller can only serve buyers they can reach themselves; the default local area reflects that.

### Reference implementation studied: BuyLits

`ashishkpaul/buylits` (Vendure 3.5.x with Elasticsearch 9, Juspay) already built much of this and is used here as a **design reference only**: no code is copied and it is not a dependency (same stance as the Pinelab plugins). Files read: `src/es9-config/es9.ts`, `SEARCH-PIPELINE.md`, and the plugins `seller-geo`, `seller-promotion`, `multivendor-plugin`, `search-sync`, `bigbluebutton-plugin`.

| BuyLits practice | Adopted here? |
|---|---|
| Elasticsearch reads only **projected** fields (seller status, geo point, promotion boost on Product/variant custom fields); it never queries Seller or StockLocation tables at search time | **Yes**, as the rule for any search index (§4.3) |
| Geo point of the seller's `StockLocation`, buyer `customerLat/customerLon` on the search input, `geo_distance` filter in `mapQuery`, `mapSort` by distance, `function_score` for promotion ranking | **Partly.** `mapQuery` and `function_score` yes (option A, §4.3); the geo point and distance sort **no**, replaced by pin-code matching (ADR-015 §3) |
| Buyer location in the search input is a *visibility hint*; enforcement uses server-side persisted location (shipping address, then session) | **Yes**, mandatory, using the buyer's pincode |
| `StockLocation` custom fields `latitude`, `longitude`, `postalCode`, `city`; per-seller radius override as a Seller custom field | **No** (ADR-015 §3): a `PincodeRegion` table and a `SellerServiceArea` table instead; no coordinates collected |
| No buyer coordinates returns no results | **No**. Right for a pure local-goods marketplace, wrong for a mixed catalog with online services; we return national-reach listings and prompt for a location |
| Radius enforced by a Nest interceptor matching GraphQL field names `addItemToOrder` and `transitionOrderToState` | **No**. Use Vendure's `OrderInterceptor` and an `OrderProcess` guard (§4.3); the field-name interceptor does not cover `adjustOrderLine` |
| A circuity factor (1.4) applied at enforcement but not in the ES filter, so a product can be visible and then rejected at add-to-cart | **No**. One function for both discovery and checkout, `isServiceable` (ADR-015 §3.4); there is no distance to disagree about |
| Campaign state machine `DRAFT → PENDING_PAYMENT → ACTIVE ↔ PAUSED → EXPIRED/CANCELLED`, campaign changes projected to Product fields and reindexed in scope by a worker job, expiry cron every 10 minutes | **Yes** (§4.4) |
| Bid and quality weighted ranking, CPC/CPM/budget billing, double-entry ad ledger with INTENT/HOLD/DEBIT/RELEASE entries, seller top-up accounts, attribution | **Later, separately** (§4.4): needs a stored balance |
| Marketplace fee as a **negative `Surcharge` on the split seller Order** in `afterSellerOrdersCreated`, then the seller's connected payment for the reduced total, plus payout records and a refund listener | **Yes** as the netting option (§3), fixed amount instead of a percentage |
| BBB capacity sold as a Vendure product whose `FulfillmentHandler` (`bbb-access-fulfillment`, args hours and validity days) creates the grant idempotently per OrderLine | **Yes** (§1) |

### What Vendure gives us, and what it does not (checked against Vendure `master`, 9 Dec 2026)

| Vendure behaviour | Source | Consequence here |
|---|---|---|
| `Surcharge` changes the total of the Order it is on. On an Order the buyer pays (the aggregate, or an Order on a seller storefront) that changes the buyer's price. On a **split seller Order** it changes only what that Order is worth; the Vendure multivendor example and BuyLits add a negative platform-fee Surcharge there in `afterSellerOrdersCreated` before creating the seller's payment | `order.entity.ts`, multivendor example `mv-order-seller-strategy.ts` | Not on buyer-paid Orders. On split seller Orders it is the Vendure-native way to net a seller-borne fee (§3), subject to Finance/Legal |
| `OrderSellerStrategy.afterSellerOrdersCreated` runs after the buyer has been charged and seller Orders exist | `order-seller-strategy.ts`, `order-splitter.ts` (ADR-013 §3) | The natural trigger for per-order fee accrual, but it must never throw or block: the buyer is already charged |
| `SearchInput` has `term`, facet filters, collection filters, sort by name/price, paging. No geo, seller or channel filter | `common-types.graphql` | Distance and seller reach cannot be expressed natively; a custom layer is required |
| The default search strategy is chosen by database type and is not a public configuration point | `search-strategy/*`, `default-search-plugin.ts` | We cannot swap in a geo-aware strategy inside the default plugin |
| `ElasticsearchPlugin` is no longer in the Vendure monorepo: it is the **community** package `@vendure-community/elasticsearch-plugin` (`vendurehq/community-plugins`), and implements the same Shop `search` schema as the default plugin | `docs/guides/core-concepts/search` | Option A in §4.3 depends on a community-supported plugin; its extension points (`mapQuery`, `mapSort`, `scriptFields`, custom variant mappings) are observed in BuyLits, not verified in its source here |
| Private Facet values are indexed in `facetValueIds`, are usable in `facetValueFilters`, and are hidden from the Shop API facet list (`isPrivate` filtered in the search resolver) | `indexer.controller.ts`, `fulltext-search.resolver.ts` | A private "reach" Facet can carry visibility tokens through the **native** search, keeping relevance, paging and counts |
| `StockLocation` is ChannelAware, has `name`, `description` and supports custom fields; it has no coordinates | `stock-location.entity.ts` | Not needed under the pin-code model (ADR-015 §3); the ship-from pincode is already a Seller custom field (ADR-011 §5) |
| `ShippingEligibilityChecker.check(ctx, order, args, method)` can read the order's shipping address | `shipping-eligibility-checker.ts` | Purchase eligibility for location-bound listings can be enforced at checkout |
| Orders may hold several Payments; Dashboard has `routes`, `navSections`, `pageBlocks`, `dataTables`, `detailForms`, `widgets`, `alerts` | `order.service.ts`, `extension-api-types.ts` | Super Admin controls are Dashboard extensions (ADR-007) |

Not verified here: the Elasticsearch community plugin's API against the version we would install, Razorpay product behaviour, and tax treatment (Finance/Legal).

---

## Decision

### 0. Principles

1. **Every service is optional and off by default.** A runtime flag per service (settings store, ADR-005) gates UI, accrual and enforcement. With a flag off there is no charge and no behaviour change.
2. **The free path is unchanged.** Registration, listing, seller storefront on a platform subdomain and 0% percentage commission stay as in ADR-002.
3. **Sellers are charged, buyers are not.** No buyer-facing line and no change to what the buyer pays. No `Surcharge` on any Order the buyer pays; a negative `Surcharge` on a split seller Order is allowed only as the netting mechanism in §3.
4. **Money records are append-only.** Charges, credits and reversals are ledger entries with idempotency keys; corrections are new entries.
5. **No stored-value balance in v1.** Optional services are sold as fixed-term prepaid purchases, and the per-order fee is netted at settlement or invoiced in arrears. A budget, bid or pay-per-click model needs a seller balance (BuyLits uses top-ups and hold/release ledger entries); that is a later, separate decision with Finance/Legal.
6. **Prices and rates are data, not code.** Rate card, defaults and per-seller overrides are edited by Super Admin in the Dashboard with an audit trail.

### 1. Shared foundation: `PortalServicesPlugin` (fifth plugin, decision D5)

The services share catalog, entitlement, ledger and invoice logic. Putting that in each of `SellerMarketplacePlugin` and `BigBlueButtonPlugin` would duplicate it and create cross-plugin table writes, which ARCHITECTURE forbids. A new plugin is proposed; this amends the "four-plugin target" and needs acceptance. Plugins talk through DTOs and events only.

| Entity | Purpose |
|---|---|
| `PortalPrice` | Rate card: service code, plan code, amount (paise), term, `effectiveFrom/To`. The default price of each service lives here |
| `SellerPriceOverride` | Negotiated rate for one seller and service, with `effectiveFrom/To`, reason, created-by. Never edited in place; a change ends the old row and starts a new one |
| `SellerLedgerEntry` | Append-only: seller, service, kind `CHARGE | CREDIT | REVERSAL | ADJUSTMENT`, amount, rate snapshot, reference (type and id), `idempotencyKey` (unique), `occurredAt`, status `OPEN | INVOICED | SETTLED` |
| `SellerInvoice` (+ lines) | Monthly statement for arrears items: period, amount, tax lines, status, payment reference |
| `PortalEntitlement` | What a seller currently holds: service, plan, `startsAt`, `endsAt`, source (purchase Order line, complimentary, migration). Consumed by BBB, hosting and reach |

**Purchases (prepaid items).** Fixed-term items (BBB capacity, reach tiers, ad placements, hosting plans) are bought in a **separate billing flow** (decision D6): from the seller Dashboard, in a platform-owned billing Channel, paid with the platform's own Razorpay merchant, never mixed with buyer carts, as ADR-006 already specifies for room grants. Entitlements are issued by a Vendure `FulfillmentHandler` (the BuyLits `bbb-access-fulfillment` pattern: arguments for units and validity days, one entitlement per OrderLine, idempotent), with an automatic fulfillment created when the Order reaches `PaymentSettled`. This keeps Vendure's Fulfillment record as the audit trail and matches the services fulfillment handler already planned in ADR-011. Browser redirects never grant entitlements.

Because portal purchases use their own billing Channel and flow, they never enter the marketplace cart, so ADR-013 §3's rule that a line with no seller Channel is a boundary failure is untouched. How a seller Administrator becomes the purchaser (a linked Customer record, or a draft Order created by the platform) and how the payment link works is an Architecture spike that must finish before Task 7.2.

**Launch state (decision D9).** Every service flag is off and every price in the rate card is blank until Finance enters prices in the Super Admin rate card; nothing can be charged by accident. The ₹5 per-order fee remains the proposed default and runs in `SHADOW` mode first.

### 2. Service A: BBB room capacity, monthly

This is the existing `BbbRoomGrant` of ADR-006 (30-day term, paid platform Order, no auto-renew). Additions:

- Super Admin sets price and plan variants in the rate card (e.g. capacity tiers), not in code. *(Proposed, §2a: for plans the `ProductVariant` is the only price and the rate card is not used for them.)*
- Buying while a grant is active **extends** it: new term starts at `max(now, current endsAt)`.
- A renewal reminder notification goes out before expiry (ADR-009 pattern). It is a reminder, not an auto-charge.
- Auto-renewal is **not** introduced. It would need Razorpay recurring mandates and an amendment of ADR-002's rejected alternative.

#### 2a. BBB plan tiers *(Amendment, 19 Dec 2026, DEC-088, accepted as direction; implementation gated)*

The direction below is accepted. The seat limits, prices and tax treatment in it are **provisional**, and it does **not** authorise the payments change it names (the `PORTAL_SERVICE` purpose needs the owner's separate approval).

| Accepted architectural direction | Still gated, not authorised |
|---|---|
| Shared Channel seat pool and per-meeting limits | Actual safe seat limits and load-test results |
| Channel and server reservation model | The exact multi-server lock and candidate scheme |
| BBB-owned operational grant | Event durability check and the reconciliation implementation |
| `ProductVariant` as the only price source | Actual plan prices, GST and cost validation |
| One effective plan per Channel | Launch approval |
| Immediate expiry and a retention-only window | Production readiness |
| One moderator per meeting at launch | BBB moderator-count verification |
| A platform-owned payment route, in principle | `PORTAL_SERVICE` implementation and its separate approval |

Each implementation task names the gates it needs and closes them before coding that capability.

Service A sells a **plan** instead of one room slot. Unchanged from §2: 30 days prepaid, extension rule, no auto-renewal, platform Razorpay merchant, entitlement issued when the Order reaches `PaymentSettled`.

**Plan specification and price are different things.**

| Thing | Authoritative for | Notes |
|---|---|---|
| `ProductVariant` in the platform billing Channel | The customer-facing price | The only editable price. `PortalPrice` is **not** used for plans (it still serves the other services). Variants stay unpriced and disabled until Finance signs off (D9) |
| Plan specification (name to be settled in the task plan so it is not confused with the rate card; it holds no price) | `roomSlots`, `seatPool`, `perMeetingSeats`, `webcamCap`, term in days | Edited by Super Admin, keyed to the variant. Where it is stored is decided in the task plan |
| Purchased grant | What this Channel actually bought | Immutable snapshot of the specification, the price actually paid and the tax details, plus the Order line it came from |

| Attribute | Meaning |
|---|---|
| `roomSlots` | Persistent paid rooms the Channel may keep active |
| `seatPool` | Attendees in the Channel's paid meetings at the same moment, all rooms together. Moderators are not counted |
| `perMeetingSeats` | The most attendees one meeting may have. Proposed 100 for the two largest plans, pending load testing; never larger than the single-meeting size the load test proves |
| `webcamCap` | Most webcams at once in one meeting |

**Delivery contract.** `PortalServicesPlugin` issues the entitlement as in §1 and publishes a **versioned event** (ids and plain values only, ADR-019 event rules) carrying the plan attributes and the Order line id. `BigBlueButtonPlugin` consumes that event and creates **its own** plan grant, idempotent on the Order line id. The `PortalEntitlement` stays the commercial record; the BBB grant is the operational record that room and seat enforcement trust. BBB never reads another plugin's entity or repository, and it enforces its own grant invariants. Lost or late events and the reconciliation that repairs them are in ADR-006.

**Payment prerequisite (named, not authorised).** The Razorpay plugin knows two purposes, `MARKETPLACE_AGGREGATE` and `SELLER_DIRECT`, and treats every non-Default Channel Order as `SELLER_DIRECT` with the seller's credentials (checked 19 Dec 2026 in `razorpay-checkout.service.ts`). A billing-Channel Order would therefore be charged to the wrong merchant. Plans need a third purpose, **`PORTAL_SERVICE`**, that routes to the platform merchant and keeps the billing Channel's Order context. It must reuse the existing Razorpay webhook inbox and its recovery process; a second inbox is not allowed. This, with the billing-Channel spike in the gates, is a prerequisite for plans and needs its own approval.

**One effective plan per Channel.** Capacities from different purchases are never added together; every purchase stays as an immutable historical grant.

- Same plan again: extends, starting at `max(now, current endsAt)`.
- Higher plan: becomes effective at settlement and replaces the lower grant, which is kept as history. What happens to unused days is a Finance decision; D8 (no refund of unused time, audited manual credit for a platform fault) stands until then.
- Lower plan while a higher one is running: queued, and it becomes effective **at the moment the higher term ends**, with no gap. The retention window below applies only when nothing is bought.

**Room ceiling and the sale.** `maxBbbRoomsPerSeller` stays a platform safety ceiling (runtime default 1, range 1 to 50, DEC-081; the fixed five-room ceiling of ADR-006 is replaced by this setting). A plan is **not sold** while the ceiling is below its `roomSlots`, so nobody pays for seven rooms and receives five. Lowering the ceiling later never reduces a grant already bought; it only blocks new sales of plans above it.

**End of term.** At `endsAt` new paid meetings are refused immediately and running meetings finish. For a **three-day renewal retention window** (a setting) the seller's room configuration and slot assignments are kept, and a verified renewal restores them. No meeting access is given in that window. After it the rooms stay (nothing is deleted), the slots are released, and a later purchase lets the seller choose which rooms to activate. Rooms above a smaller plan's slot count are made inactive the same way.

**Reminders** (proposed 7, 3 and 1 days before `endsAt`) go to the seller administrator's verified email through the email event handler. Attendee email is not part of plans.

**What stays.** ADR-002 item 7 and its rejected alternative already say "prepaid, fixed-term, non-auto-renewing", so ADR-002 does not change. Only a later move to auto-debit (UPI AutoPay or card mandates; RBI e-mandate rules to confirm with Razorpay) would amend it.

**Why this should keep customers (to be tested, not assumed).** One predictable price; rooms, invite links and history make leaving costly; reminders come before the lapse; the retention window protects a seller's setup without giving away infrastructure; the free room leads to paying. The risk is sellers who forget to renew. The pilot must measure free-to-paid conversion, the 30-day renewal rate, renewals after a reminder, peak-hour seat use against `seatPool`, and cost per seat-hour. Finance and Product set the pass marks; none is set here.

**Illustrative starting point for Finance (not a decision; D9 keeps every price blank).** Lower end of each earlier range; GST treatment, cost and margin are unvalidated:

| Plan | Rooms | `seatPool` | `perMeetingSeats` | Illustrative monthly price |
|---|---:|---:|---:|---:|
| *Free: the existing ADR-005 allowance, not a plan and not part of any seat pool* | 1 free | n/a | n/a | ₹0 |
| Tutor | 1 | 25 | 25 | ₹399 |
| Small academy | 3 | 75 | 75 | ₹1,099 |
| Academy | 5 | 125 | 100 | ₹1,799 |
| Institute | 7 | 175 | 100 | ₹2,499 |

That is about ₹14 to ₹16 per seat. A 175-seat pool is a commercial target, not a promise: it does not allow a 175-person meeting, and no figure here is a tested guarantee. Whether a price includes GST (18% would leave about ₹338 of ₹399) must be settled first.

### 3. Service B: fixed per-order marketplace fee, charged to the seller

**Scope.** The fee applies only to split seller Orders created by marketplace (Default Channel) checkout. Orders on a seller's own storefront never touch the marketplace and carry no fee. Interpretation to confirm: "multi-seller storefront" means the marketplace storefront, not "an order that contains several sellers".

**Unit.** One fixed amount per **seller Order** (not per aggregate, not per line). A cart with three sellers creates three seller Orders and three separate fees, each charged to its own seller. Initial default ₹5, a rate-card value that can be ₹0; zero-total and non-prepaid items (postpaid enquiries) carry no fee.

**Rate control.** Effective rate = active `SellerPriceOverride` for the seller if any, else the rate-card default. The rate used is copied onto the ledger entry. The Super Admin UI (section 7) shows the default, every override, its history, and who changed it and why.

**Fee mode** (a runtime setting): `SHADOW`, `NETTED` or `INVOICED`.

| Mode | What happens | Notes |
|---|---|---|
| `SHADOW` (start here) | Ledger entry only; nothing is deducted or invoiced | Validates volumes and reconciliation before anyone is charged |
| `NETTED` (target mode; needs Finance/Legal approval before it goes live) | In `afterSellerOrdersCreated`, a negative fixed-amount `Surcharge` (SKU `PLATFORM-ORDER-FEE`) is added to the **seller Order**, adjustments are re-applied, and the seller's payment is created for the reduced total. The aggregate and the buyer's charge are untouched. A ledger entry records the fee for reporting and the tax invoice | This is the Vendure multivendor example and BuyLits mechanism, with a fixed amount instead of a percentage. No receivable, so no overdue handling. It means the platform retains the fee from settlement, which changes the "pass-through" description in ADR-013 §2, so it needs Finance/Legal approval |
| `INVOICED` (fallback) | Ledger entry; monthly `SellerInvoice` in arrears, payable through the platform Razorpay merchant | For sellers not on connected settlement, or if netting is rejected. Needs overdue handling: reminder, then a *marketplace listing hold* (seller's products leave marketplace search); never account suspension, never blocking existing Orders, never touching the seller's own storefront |

**Accrual rules (all modes).**
- Ledger key `ORDER_FEE:<sellerOrderId>`, written idempotently by a job. A nightly reconcile finds seller Orders without an entry and creates it once, so a lost job cannot lose revenue or double-charge.
- The hook runs after the buyer has been charged. In `NETTED` mode the Surcharge step is part of the seller-payment step, which must be retryable and idempotent; BuyLits throws an `InternalServerError` from this hook on failure, which leaves a paid aggregate with incomplete seller Orders. Failure handling for the seller-payment step is part of the ADR-013 §8 gate.
- Refunds: a refund of a seller Order must account for the fee (BuyLits' refund listener computes the seller's share as the line total minus the fee). **Decision D3:** if a seller Order is cancelled before it is fulfilled, the fee is reversed in full (a `REVERSAL` ledger entry, and in `NETTED` mode the Surcharge is removed or refunded with the Order), so there is no hidden cancellation fee.

### 4. Service C: reach and advertising

#### 4.1 Where local reach applies

> **Amended by ADR-015 §3.** The original 5 km radius is replaced by serviceable pin codes. The rules below keep their intent; the mechanism is in ADR-015.

A local default is right for what it protects (a seller serving buyers they can reach) but wrong if applied to everything:

- **Apply the local default to location-bound listings only**: `PHYSICAL_GOODS` and in-person services. Online, live-online and digital listings, which are the core Saa9vi offering for coaching sellers, default to **national reach**. Otherwise an online course would be invisible outside a few pin codes and paid reach would become a tax on the core product.
- The default per classification is a Super Admin setting (`LOCAL_SERVICE_AREA` or `NATIONAL`). If you want every listing local, set it so; the mechanism supports either.
- **Discovery and purchase must agree.** Without delivery, a buyer outside a seller's service area who arrives by direct link must not be able to buy goods the seller cannot deliver. The same `isServiceable` function backs search and checkout (ADR-015 §3.4). Online and digital listings have no such restriction.
- **Own storefronts are unaffected.** On a seller's own host (ADR-013 §6) every buyer who arrives sees that seller's products; delivery limits there are the seller's own shipping methods (ADR-011). Reach rules apply to marketplace discovery only.

#### 4.2 Model

Defined in ADR-015 §3. In summary: the free local area is the seller's ship-from pincode plus a small number of pin codes the seller chooses (`SellerServiceArea`); paid reach, sold through this ADR's rate card and entitlements, is extra-pincode packs, then district, state or national scope; a promoted product can be made nationally visible for a period through a campaign (§4.4). The buyer's location is a validated pincode held server-side; no coordinates or geocoding are used.

#### 4.3 Implementation on Vendure

Two ways to build the marketplace search. The shared rules come first.

**Shared rules (both options).**
- **Projection, not joins.** The search index holds only projected fields: seller operational status, marketplace hold flag, service pin codes, district and state scope codes, national-reach flag, promotion boost. Search never reads Seller or service-area tables at query time. Projections update on events and trigger a **scoped** reindex of the affected products in the worker, not a full reindex (BuyLits `search-sync` pattern).
- **Discovery is a hint, enforcement is authoritative.** A buyer location in a search input only filters what is shown. Enforcement uses the persisted pincode (order shipping address, else the session value) and never a request argument.
- **Enforcement with Vendure extension points:** `OrderInterceptor` for add, adjust and remove of lines; an `OrderProcess` guard for the move to `ArrangingPayment` on the aggregate, per seller group (ADR-013 §5); and the seller-scoped shipping eligibility checker (ADR-011). All call the same `isServiceable` function as discovery (ADR-015 §3.4).
- **Sellers must never set reach data.** Service-area rows beyond the free allowance, scopes and entitlements are written only by a system service under a platform context. `ServiceListingPolicy` (ADR-012) rejects any seller-supplied reach value, and seller Roles cannot edit them. A seller who could would grant themselves national visibility.

**Option A, recommended for the reach phase: Elasticsearch (community plugin) with a projection.**
- `mapQuery`: filter on seller eligibility (active, not on hold) AND (national-reach flag OR `servicePincodes` contains the buyer pincode OR the seller's district or state scope contains the buyer's district or state). No buyer pincode gives national-reach listings only.
- `mapSort`: relevance by default, with an optional boost for the buyer's own pincode. Sponsored boost through `function_score` with a capped weight, so paid boost cannot fully override relevance (§4.4).
- Gives rank boosting and scale. Costs: an Elasticsearch cluster to operate, a reindex pipeline, and a community-supported plugin whose API must be verified against the installed version. BuyLits is the proof that it runs; it was built on Vendure 3.5.x, and Saa9vi is on 3.9.0.

**Option B, stopgap if Elasticsearch is not adopted: private Facet tokens on native search.**
- A system Facet `reach` with `isPrivate: true` and values `seller:<sellerId>` and `national`. A Shop query `marketplaceSearch(input)` takes the buyer pincode from the session, resolves the sellers whose service area or scope covers it with one indexed lookup, and calls the native search with `facetValueFilters` = the buyer's filters AND (`seller:<id>` for those sellers OR `national`). Private values are indexed, filterable and hidden from Shop facet lists (checked in core source).
- No rank boost, so paid placement is slots only; the reachable-seller list grows with seller count (fine for launch scale). The Shop query contract is the same as Option A, so moving to A later does not change the storefront.

**Decision D1:** Option A (Elasticsearch, community plugin) is adopted for the reach phase, because sponsored ranking is a revenue line and BuyLits shows the pattern works. Option B remains only as a stopgap if the plugin or cluster is not ready. Still open: verify the plugin API against Vendure 3.9.0 and decide cluster hosting.

#### 4.4 Paid placements and campaigns

| Placement | Behaviour |
|---|---|
| `SEARCH_BOOST` | Option A: a capped `function_score` boost on the product's results. Option B: labelled sponsored slots in the results page instead, because native search cannot rank |
| `COLLECTION_FEATURED` | Featured slot on a Collection page, optionally including descendant Collections |
| `BANNER` | Home or collection banner with a creative (image, link), moderated before it goes live |

- **Lifecycle** (adopted from BuyLits): `DRAFT → PENDING_PAYMENT → ACTIVE ↔ PAUSED → EXPIRED` or `CANCELLED`, with renewal from `EXPIRED`. `PENDING_PAYMENT → ACTIVE` happens only from a verified `PaymentSettled`, never from a browser redirect.
- **Pricing v1:** a fixed price per placement per time window from the rate card, with slot capacity where slots apply. Boost is a small set of **fixed levels** (for example three) mapped to capped weights set in Super Admin; sellers do not bid.
- **Projection:** a campaign state change emits an event, a projection updates the product's boost and flags, and a scoped reindex follows. A scheduled expiry task runs at most every 10 minutes (BuyLits uses 10); a campaign therefore ends in search within that interval. Product pages, direct links and the seller's own storefront are unaffected.
- **Reporting:** impressions and clicks as append-only events, aggregated for the seller's report.
- **Rules:** always labelled "Sponsored"; creatives and products pass moderation (ADR-007 queue); a suspended seller's campaigns pause; unused paid time is not refunded (decision D8).
- **Later, separate ADR (C2):** budget, bid, CPC and CPM models. BuyLits needed a seller billing account with top-ups, a hold/release/debit ledger, pacing, attribution and analytics rollups for them. That requires a stored balance, so it waits for the Finance/Legal decision in principle 5.

### 5. Service D: hosting plans for branded storefronts

Builds on ADR-013 §6 and does not weaken any of its invariants.

- **Free tier:** a platform subdomain per seller (for example `<code>.saa9vi.com`). **Paid tier:** the seller's own domain. This keeps ADR-002's free promise and charges for the custom domain only. Decision D7: charging for the subdomain too was rejected.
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
| Reach and ads | Default reach per classification, free pin-code allowance, pincode packs and scopes, slot capacity, campaign calendar, moderation queue |
| Hosting | Bindings, DNS and TLS status, grace, force-disable |
| Statements | Invoices, payment status, listing-hold actions |
| Ledger | Read-only explorer with filters, export, manual adjustment with reason |

Sellers see their own statements, entitlements, campaigns and hosting in the seller Dashboard, read-only for money records, and cannot see other sellers' data.

### 8. Release plan

1. **Foundation:** plugin, rate card, ledger, flags, Super Admin screens, platform-line handling in ADR-013.
2. **A. BBB monthly:** rides on ADR-006 (cheapest; first real use of the entitlement path).
3. **B. Per-order fee in `SHADOW` mode,** then `NETTED` (or `INVOICED`) once reconciled and approved by Finance/Legal.
4. **D. Hosting:** after gate G-STORE and ADR-013 seller-host work.
5. **C. Reach and ads**, in steps because it changes the marketplace's default behaviour:
   1. location fields, projection, `marketplaceSearch` (Option A or B), enforcement, pilot;
   2. paid reach tiers;
   3. campaigns with fixed boost levels and placements;
   4. budget/bid/CPC models, only through a new ADR.

---

## Alternatives considered

- **`Surcharge` on a buyer-paid Order for the fee:** rejected, it changes the buyer's price. A negative `Surcharge` on the split seller Order is the netting mechanism instead.
- **Fee netted from the seller's settlement:** now the recommended default mode (`NETTED`), pending Finance/Legal, because the Vendure multivendor example and BuyLits show it working natively and it avoids receivables. `INVOICED` stays as the fallback.
- **Seller prepaid balance in v1:** rejected for now, stored-value and regulatory exposure. Fixed-term purchases and netting or invoicing instead. Needed later for budget/CPC.
- **Post-filter search results by location in application code:** rejected, breaks paging and totals.
- **Radius around the stock location (the first version of this ADR):** replaced by serviceable pin codes (ADR-015 §3); it needed coordinates, a geocoding provider and a distance rule shared by two code paths.
- **Rank boosting in the default search plugin:** not possible; use sponsored slots there. With Elasticsearch a capped `function_score` boost is allowed (§4.3).
- **Auction, bids or pay-per-click in v1:** deferred to a later ADR; needs a seller balance, pacing, fraud controls and attribution.
- **Elasticsearch from day one for all search:** not required; it is adopted for the reach phase only (D1), and Option B keeps the Shop contract identical so the switch is invisible to the storefront.
- **Local default for every listing, and zero results without a buyer location (the BuyLits behaviour):** not recommended for a mixed catalog; see 4.1.
- **Nest interceptor keyed on GraphQL field names for enforcement (BuyLits):** rejected; `OrderInterceptor` plus an `OrderProcess` guard cover add and adjust and are documented extension points.
- **Hosting fully free or charged for subdomains too:** open product choice; recommendation is free subdomain, paid custom domain.
- **Separate billing code in each plugin:** rejected, duplication and cross-plugin writes.

---

## Consequences

- ADR-002 is amended: "zero commission" means zero percentage commission, and the optional fixed per-order fee charged to sellers is an explicit, flag-controlled exception, off until Finance approves.
- A fifth plugin enters the target layout; ARCHITECTURE is amended once accepted.
- The marketplace default changes from "show everything" to "show what is reachable", for location-bound listings. This needs a pilot and clear buyer prompts for location.
- Sellers gain a statement, entitlements and campaign view; Super Admin gains the Portal revenue section.
- Reach fields and tokens must be excluded from seller edit paths (ADR-012 amendment).
- Option A adds Elasticsearch and a community plugin to the platform; Option B does not but cannot rank.
- `NETTED` mode changes settlement from pure pass-through to pass-through minus a fixed fee.
- Reach and ads depend on new geo data capture (seller and buyer) that has privacy implications.

---

## Validation

**Foundation**
- Every service flag off: no accrual, no UI, no change in marketplace behaviour.
- Ledger entries are append-only; duplicate `idempotencyKey` is a no-op; a retry never double-charges.
- Entitlements are issued only after `PaymentSettled`, by the fulfillment handler, once per OrderLine, and a repeated fulfillment creates no second entitlement.

**Per-order fee**
- A three-seller cart creates three seller Orders and exactly three entries, each at that seller's effective rate; the buyer's totals are unchanged.
- Seller-storefront Orders create no entry.
- An override changes only future entries; past entries keep their rate snapshot.
- A failing fee job does not affect the placed Order; the nightly reconcile creates the missing entry once.
- `NETTED`: the seller's payment equals the seller Order total after the fee; the aggregate total and the buyer's Payment are unchanged; a retry of the seller-payment step never deducts the fee twice.
- `SHADOW`: no Surcharge and no invoice, ledger entries only.
- Cancellation before fulfilment creates a `REVERSAL` per the chosen rule.
- `INVOICED`: an overdue invoice moves marketplace listings to hold and nothing else.

**Reach**
- Discovery and enforcement agree: every product shown to a buyer passes add-to-cart, and every rejected one was not shown (same `isServiceable` function; ADR-015 validation).
- Enforcement uses the persisted pincode only; changing the search arguments never changes what can be bought.
- `OrderInterceptor` rejects out-of-reach lines on both add and adjust.
- A buyer in a seller's service pin code sees the product; in another pin code they do not; with a purchased pack or scope covering it they do.
- With no buyer location only national-reach listings and a location prompt appear.
- Online and digital listings are visible in any pin code under the default.
- Paging and totals are correct with reach filtering applied.
- A seller cannot attach, edit or remove a `reach` Facet value by any API; policy rejects it.
- A campaign's `national` token disappears within one task interval after it ends.
- A buyer whose shipping-address pincode is outside the seller's service area cannot check out a location-bound product reached by direct link; an online listing is unaffected.
- Changing the service area triggers the audit record and rate limit (ADR-015 §3.2).
- Option B: the reach Facet never appears in Shop facet lists. Option A: boost is capped and relevance still orders equal-boost results.
- Campaign changes reindex only the affected products, and expiry lands within one task interval.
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

## Decisions (10 December 2026)

| # | Decision |
|---|---|
| D1 | Marketplace search for the reach phase uses Elasticsearch (community plugin), Option A (section 4.3) |
| D2 | Per-order fee mode: `SHADOW` first, then `NETTED`; `INVOICED` remains the fallback. `NETTED` goes live only after Finance/Legal approval |
| D3 | A fee is reversed in full when the seller Order is cancelled before fulfilment |
| D4 | Online, live-online and digital listings default to national reach (a Super Admin setting per classification can change it later) |
| D5 | `PortalServicesPlugin` is a separate fifth plugin |
| D6 | Portal purchases use a separate billing flow and a platform-owned billing Channel, not the marketplace cart |
| D7 | Hosting: free platform subdomain, paid custom domain, 7-day grace |
| D8 | Unused paid time is not refunded; a platform-fault outage can be credited by a manual, audited Super Admin adjustment |
| D9 | All services off and prices blank until Finance signs off; ₹5 per order is the proposed default in `SHADOW` mode |

---

## Open gates

| Gate | Owner | Blocks |
|---|---|---|
| GST/tax treatment, SAC codes, invoice issuer and format for each service | Finance / Legal | Charging any seller |
| Whether fee netting from seller settlement is acceptable; whether any seller balance (needed for budget/CPC) is acceptable | Finance / Legal | `NETTED` going live (`SHADOW` and `INVOICED` unaffected) |
| Sponsored-content disclosure wording and ad moderation rules ("Sponsored" label proposed) | Legal / Product | Campaign go-live |
| Pincode-only buyer location: consent and retention confirmation | Legal | Reach pilot |
| Rate card prices (blank at launch, D9) and slot capacities per placement | Finance / Product | Enabling each service |
| Non-payment thresholds for the `INVOICED` fallback | Product / Finance | `INVOICED` only |
| Billing-Channel purchase flow spike (section 1) | Architecture | Task 7.2 |
| Failure and retry design of the seller-payment step in `afterSellerOrdersCreated` (ADR-013 §8) | Architecture / Engineering | `NETTED` and the marketplace payment path |
| Elasticsearch community plugin API against Vendure 3.9.0; cluster hosting | Engineering / Operations | Reach phase |
| Pin-code reference dataset licence and refresh (ADR-015) | Engineering / Legal | Reach phase |
| Hosting: edge/certificate product | Operations | Hosting go-live |
| *(§2a, proposed)* Three separate load tests: one meeting at 25, 75 and 100 attendees; several meetings of one Channel at 75, 125 and 175 together; several Channels at once, with webcams, audio and screen sharing | Operations / Engineering | Publishing any plan |
| *(§2a, proposed)* Cost per seat-hour, price including or excluding GST, upgrade credit for unused days, length of the retention window | Finance / Product | Entering plan prices |
| *(§2a, proposed)* `PORTAL_SERVICE` payment purpose on the existing Razorpay inbox, plus the billing-Channel purchase spike | Architecture / Engineering, **owner approval** | Selling any plan |
| *(§2a, proposed)* Does BBB `maxParticipants` count moderators on our installed server (the API docs do not say)? | Engineering | The seat-to-limit mapping |

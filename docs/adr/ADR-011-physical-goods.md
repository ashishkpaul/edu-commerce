# ADR-011 — Physical Goods: Prepaid Shipped Listings

**Status:** Proposed  
**Date:** 7 December 2026  
**Owners:** Product / Architecture / Operations  
**Releases:** 1.1+ (design now; implement after ADR-012 taxonomy lands)  
**Extends:** [ADR-003](ADR-003-service-commerce.md) · **Related:** [ADR-004](ADR-004-buyer-engagement.md), [ADR-008](ADR-008-seller-onboarding-auto-provision.md), [ADR-012](ADR-012-seller-category-taxonomy.md), [ADR-013](ADR-013-storefront-deployment-and-channel-resolution.md) (storefront model; amends §3 below)

---

## Context

Release 1.0 supports three listing kinds: `PREPAID_SERVICE`, `POSTPAID_SERVICE` (enquiry only) and `DIGITAL_DOWNLOAD` (rejected in 1.0 until secure delivery exists). Sellers also need to sell **physical goods** — books, stationery, uniforms, lab kits, devices — that are shipped to the buyer.

Physical goods differ from services in ways that touch every layer: stock, shipping, tax, fulfillment tracking, returns, and review eligibility. This ADR extends the existing commerce model rather than replacing it, and uses Vendure primitives wherever they already exist.

### What the repository does today (verified 7 Dec 2026)

| Area | Current state | Consequence for physical goods |
|---|---|---|
| Classification | `ServiceClassification` enum has no physical value; `serviceClassification` Product custom field defaults to `PREPAID_SERVICE` when unset (`service-product.validator.ts`, `order-transition.guard.ts`) | A physical listing created today would be silently treated as a prepaid service and skip shipping/stock checks |
| Provisioning | `provisionSellerShippingMethod()` creates a **rate-0** shipping method (`default-shipping-calculator`, `rate: 0`) with handler `mixed-goods-services` if registered, else `manual-fulfillment`; `provisionSellerStockLocation()` creates one StockLocation; Channel is created with `trackInventory: false` | Free shipping by default; stock not tracked by default |
| `MixedFulfillmentPlugin` | **Deleted 12 Dec 2026** (DEC-064). It lived in `apps/server/src/plugins/mixed-fulfillment/` and was never registered in `vendure-config.ts`, so provisioning always fell back to `manual-fulfillment`. It adds a second axis (`ProductVariant.fulfillmentType`: `physical` / `digital_download` / `meeting` / `course`) that overlaps `serviceClassification` and `DeliveryMode` | Two competing classifications unless one is made authoritative |
| Checkout channel context | ADR-003 says "Order in seller Channel context throughout checkout", but the storefront sends the default-channel token for every call (`apps/storefront/src/platform/vendure/api.ts`; no caller passes `channelToken`) | Carts and checkout run in the **default** channel today |
| Payment boundary | `singleSellerOrderProcess` (`OrderProcess.onTransitionStart`) blocks entry to `ArrangingPayment`, `PaymentAuthorized`, `PaymentSettled` unless the Order has exactly one seller Channel, no `POSTPAID_SERVICE` line, and seller readiness allows prepaid payments. `SingleSellerOrderInterceptor` (`OrderInterceptor`) covers line add/adjust/remove only | Both controls exist and are distinct; neither inspects shipping |

### What Vendure provides (verified against core `master`)

*Version note: the installed version is 3.9.0 (`apps/server/package.json`). The checks below were made against core `master` in December 2026; [ADR-013](ADR-013-storefront-deployment-and-channel-resolution.md) records its split-behaviour checks on 3.8.2/3.8.3. Re-confirm any behaviour you rely on against the installed 3.9.0 when coding.*

- Shipping eligibility is evaluated by `ShippingEligibilityChecker.check(ctx, order, args, method)` — the fourth `method` argument lets a checker know **which** ShippingMethod is being tested.
- `ShippingMethodService.getActiveShippingMethods(ctx)` filters methods **only by the active Channel**. Items cannot be removed from the default Channel (`error.items-cannot-be-removed-from-default-channel`), so a seller's ShippingMethod is always visible to default-channel requests.
- `StockLocation`, `ShippingMethod` and `PaymentMethod` are `ChannelAware`. `TaxCategory`, `TaxRate` and `Zone` are **not** — tax configuration is global.
- The default `MultiChannelStockLocationStrategy` is used (not overridden in `vendure-config.ts`); `StockLocationService.defaultStockLocation(ctx)` prefers the oldest StockLocation of the active Channel.
- `Channel.trackInventory` is the **default for new ProductVariants**, overridable per variant (`GlobalFlag` `TRUE` / `FALSE` / `INHERIT`).
- `configureDefaultOrderProcess({ arrangingPaymentRequiresShipping: false })` allows orders without a shipping line.
- The default Order process already models `Shipped`, `Delivered`, `PartiallyShipped`, `PartiallyDelivered` states and Fulfillment records with a `trackingCode`.

---

## Decision

### 1. Classification

- Add `PHYSICAL_GOODS` to `ServiceClassification`. The enum name is kept to avoid migration churn; renaming to `ListingClassification` is optional and deferred.
- Add `SHIPPED` to `DeliveryMode`.
- `serviceClassification` remains the **single source of truth** for what a listing is. The deleted `MixedFulfillmentPlugin`'s `fulfillmentType` axis must not be reintroduced as a second one (see §7).
- `ServiceProductValidator` / `ServiceListingPolicy` enforce this matrix and **fail closed** (no silent default to `PREPAID_SERVICE` for physical listings):

| Classification | Allowed `DeliveryMode` | Payment | Shipping line required | Stock tracked |
|---|---|---|---|---|
| `PREPAID_SERVICE` | `LIVE_SESSION`, `IN_PERSON`, `ASYNC_SERVICE` | Seller Razorpay (prepaid Order) | No | No |
| `POSTPAID_SERVICE` | any non-download | None (enquiry) | n/a | No |
| `DIGITAL_DOWNLOAD` | `DIGITAL_DOWNLOAD` | Prepaid (seller Razorpay) once secure delivery ships; **blocked in 1.0** | No | No (entitlements, not stock) |
| **`PHYSICAL_GOODS`** | `SHIPPED` only | Seller Razorpay (prepaid Order) | **Yes** | **Yes** |

- `SHIPPED` is valid only with `PHYSICAL_GOODS`; `PHYSICAL_GOODS` is valid only with `SHIPPED`.
- *Saleable digital resources* (e-books, recorded courses, paid PDFs) are a valid prepaid use case; the 1.0 block concerns only the secure-delivery mechanism, not the payment model. Vendure publishes a how-to guide for digital products, and the complete example plugin lives in the Vendure monorepo's `dev-server/example-plugins/digital-products` folder — reference code, not an installable package, and no community `digital-downloads` plugin exists in `@vendure-community/*`. As of 12 Dec 2026 the community repository `vendurehq/community-plugins` (npm scope `@vendure-community/*`) has no digital-downloads plugin. Evaluate it against installed Vendure 3.8.2 before unblocking (open gate below).

### 2. Payment model

- Physical goods are **prepaid only** in 1.x. Same seller-merchant Razorpay path as `PREPAID_SERVICE` (ARCH-006/007), zero commission (ADR-002).
- No postpaid/enquiry flow for physical goods. Cash on delivery is **not** in scope (open gate).

### 3. Checkout: Default Channel aggregate, split into seller Channel Orders

- Prepaid orders are paid either (a) in the Default Channel against the aggregate Order, which is then split into seller Channel Orders (marketplace checkout, ADR-013), or (b) directly in the seller Channel on an optional seller storefront. The earlier rule that every prepaid order is created and paid in the seller Channel is superseded for marketplace checkout.
- Reason: `PaymentMethod` is `ChannelAware` and seller Razorpay methods are assigned to the seller Channel only, so a Default Channel aggregate cannot resolve a seller's merchant; marketplace checkout therefore needs a marketplace `PaymentMethod` in the Default Channel (ADR-013 §2). The same applies to shipping (§4).
- Implementation direction *(amended 8 Dec 2026 by [ADR-013](ADR-013-storefront-deployment-and-channel-resolution.md))*: for marketplace checkout, the seller Channel context is achieved via `MvOrderSellerStrategy` — the aggregate Order stays in the Default Channel, and, after the aggregate is paid, core's `OrderSplitter` creates a seller Channel Order per seller from the `splitOrder` result. The earlier idea of the marketplace resolving a seller token per product was dropped. For optional seller storefronts, the host resolves the seller Channel directly. A Channel token is a *selector*, not a credential (ADR-001).
- `singleSellerOrderProcess` stays the payment-boundary control, evaluated on the aggregate per seller group before payment (ADR-013 §5). It is extended (not replaced) for physical goods: entry to `ArrangingPayment` additionally requires a shipping line when any `PHYSICAL_GOODS` line exists, and `SellerReadinessPolicy.canListPhysicalGoods` for the seller.

### 4. Shipping

Shipping has two distinct layers that must not be conflated:

**Shipping options (seller-defined, 1.x):**
- Each seller owns ShippingMethods in their own Channel; the platform does not operate a shared courier method. Today provisioning creates the method with the rate-0 `default-shipping-calculator` (`seller-provisioning.service.ts`). Under [ADR-016](ADR-016-delivery-promise.md) (accepted as a direction, not yet built) the provisioned method will use the `seller-delivery-estimate-calculator`, which keeps the rate-0 behaviour and adds the delivery estimate.
- Checkers (`SellerScopedShippingEligibilityChecker`) enforce seller scoping; calculators determine rates. Checkers may additionally enforce destination zone, weight, facets, or other seller-defined constraints.
- The Pinelab Shipping Extensions plugin (weight, country, facets, distance checkers) is an **implementation reference only**, not a required dependency or a carrier-dispatch integration.
- **Defence in depth:** `SellerScopedShippingEligibilityChecker` uses the `method` argument and returns `false` unless the method's seller Channel matches the `sellerChannelId` of at least one order line (ADR-013 §4), and the shipping-line assignment strategy limits the line to that seller's lines. For location-bound listings the checker also requires the delivery address to lie within the seller's reach radius (ADR-014 §4.1). For an order that holds one seller's lines this prevents a Default Channel request from offering seller B's methods on seller A's order.
- The provisioned default (rate 0; `default-shipping-calculator` today, `seller-delivery-estimate-calculator` once ADR-016 is built) is a *placeholder*. A seller cannot publish a `PHYSICAL_GOODS` listing until they set `shippingConfiguredAt` (explicit confirmation that rates are intentional, including "free shipping").

**Carrier fulfillment (1.x — seller-managed only):**
- In 1.x, sellers create Vendure Fulfillments and record shipment details using `manual-fulfillment`. Carrier API integration, label purchasing, tracking webhooks, and automated delivery-state updates are **deferred** (their technical design is proposed in [ADR-017](ADR-017-automated-fulfilment-integration.md); money questions in [ADR-018](ADR-018-platform-delivery-fees-and-settlement.md)).
- A future carrier adapter may create shipments asynchronously and update the corresponding Vendure Fulfillment from authenticated, idempotently processed carrier events. It must map events to the correct seller Channel and order/fulfillment and must not treat a tracking code alone as proof of delivery.
- The Pinelab Shipmate plugin (per-Channel carrier credentials, tracking webhook processing) is an **implementation reference only**. Saa9vi must verify compatibility with the installed Vendure version and review webhook authentication, logging, retries, and idempotency before adopting any part of it.

- Order with service-only lines: continue to work without a shipping line by configuring `arrangingPaymentRequiresShipping: false` **and** enforcing the shipping requirement in `singleSellerOrderProcess` only when a `PHYSICAL_GOODS` line exists.

### 5. Inventory

- `PHYSICAL_GOODS` variants must set `trackInventory = TRUE` explicitly (not `INHERIT`; provisioned Channels have `trackInventory: false`).
- Stock lives in the seller's provisioned StockLocation via the default `MultiChannelStockLocationStrategy`. The seller-owner Role has `ReadStockLocation` only (no create/update), so the provisioned location is the only one in 1.x; stock levels are edited through Product variants.
- Ship-from details (postal code) are seller custom fields (`shipFromPostalCode`); Vendure's StockLocation has no address. *(Direction in [ADR-017](ADR-017-automated-fulfilment-integration.md) §3: when provider dispatch is adopted, `shipFromPostalCode` is derived from the validated `SellerPickupProfile`, which also holds the pickup address and contact phone, and is no longer entered separately. This is implemented: `SellerPickupProfileService` writes `shipFromPostalCode` from the profile's postal code.)*

### 6. Tax

- Use Vendure TaxCategory/TaxRate/Zone. These are **global** (not ChannelAware): the platform defines Indian GST categories and rates; sellers only *select* a category on the variant. Seller-owner Role keeps `ReadTaxCategory`, `ReadZone`, `ReadCountry` and gets no write access.
- GSTIN capture is modelled in [ADR-015](ADR-015-seller-compliance-and-operational-standards.md) §1 (a verified seller tax profile that gates physical listings). GST invoicing and seller-of-record display obligations remain **Legal/Finance gates** (not decided here).

### 7. Fulfillment

**Mechanism (1.x):**
- Use Vendure's native `manual-fulfillment` handler: the seller creates a Fulfillment with courier name and `trackingCode`, then transitions `Pending → Shipped → Delivered` from the Dashboard.
- `manual-fulfillment` records a tracking code and shipping method but does not interact with external carriers. The `Delivered` state transition is initiated by the seller/admin from the Dashboard. `OrderService.transitionFulfillmentToState()` publishes a `FulfillmentStateTransitionEvent`; `ReviewsPlugin` subscribes to this event to evaluate review eligibility.
- `MixedFulfillmentPlugin` was **deleted on 12 Dec 2026** (DEC-064); this bullet records why. Had it ever been registered: (a) decide whether `fulfillmentType` is removed or derived from `serviceClassification`; (b) re-verify `autoServiceOrderProcess`, which acts only on the `PaymentAuthorized → PaymentSettled` transition and may never fire for a payment flow that settles directly from `ArrangingPayment`.

**`Delivered` state semantics:**
- Vendure's `Delivered` is a workflow state transition, not independent proof of real-world delivery. In 1.x with `manual-fulfillment`, it represents **seller-reported delivery**.
- Review eligibility based on `Delivered` must be understood as: "the seller has recorded delivery in Saa9vi, using the installed fulfillment handler." This does not preclude a future carrier-confirmed `Delivered` state if a carrier integration is added.
- For review eligibility, eligibility is evaluated per OrderLine and quantity: the full purchased quantity of the OrderLine must be covered by FulfillmentLines whose Fulfillment is in `Delivered`. Vendure's `order-utils.ts` helpers (`orderItemsAreDelivered`, `orderItemsArePartiallyDelivered`) work at whole-Order level, so per-line coverage must be implemented in `ReviewsPlugin`: for each OrderLine, sum `FulfillmentLine.quantity` over non-cancelled Fulfillments in `Delivered` and compare with the quantity purchased. Do not use the aggregate Order state.
- For a multi-seller aggregate checkout (ADR-013), evaluate the split seller Order/line, not the aggregate Default Channel Order state.
- Whether buyer confirmation of delivery is required before review eligibility is an **open gate** (ADR-004).
- When provider dispatch is adopted, `Delivered` can carry stronger evidence than seller-reported delivery (handover code, provider event). The evidence levels are defined in [ADR-017](ADR-017-automated-fulfilment-integration.md) §5, which also sets the minimum level for review eligibility (provider lanes need at least `CARRIER_REPORTED`; the manual lane stays `SELLER_REPORTED`). This ADR's 1.x wording (seller-reported) therefore applies only to `manual-fulfillment`.

**Partial fulfilment (decided 2 Jan 2027, DEC-116):** for pilot v1 a line is review-eligible only when its *full purchased quantity* is covered by `Delivered` FulfillmentLines, as stated above. Reviews on a partly delivered line are not offered. Partial-delivery reviews may be revisited after the pilot. §8 is aligned to this rule.

### 8. Reviews and returns

**Review eligibility (physical goods):**
- Requires:
  1. The relevant payment is settled and the line is not cancelled.
  2. The full purchased quantity of the OrderLine is covered by FulfillmentLines whose Fulfillment is in `Delivered`.
  3. For multi-seller aggregate checkout (ADR-013), evaluate the split seller Order/line, not the aggregate Order state.
- In 1.x with `manual-fulfillment`, `Delivered` represents seller-reported delivery. This is recorded as such; it does not preclude requiring buyer confirmation in a later release.
- Label: **"Verified Purchase"** — payment is Saa9vi-visible. Do not label a postpaid transaction "Verified Purchase".
- Partial fulfillment: if only part of the quantity is `Delivered`, the line is **not yet** review-eligible for pilot v1 (DEC-116); eligibility begins when FulfillmentLine coverage of `Delivered` Fulfillments reaches the full OrderLine quantity. Evaluate per FulfillmentLine quantity coverage, not the aggregate Order state.

**Returns and refunds:**
- Returns and refunds in 1.x are **seller-managed** using Vendure refunds executed through the seller Razorpay handler (`createRefund`, RazorpayCommercePlugin). Platform-mediated returns, dispute handling and refund SLAs are an open gate.

**Return workflow for shipped orders (accepted by the owner 2 Jan 2027, DEC-116; not implemented, and implementation is not authorised by this acceptance):**
- A `DELIVERY_RETURNED_V1` provider event (ADR-017, `DRIVER-SERVICE-CONTRACT-AMENDMENT.md`) records return evidence and alerts Operations and the seller. It must **not** automatically cancel the order, cancel the Fulfillment, or issue a refund.
- The seller checks receipt and condition of the returned goods and records the outcome. Only then may a refund be issued.
- Restocking is an explicit seller/operator action (a stock adjustment with a reason), not a side effect of a blind `Shipped → Cancelled` transition. Returned stock may be damaged or missing and must not be re-sold automatically.
- A refund is a Vendure refund executed through the seller's Razorpay handler (`createRefund`, RazorpayCommercePlugin), initiated by the seller after the check above. Refund amounts and who bears the delivery fee are Finance questions (ADR-018) and are not decided here; a buyer-facing refund SLA is also still open.
- Returns that are buyer-initiated after a successful delivery (the consumer-rules questions) stay with the open gates below.

### 9. Seller readiness

`SellerReadinessPolicy` gains `canListPhysicalGoods`, true only when all hold: `canAcceptPrepaidPayments`; seller `status = ACTIVE`; a StockLocation exists in the Channel; `shipFromPostalCode` set; `shippingConfiguredAt` set; the seller's categories (ADR-012) allow `PHYSICAL_GOODS`; and, once ADR-015 is accepted, the seller's tax profile is verified and permits the listing (ADR-015 §1–2).

---

## Alternatives considered

- **Default-channel checkout by overriding native payment/shipping resolution:** rejected — seller PaymentMethods are assigned only to the seller Channel, so a Default Channel checkout cannot resolve them, while seller ShippingMethods are always visible to Default Channel requests (items cannot be removed from the Default Channel). ADR-013 keeps native resolution instead: a marketplace `PaymentMethod` in the Default Channel, and per-seller ShippingMethods assigned to both the Default Channel and the seller Channel.
- **Adopt Vendure's multi-vendor order splitting (`OrderSellerStrategy`):** adopted via ADR-013. `setOrderLineSellerChannel` / `splitOrder` are used; the earlier "deferred" position is superseded.
- **Register `MixedFulfillmentPlugin` now:** rejected, then the plugin was deleted (DEC-064) — duplicates classification, unverified auto-fulfillment trigger.
- **Platform-operated shipping:** rejected — conflicts with zero-commission, seller-merchant model.
- **COD:** deferred — requires reconciliation, remittance and fraud handling outside the current prepaid-only payment model.
- **Pinelab Shipmate as a dependency:** rejected for 1.x — carrier integration deferred; Shipmate is an implementation reference only; compatibility with installed Vendure 3.9.0 and security requirements must be verified before any adoption.
- **Buyer confirmation of delivery required for review eligibility in 1.x:** deferred — 1.x uses seller-reported `Delivered`; carrier-confirmed or buyer-confirmed delivery may strengthen the signal in later releases.

---

## Consequences

- One additive enum value, one `DeliveryMode` value, three seller custom fields (`shipFromPostalCode`, `shippingConfiguredAt`, plus the category link from ADR-012), one new shipping checker, one readiness method. Migrations via `npx vendure migrate` only.
- Storefront gains seller-host-based Channel resolution and Channel-partitioned caching (ADR-013). This is a prerequisite for **all** prepaid sales, not only physical goods.
- Existing `PREPAID_SERVICE` behaviour is unchanged.

---

## Validation

- Unit: validator matrix (every classification × delivery mode); fail-closed on missing classification for new listings.
- Unit: `singleSellerOrderProcess` blocks a physical order with no shipping line, a mixed-seller order, and a seller without `canListPhysicalGoods`.
- Integration: from the Default Channel, seller B's ShippingMethod is not eligible for an order containing only seller A's lines (checker), and on a mixed aggregate each method is assigned only to its seller's lines; from seller A's Channel only A's methods are listed.
- Integration: stock is allocated at the seller's StockLocation on payment; out-of-stock variants cannot be added.
- Integration: `FulfillmentStateTransitionEvent` with `Delivered` triggers `ReviewsPlugin` review eligibility check; check uses FulfillmentLine quantity coverage, not aggregate Order state.
- Integration: partial fulfillment — only the delivered quantity's lines are review-eligible; the unfulfilled portion is not.
- Integration: for a multi-seller aggregate checkout, review eligibility is evaluated on the split seller Order, not the aggregate Default Channel Order.
- Integration: refund uses the seller Razorpay credentials.
- Marketplace cart and session behaviour is covered by ADR-013 release gates G-STORE and M-CHECKOUT.

## Open gates

| Gate | Owner |
|---|---|
| COD policy | Product/Finance |
| GSTIN / GST invoice / seller-of-record display | Legal/Finance |
| E-commerce consumer rules: return policy display, grievance contact, seller details | Legal |
| Courier integration, weight/dimension rating, pincode serviceability (carrier fulfillment layer deferred from 1.x) | Product/Engineering |
| Returns/refund SLA and dispute handling | Product/Support |
| Secure digital delivery (signed URLs, per-customer download limits) and evaluation of the Vendure digital-products example plugin (reference code in `dev-server/example-plugins/digital-products`, not an installable package; no community plugin by that name) | Engineering |
| Physical goods review: whether seller/admin `manual-fulfillment` `Delivered` is sufficient, or carrier-confirmed / buyer-confirmed delivery is required | Product |
| Partial-shipment review UX (communicate per-line eligibility to buyer) | Product/Engineering |
| Return workflow for shipped orders: rule accepted (§8, DEC-116); still open: who bears the delivery fee, refund SLA, dispute handling, and the implementation plan | Product/Support/Finance |
| Partial-delivery reviews after the pilot (pilot v1 uses full-quantity coverage, DEC-116) | Product |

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
| `MixedFulfillmentPlugin` | Exists in `apps/server/src/plugins/mixed-fulfillment/` but is **not registered** in `vendure-config.ts`, so provisioning always falls back to `manual-fulfillment`. It adds a second axis (`ProductVariant.fulfillmentType`: `physical` / `digital_download` / `meeting` / `course`) that overlaps `serviceClassification` and `DeliveryMode` | Two competing classifications unless one is made authoritative |
| Checkout channel context | ADR-003 says "Order in seller Channel context throughout checkout", but the storefront sends the default-channel token for every call (`apps/storefront/src/platform/vendure/api.ts`; no caller passes `channelToken`) | Carts and checkout run in the **default** channel today |
| Payment boundary | `singleSellerOrderProcess` (`OrderProcess.onTransitionStart`) blocks entry to `ArrangingPayment`, `PaymentAuthorized`, `PaymentSettled` unless the Order has exactly one seller Channel, no `POSTPAID_SERVICE` line, and seller readiness allows prepaid payments. `SingleSellerOrderInterceptor` (`OrderInterceptor`) covers line add/adjust/remove only | Both controls exist and are distinct; neither inspects shipping |

### What Vendure provides (verified against core `master`)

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
- `serviceClassification` remains the **single source of truth** for what a listing is. `MixedFulfillmentPlugin`'s `fulfillmentType` must not become a second one (see §7).
- `ServiceProductValidator` / `ServiceListingPolicy` enforce this matrix and **fail closed** (no silent default to `PREPAID_SERVICE` for physical listings):

| Classification | Allowed `DeliveryMode` | Payment | Shipping line required | Stock tracked |
|---|---|---|---|---|
| `PREPAID_SERVICE` | `LIVE_SESSION`, `IN_PERSON`, `ASYNC_SERVICE` | Seller Razorpay (prepaid Order) | No | No |
| `POSTPAID_SERVICE` | any non-download | None (enquiry) | n/a | No |
| `DIGITAL_DOWNLOAD` | `DIGITAL_DOWNLOAD` | Not supported in 1.0 | No | No |
| **`PHYSICAL_GOODS`** | `SHIPPED` only | Seller Razorpay (prepaid Order) | **Yes** | **Yes** |

- `SHIPPED` is valid only with `PHYSICAL_GOODS`; `PHYSICAL_GOODS` is valid only with `SHIPPED`.

### 2. Payment model

- Physical goods are **prepaid only** in 1.x. Same seller-merchant Razorpay path as `PREPAID_SERVICE` (ARCH-006/007), zero commission (ADR-002).
- No postpaid/enquiry flow for physical goods. Cash on delivery is **not** in scope (open gate).

### 3. Checkout runs in the seller Channel

- Orders for any prepaid listing (service or physical) **must** be created and paid in the owning seller Channel context. This is already ADR-003's stated rule; it is not yet implemented.
- Reason: `PaymentMethod` is `ChannelAware` and seller Razorpay methods are assigned to the seller Channel only, so default-channel checkout cannot resolve the seller's merchant. The same applies to shipping (§4).
- Implementation direction *(amended 8 Dec 2026 by [ADR-013](ADR-013-storefront-deployment-and-channel-resolution.md))*: the seller Channel is determined by the **storefront host**, not by the product. The shared seller storefront resolves the request host through a trusted server-side allow-list and passes the mapped token as `channelToken`; the marketplace storefront (Default Channel) is discovery-only and hands off "Buy" to the seller host. The earlier idea of the marketplace resolving a seller token per product was dropped: it alternates Channel tokens inside one session, which Vendure handles with a session write per switch and lost guest carts. A Channel token is a *selector*, not a credential (ADR-001).
- `singleSellerOrderProcess` stays the payment-boundary control. It is extended (not replaced) for physical goods: entry to `ArrangingPayment` additionally requires a shipping line when any `PHYSICAL_GOODS` line exists, and `SellerReadinessPolicy.canListPhysicalGoods` for the seller.

### 4. Shipping

- Each seller owns ShippingMethods in their own Channel; the platform does not operate a shared courier method.
- **Defence in depth:** add a `seller-scoped-shipping-eligibility` ShippingEligibilityChecker that uses the `method` argument and returns `false` unless the method belongs to the seller Channel of **every** order line. This makes a default-channel request unable to offer seller B's methods on seller A's order, even if checkout context is wrong.
- Provisioned default (rate 0, `default-shipping-calculator`) is a *placeholder*. A seller cannot publish a `PHYSICAL_GOODS` listing until they set `shippingConfiguredAt` (explicit confirmation that rates are intentional, including "free shipping").
- Rates in 1.x are seller-defined using Vendure calculators (`default-shipping-calculator`; custom calculators later). Courier/aggregator integrations, weight/dimension rating and pincode serviceability are open gates.
- Order with service-only lines: continue to work without a shipping line by configuring `arrangingPaymentRequiresShipping: false` **and** enforcing the shipping requirement in `singleSellerOrderProcess` only when a `PHYSICAL_GOODS` line exists.

### 5. Inventory

- `PHYSICAL_GOODS` variants must set `trackInventory = TRUE` explicitly (not `INHERIT`; provisioned Channels have `trackInventory: false`).
- Stock lives in the seller's provisioned StockLocation via the default `MultiChannelStockLocationStrategy`. The seller-owner Role has `ReadStockLocation` only (no create/update), so the provisioned location is the only one in 1.x; stock levels are edited through Product variants.
- Ship-from details (postal code) are seller custom fields (`shipFromPostalCode`); Vendure's StockLocation has no address.

### 6. Tax

- Use Vendure TaxCategory/TaxRate/Zone. These are **global** (not ChannelAware): the platform defines Indian GST categories and rates; sellers only *select* a category on the variant. Seller-owner Role keeps `ReadTaxCategory`, `ReadZone`, `ReadCountry` and gets no write access.
- GSTIN capture, GST invoicing and seller-of-record display obligations are **Legal/Finance gates** (not decided here).

### 7. Fulfillment

- Use Vendure's native `manual-fulfillment` handler: the seller creates a Fulfillment with courier name and `trackingCode`, then transitions Shipped → Delivered from the Dashboard.
- `MixedFulfillmentPlugin` remains **unregistered**. Before it is ever registered: (a) decide whether `fulfillmentType` is removed or derived from `serviceClassification`; (b) re-verify `autoServiceOrderProcess`, which acts only on the `PaymentAuthorized → PaymentSettled` transition and may never fire for a payment flow that settles directly from `ArrangingPayment`.

### 8. Reviews and returns

- Prepaid physical review eligibility requires a Fulfillment in a **Delivered** state (ADR-004 amended accordingly). Label stays "Verified Purchase" — payment is Saa9vi-visible.
- Returns and refunds in 1.x are **seller-managed** using Vendure refunds executed through the seller Razorpay handler (`createRefund`, RazorpayCommercePlugin). Platform-mediated returns, dispute handling and refund SLAs are an open gate.

### 9. Seller readiness

`SellerReadinessPolicy` gains `canListPhysicalGoods`, true only when all hold: `canAcceptPrepaidPayments`; seller `status = ACTIVE`; a StockLocation exists in the Channel; `shipFromPostalCode` set; `shippingConfiguredAt` set; the seller's categories (ADR-012) allow `PHYSICAL_GOODS`.

---

## Alternatives considered

- **Default-channel checkout with a shipping/payment resolver:** rejected — seller PaymentMethods are not visible in the default Channel and cannot be removed from it; would require overriding native payment resolution.
- **Adopt Vendure's multi-vendor order splitting (`OrderSellerStrategy`):** deferred, consistent with ADR-003. `setOrderLineSellerChannel` / `splitOrder` are optional strategy methods; Saa9vi does not rely on `OrderLine.sellerChannelId` today.
- **Register `MixedFulfillmentPlugin` now:** rejected — duplicates classification, unverified auto-fulfillment trigger.
- **Platform-operated shipping:** rejected — conflicts with zero-commission, seller-merchant model.
- **COD:** deferred — requires reconciliation, remittance and fraud handling outside the current prepaid-only payment model.

---

## Consequences

- One additive enum value, one `DeliveryMode` value, three seller custom fields (`shipFromPostalCode`, `shippingConfiguredAt`, plus the category link from ADR-012), one new shipping checker, one readiness method. Migrations via `npx vendure migrate` only.
- Storefront gains seller-host-based Channel resolution and Channel-partitioned caching (ADR-013). This is a prerequisite for **all** prepaid sales, not only physical goods.
- Existing `PREPAID_SERVICE` behaviour is unchanged.

---

## Validation

- Unit: validator matrix (every classification × delivery mode); fail-closed on missing classification for new listings.
- Unit: `singleSellerOrderProcess` blocks a physical order with no shipping line, a mixed-seller order, and a seller without `canListPhysicalGoods`.
- Integration: from the **default** channel, seller B's ShippingMethod is not eligible for seller A's order (checker); from seller A's channel only A's methods are listed.
- Integration: stock is allocated at the seller's StockLocation on payment; out-of-stock variants cannot be added.
- Integration: Fulfillment `Shipped → Delivered` makes a review eligible; refund uses the seller Razorpay credentials.
- Per-seller cart and session behaviour is covered by the ADR-013 release gate G-STORE. (Vendure's session/active-order behaviour across Channel tokens was verified in source on 8 Dec 2026; one host = one Channel avoids the problematic cases.)

## Open gates

| Gate | Owner |
|---|---|
| COD policy | Product/Finance |
| GSTIN / GST invoice / seller-of-record display | Legal/Finance |
| E-commerce consumer rules: return policy display, grievance contact, seller details | Legal |
| Courier integration, weight/dimension rating, pincode serviceability | Product/Engineering |
| Returns/refund SLA and dispute handling | Product/Support |
| Whether `fulfillmentType` is retired | Architecture |

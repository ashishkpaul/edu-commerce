# ADR-022 — Promotion Policy Across the Order Split

**Status:** Accepted as a direction (20 December 2026, owner; revised 12 December 2026). The acceptance does **not** authorise marketplace checkout launch, payment routing, Route transfers, refunds or promotion funding: transfers stay behind `enableRouteTransfers` (off), the Route spike result (DEC-069), ADR-023 sign-off by Finance/Legal, and the gates below; funding for promotions (D5) is still undecided  
**Date:** 11 December 2026 · **Revised:** 12 December 2026  
**Owners:** Product / Engineering / Finance  
**Releases:** 1.0+  
**Related:** [ADR-013](ADR-013-storefront-deployment-and-channel-resolution.md) (§3, §8), [ADR-014](ADR-014-portal-revenue-services.md) (§3), [ADR-023](ADR-023-fee-bearer-decision.md), [RAZORPAY-ROUTE-SPIKE](../implementation/RAZORPAY-ROUTE-SPIKE.md)

---

## Context

The buyer pays once against the Default Channel aggregate Order. After payment, core's `OrderSplitter` creates one seller Order per seller and the settlement to each seller is based on that seller's Order.

Vendure v3.8.2 behaviour (`packages/core/src/service/helpers/order-splitter/order-splitter.ts`). *Re-checked on 15 Dec 2026: the installed 3.8.3 `order-splitter.js` is byte-identical to 3.8.2, so the points below still hold (this was a file comparison, not a new checkout run). Re-checked again on 19 Dec 2026 for 3.9.0: the splitter differs from 3.8.3 only by copying two new nullable line columns (`quotedLinePrice`, `quotedQuantity`) that we never set; its split, shipping and promotion logic is unchanged. The calculator's new code only handles absolute tax amounts from a custom tax strategy, which we do not use.*

- Seller Orders are built from **copies** of the aggregate's lines and shipping lines, and then repriced with `applyPriceAdjustments(sellerCtx, ..., { recalculateShipping: false, recalculateShippingPromotions: true })` in the **seller Channel's** context. Promotions are therefore resolved from the seller Channel, not the Default Channel (fix for Vendure issue #4117, released in 3.7.3 on 2026-09-01).
- Shipping line prices and tax lines are copied, not recalculated. Aggregate-Channel discounts on shipping are not carried over; only shipping promotions of the seller Channel are applied.
- `couponCodes` are copied to the seller Order, so a coupon applies there only if its promotion exists in the seller Channel.
- Line taxes are recalculated for the seller Channel's tax zone while shipping taxes keep the aggregate's basis, so a seller Channel with a different tax zone or `pricesIncludeTax` setting can produce different totals.

**Consequence for money.** The aggregate total (what the buyer paid) and the sum of the seller Order totals can differ:

| Case | What happens |
|---|---|
| Promotion exists only in the Default Channel | The buyer is discounted; the seller Order is not. Seller transfers exceed what was collected: the platform funds the discount without having decided to. |
| Promotion exists only in a seller Channel | The buyer is not discounted at payment; the seller Order is discounted after the split. The seller's transfer is lower than their share of the charge: the platform holds money it does not owe. |
| Tax zone or rounding difference | Small differences in either direction. |
| Netted per-order fee (ADR-014 §3) | Deliberate, known difference. |

Earlier wording of this ADR accepted the divergence and let the platform absorb it. That makes a reconciliation failure indistinguishable from a normal case, so this revision removes it.

## Decision

### D1 — No order-level promotions or coupons on marketplace checkout in 1.0

In 1.0 no order-level promotion, shipping promotion or coupon is active in the Default Channel or in any seller Channel that can take part in a marketplace Order. The seller Role has no `*Promotion` permissions in 1.0. Seller storefront checkout (single-seller, seller Channel) is unaffected.

Rationale: a promotion's funding (platform or seller) is not decided, and a basket-level rule such as "10% off orders over ₹1,000" is evaluated per seller Order after the split, so it cannot behave the way the buyer saw it. Promotions return when D5 is decided.

### D2 — Settlement invariant, fail-closed

In `afterSellerOrdersCreated`, before any transfer is created:

> Σ seller Order `totalWithTax` + Σ platform fee netted by ADR-014 NETTED mode = aggregate `totalWithTax`

If the invariant fails, **no transfer is created**. The aggregate is marked held in the ledger, an operations alert is raised, and the case is resolved manually (adjust or refund). The buyer's charge stands. The check is idempotent and re-runnable.

### D3 — Transfers are derived from seller Order totals, after the invariant passes

Each seller's transfer equals that seller's Order total less any netted fee. Because seller Order totals exist only after the split, the transfer must be created after capture (Razorpay Payments API) rather than declared at Razorpay order creation (Orders API). The spike confirms this choice (RAZORPAY-ROUTE-SPIKE Task 2).

### D4 — Eligibility is evaluated on seller Order lines

Any future promotion condition (minimum amount, product scope) is evaluated on the seller Order's lines, not on the aggregate. Cross-seller basket promotions are not supported.

### D5 — Reintroducing promotions requires a funding decision

Before D1 is lifted, Product/Finance decide who funds a marketplace promotion (platform or seller) and how it appears in the invariant, for example as an explicit platform-funded adjustment line.

## Alternatives considered

| Alternative | Disposition | Reason |
|---|---|---|
| Accept divergence, platform absorbs it | Rejected (earlier draft) | Silent platform-funded discounts or held buyer money; failures indistinguishable from normal cases. |
| Apply aggregate promotions unchanged on seller Orders | Not available | The splitter re-resolves promotions in the seller Channel (#4117). |
| Allow promotions now, assign each to Default + seller Channels | Deferred | Funding model undecided; per-seller evaluation changes basket semantics. |
| True-up transfers to the aggregate total | Deferred | Needs a funding mechanism (D5). |

## Consequences

- 1.0 marketplace checkout has no discounts. This is simple and safe; it is a visible product limitation.
- The invariant gives Finance a single auditable rule and gives ops a clear hold state instead of silent drift.
- The buyer-facing "my orders" view still composes seller Orders (ADR-013 open gate).
- Refunds per seller Order must reverse the buyer charge and the seller transfer together (ADR-013 §8).

## Validation / open gates

| Gate | Owner | Blocks |
|---|---|---|
| Re-verify `OrderSplitter`/`applyPriceAdjustments` options against the installed Vendure version on every upgrade | Engineering | Each Vendure upgrade |
| Test: with no promotions, Σ seller totals + fees = aggregate total across tax zones, multi-seller shipping and rounding | Engineering | M-CHECKOUT |
| Test: a promotion created by mistake in a Default or seller Channel trips the invariant (hold, no transfer) | Engineering | M-CHECKOUT |
| Test: throwing in `afterSellerOrdersCreated` rolls back or leaves a recoverable state (hook runs with the order's context) | Engineering | Marketplace payment gate |
| Funding model for marketplace promotions (D5) | Product / Finance | Promotions |
---
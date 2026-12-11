# ADR-022 — Promotion Policy Across the Order Split

**Status:** Accepted  
**Date:** 11 December 2026  
**Owners:** Product / Engineering / Finance  
**Releases:** 1.0+  
**Related:** [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md), [ADR-014](../adr/ADR-014-portal-revenue-services.md), [DEC-046](../governance/DECISION-REGISTER.md#dec-046)

---

## Context

When the marketplace Default Channel aggregate Order is paid, Vendure core's `OrderSplitter` creates one seller Channel Order per seller. Seller OrderLines are copies with new IDs. The split happens **after** the buyer is charged (`ArrangingPayment → PaymentAuthorized/PaymentSettled`).

In Vendure 3.8.2, `OrderSplitter` calls `applyPriceAdjustments(sellerCtx, sellerOrder, ..., { recalculateShipping: false, recalculateShippingPromotions: true })` — shipping promotions **are** re-applied in the seller Channel, but shipping line **prices are not recalculated** and tax lines are duplicated (not recalculated).

Vendure issue #4117 (fixed in #5100, merged Aug 2026) demonstrated that channel-specific Order Promotions can leak to seller Orders from other Channels after splitting. The fix applies seller Order price adjustments in the seller's Channel context.

No ADR had previously decided a promotion policy across the split: which promotions apply to seller Orders, how aggregate and seller totals reconcile, and what happens when they diverge.

---

## Decision

### D1 — Promotions re-applied per seller Channel

Order-level and shipping promotions are re-applied to each split seller Order in that seller's Channel context (Vendure 3.8.2 default behaviour via `applyPriceAdjustments` with `recalculateShippingPromotions: true`). A channel-specific promotion assigned only to Channel A does **not** apply to a seller Order in Channel B.

### D2 — Aggregate total is authoritative for the buyer

The buyer pays the Default Channel aggregate Order total once. Seller Order totals are derived copies. If the sum of seller Order totals diverges from what the buyer paid (e.g. due to channel-scoped promotion differences, tax zone differences, or rounding), the aggregate total governs the buyer's charge.

### D3 — Per-seller transfers reconcile to seller Order totals, not the aggregate

Each seller's settlement/transfer is based on that seller's Order total (after the seller Channel's promotions are applied). The platform does not true-up per-seller transfers to the aggregate; divergence is absorbed by the platform (or by the fee netting mechanism in ADR-014 §3).

### D4 — Promotion eligibility is evaluated on seller OrderLines

Promotion conditions (minimum order amount, product scope, etc.) are evaluated against the seller Order's lines, not the aggregate's lines. A promotion that applies to the aggregate may not apply to an individual seller Order, and vice versa.

### D5 — Shipping line prices are not recalculated on split

Consistent with ADR-013 §8, shipping line prices are duplicated from the aggregate (not recalculated). Shipping promotions are re-applied in the seller Channel. A ShippingMethod not assigned to the seller Channel is silently dropped.

---

## Alternatives considered

| Alternative | Disposition | Reason |
|---|---|---|
| Apply aggregate promotions unchanged to all seller Orders | Rejected | Would leak channel-specific promotions to the wrong seller Channel (Vendure issue #4117). |
| Recalculate all promotions from scratch on seller Orders | Rejected | Would change shipping line prices and tax bases unpredictably; Vendure 3.8.2 deliberately does not recalculate shipping prices. |
| True-up per-seller transfers to the aggregate total | Deferred | Requires a platform-funded or seller-funded adjustment mechanism; not needed for 1.0 given zero commission and optional per-order fee. |

---

## Consequences

- The sum of seller Order totals may not equal what the buyer paid. This is accepted; per-seller transfers are based on seller Order totals.
- Channel-specific promotions are correctly scoped per seller Channel after the fix in Vendure 3.7.3+ / issue #5100.
- Buyer-facing order history must compose seller Orders into a unified view (ADR-013 open gate).
- Refunds per seller Order must reverse the buyer charge proportionally (ADR-013 §8).

---

## Validation / open gates

| Gate | Owner | Blocks |
|---|---|---|
| Verify `applyPriceAdjustments` behaviour against installed Vendure 3.8.2 types | Engineering | M-CHECKOUT |
| Test channel-specific promotion does not leak to other seller Channels after split | Engineering | M-CHECKOUT |
| Confirm refund per seller Order reverses buyer charge proportionally | Engineering / Finance | Marketplace payment gate |
| Decide whether promotion divergence requires a platform adjustment line | Product / Finance | 1.1+ |

---

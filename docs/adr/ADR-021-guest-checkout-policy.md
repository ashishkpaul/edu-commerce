# ADR-021 — Guest Checkout Policy

**Status:** Accepted  
**Date:** 11 December 2026  
**Owners:** Product / Engineering  
**Releases:** 1.0+  
**Related:** [ADR-003](../adr/ADR-003-service-commerce.md), [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md), [ADR-004](../adr/ADR-004-buyer-engagement.md), [PLUGIN-ROADMAP §3.2](../implementation/PLUGIN-ROADMAP.md)

---

## Context

Saa9vi's marketplace supports two buyer interactions:

1. **Service enquiries (postpaid):** A `ServiceEnquiry` can be created by a guest — `ServiceEnquiry.buyerCustomerId` is nullable. The buyer-confirmation token proves completion, and the review is submitted by a logged-in Customer whose id equals `buyerCustomerId`. A guest enquiry is not review-eligible until the buyer logs in and claims it by verified email match.

2. **Marketplace checkout (prepaid):** The buyer adds items from one or more sellers to a Default Channel aggregate Order and pays once through the marketplace `PaymentMethod`. No ADR had previously decided whether a guest (unauthenticated buyer) can pay at marketplace checkout.

Razorpay's gateway-order creation requires an authenticated user (PLUGIN-ROADMAP §3.2, rule P2): "Require an authenticated user; the Order must be in the request Channel, belong to the active user, be in `ArrangingPayment`, and have a total above zero." There is no guest payment path in the current design.

Vendure's session behaviour around Channel switching was cited as a concern for guest carts ("lost guest carts" on Channel switch), but the marketplace model uses a single Default Channel token throughout, so Channel-switch side effects do not apply.

---

## Decision

**Guest checkout is excluded from marketplace checkout in 1.x.** A buyer must be an authenticated Customer to create or pay a marketplace Order.

- **Guest enquiries (postpaid):** Remain available — `ServiceEnquiry.buyerCustomerId` may be null; no Order/Payment is created.
- **Guest marketplace checkout:** Not supported. The buyer must log in (or register) before reaching `ArrangingPayment` on the Default Channel aggregate Order.
- **Guest handover code:** Guest buyers receive the delivery handover code by email only (ADR-017 §8) — this is a delivery notification, not a payment path.
- **No guest cart migration:** There is no mechanism to convert a guest cart to an authenticated cart. A buyer who adds items while unauthenticated must re-add them after logging in.

This decision is explicit rather than implicit: previously, guest checkout was excluded by default (via the authenticated-user gateway-order rule) without being analysed or recorded.

---

## Alternatives considered

| Alternative | Disposition | Reason |
|---|---|---|
| Allow guest marketplace checkout | Rejected for 1.x | Razorpay gateway-order creation requires an authenticated user; building a guest payment path would require a separate flow (e.g. guest order claimed post-payment) not yet designed. |
| Require account at cart add | Rejected | Too restrictive; browsing and adding to cart should remain open. Authentication is required only at payment boundary (`ArrangingPayment`). |
| Guest order claimed post-payment | Deferred to 1.1+ | Requires a guest-order claim flow, email-token verification, and Razorpay guest payment support — all open design items. |

---

## Consequences

- The marketplace payment boundary (`singleSellerOrderProcess` / aggregate-level check) runs only for authenticated Customers.
- No guest Order or Payment records are created in the marketplace flow.
- Sellers see only authenticated buyers in their Order records.
- A future ADR may introduce guest checkout if Razorpay adds guest payment support and a claim flow is designed; this ADR would need to be superseded.

---

## Validation / open gates

| Gate | Owner | Blocks |
|---|---|---|
| Document that unauthenticated `addItemToOrder`/`adjustOrderLine` are allowed but `transitionOrderToState` → `ArrangingPayment` requires `ctx.activeUserId` | Engineering | M-CHECKOUT |
| Review whether Razorpay supports guest payment links (payment without a Razorpay customer) | Product / Finance | Guest checkout in 1.1+ |
| Design guest-order claim flow (email-token match to registered Customer) if revisited | Product / Engineering | Guest checkout in 1.1+ |

---

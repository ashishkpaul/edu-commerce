# ADR-021 — Guest Checkout Policy

**Status:** Accepted  
**Date:** 11 December 2026 · **Revised:** 12 December 2026  
**Owners:** Product / Engineering  
**Releases:** 1.0+  
**Related:** [ADR-003](ADR-003-service-commerce.md), [ADR-004](ADR-004-buyer-engagement.md), [ADR-008](ADR-008-seller-onboarding-auto-provision.md), [ADR-013](ADR-013-storefront-deployment-and-channel-resolution.md), [PLUGIN-ROADMAP §3.2](../implementation/PLUGIN-ROADMAP.md)

---

## Context

Saa9vi's marketplace has two buyer interactions:

1. **Service enquiries (postpaid).** A `ServiceEnquiry` may be created by a guest (`ServiceEnquiry.buyerCustomerId` is nullable). No Order or Payment exists. A guest enquiry is not review-eligible until the buyer logs in and claims it (ADR-004).
2. **Marketplace checkout (prepaid).** The buyer fills a Default Channel aggregate Order and pays once through the marketplace `PaymentMethod` (ADR-013).

No earlier ADR decided whether an unauthenticated buyer may pay at marketplace checkout. It was excluded only by a Saa9vi design rule for the payment handler: gateway-order creation requires an authenticated user who owns the Order (PLUGIN-ROADMAP §3.2, rule P2). That is **our rule, not a Razorpay limitation**; Razorpay orders do not require a customer account.

What Vendure does natively (checked against v3.8.2 source; `mergeOrders` re-compared on 15 Dec 2026 and unchanged in 3.8.3 and again in 3.9.0, checked 19 Dec 2026 by file comparison):

- Vendure supports guest checkout: an Order can have a Customer attached with `setCustomerForOrder` and no User.
- When a guest logs in, `SessionService` calls `OrderService.mergeOrders` and the configured `OrderMergeStrategy` (default `MergeOrdersStrategy`) adopts or merges the guest cart into the customer's cart. **Guest carts are not lost on login.**
- The Channel-switching side effects cited in ADR-013 (per-switch writes, lost guest carts) do not apply, because the marketplace uses one Default Channel token.

## Decision

**Guest payment is excluded from marketplace checkout in 1.x. A buyer must be an authenticated Customer to reach `ArrangingPayment` on the Default Channel aggregate.** This is a product decision, not a technical constraint.

- **Browsing and cart are open.** `addItemToOrder` and `adjustOrderLine` work for unauthenticated buyers.
- **Login is required at the payment boundary.** A custom `OrderProcess` guard rejects the transition into `ArrangingPayment` when `ctx.activeUserId` is missing. This is **Saa9vi policy**: stock Vendure would allow it.
- **Guest cart is kept.** On login or registration the default merge strategy adopts the guest cart. The storefront must test this path (anonymous cart, login, same cart at checkout).
- **Guest enquiries (postpaid)** remain available and create no Order or Payment.
- **Guest handover code:** a buyer without an account receives the delivery handover code by email only (ADR-017 §8). This is a delivery notification, not a payment path.

### Why a login wall rather than guest checkout

A post-payment guest Order has to be tied to a Customer for the review claim (ADR-004), refunds per seller Order (ADR-013 §8), the buyer's "my orders" view across the split, and support. Each needs an email-verified identity. Building a guest-order claim flow now would add design work to an already gated checkout. Whether the conversion cost is acceptable is a measurable question, not an assumption.

## Alternatives considered

| Alternative | Disposition | Reason |
|---|---|---|
| Full guest marketplace checkout | Deferred | Needs a guest-order claim flow (email-token match to a Customer), guest-aware refund and support paths, and a decision on the aggregate "my orders" view. Revisit with data. |
| Account required to add to cart | Rejected | Too restrictive; browsing and cart stay open. |
| **Passwordless email-OTP sign-in at the payment boundary** | **Preferred follow-up (separate ADR)** | Removes most of the friction of a login wall using the email-OTP approach already used in ADR-008. Would be a custom `AuthenticationStrategy`, as ADR-010 does for Google. |

## Consequences

- No guest Order or Payment records exist in the marketplace flow; sellers see only authenticated buyers.
- The storefront must make the login step cheap (registration inline in checkout, cart preserved).
- Checkout abandonment at the login step is measured from launch. If it exceeds a threshold Product sets, the OTP-at-checkout follow-up is prioritised.
- Reversing this decision needs a superseding ADR.

## Validation / open gates

| Gate | Owner | Blocks |
|---|---|---|
| `OrderProcess` guard: `ArrangingPayment` rejected without `ctx.activeUserId`; anonymous add/adjust still works | Engineering | M-CHECKOUT |
| E2E test: anonymous cart → login → same cart at checkout (default `MergeOrdersStrategy`; existing non-empty cart merges) | Engineering | M-CHECKOUT |
| Metric and threshold for abandonment at the login step | Product | Post-launch review |
| ADR for email-OTP sign-in at checkout (if the threshold is exceeded) | Product / Engineering | Guest-friendly checkout |
---
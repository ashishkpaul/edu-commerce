# ADR-021 — Guest Checkout Policy

**Status:** Accepted. **Amendment 1 accepted by the owner, 28 Dec 2026** (see the end of this page)  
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

---

## Amendment 1 (Accepted, 28 Dec 2026): login before checkout

**Status:** Accepted by the owner on 28 Dec 2026 (proposed 27 Dec 2026). The implementation is merged to `main` (server policy #104, merge commit `b3ace81`; storefront #105, merge commit `17b1b57`, both 28 Dec 2026) after the owner accepted the combined verification. Acceptance of the amendment is separate from the merge and does **not** authorise production release, payment implementation or Finance/Legal approvals. Evidence: section 7 and the implementation record in section 8 of [`docs/implementation/LOGIN-BEFORE-CHECKOUT-PLAN.md`](../implementation/LOGIN-BEFORE-CHECKOUT-PLAN.md).
**Why:** Test evidence (PR #98, tests only) showed the accepted rule above is **not enforced** at the order boundary: a guest who only set an email reached `ArrangingPayment` and, with the harness payment handler, `PaymentSettled` (finding G3). The guard this ADR calls for was never implemented. Separately, Vendure's default lets an anonymous caller read any order placed in the last two hours by its code, including a registered buyer's name, email and delivery address (B3.10c, `ORDER-BY-CODE-ACCESS-NOTE.md`).
**Change in emphasis:** the original decision stopped guests at the payment boundary and left guest contact entry in place. The amendment moves the login wall **earlier, to the start of checkout**, which removes the guest-order cases entirely (no guest Order, contact entry, address entry for completion, payment or confirmation).

### Revised policy

| Operation | Guest | Authenticated buyer |
|---|---|---|
| Browse the marketplace, view products | Allowed | Allowed |
| Add products to the cart, view the cart | Allowed | Allowed |
| Enter checkout | Login or registration required | Allowed |
| Enter contact or shipping details | Not permitted | Allowed |
| Initiate payment | Not permitted | Allowed |
| View an order confirmation | Not permitted | Own orders only |
| Service enquiries (postpaid) | Unchanged: allowed, no Order or Payment | Allowed |

### Direction

1. Keep guest browsing and guest carts.
2. Checkout redirects a guest to sign-in or registration and returns the buyer to checkout afterwards.
3. The guest cart is preserved through authentication.
4. **Enforcement is on the server**, not only in the storefront. Vendure-native configuration first (proved in PR #101, tests only): `DefaultGuestCheckoutStrategy({ allowGuestCheckouts: false })` makes `setCustomerForOrder` fail for a guest, and Vendure's own default order process then refuses `ArrangingPayment` for an order without a Customer. Whether to add the explicit `ctx.activeUserId` guard this ADR originally named, as defence in depth, is an owner decision in the plan.
5. Anonymous order-code access is disabled with Vendure's `DefaultOrderByCodeAccessStrategy('0s')`; the authenticated owner keeps access (PR #98 O1.1 and PR #101 L5).

### Consequences

- No guest-order claim flow, guest refund path or guest "my orders" view is needed; the "Alternatives considered" table is unchanged (full guest checkout stays deferred; email-OTP sign-in at the login wall stays the preferred follow-up).
- The handover-code-by-email path for a buyer without an account (ADR-017 §8) no longer applies to marketplace orders; it is not changed by this amendment.
- Guest contact entry in the storefront checkout (`GuestCustomerInput`, `setCustomerForOrder`) becomes unused.
- A guest session can still store a shipping address through the Shop API (it can never complete an order); closing that needs custom code and is an owner decision in the plan.
- Open risk: the registration and email-verification path may not keep the guest cart (the storefront verify action does not send the guest session token); the plan requires a test before implementation.
- Reversing or relaxing this amendment needs a superseding ADR.

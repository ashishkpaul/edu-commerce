# ADR-003 — Service Commerce: Prepaid, Postpaid, and Marketplace Checkout

**Status:** Accepted (amended 8 December 2026 — adopts aggregate marketplace checkout via `OrderSellerStrategy`)
**Date:** 2 December 2026
**Owners:** Product / Architecture
**Releases:** 1.0+

---

## Context

Saa9vi sells education services but is not an LMS. Some listings require payment before delivery; others begin with buyer interest and direct seller follow-up. The zero-commission model means Saa9vi does not collect postpaid payments.

Buyers on the marketplace need to be able to add items from multiple sellers to one cart and check out in a single flow. Each seller's payment must settle to the correct seller's Razorpay account.

---

## Decision

### Classifications

- **PREPAID_SERVICE:** checkout before delivery
- **POSTPAID_SERVICE:** enquiry first; external settlement
- **DIGITAL_DOWNLOAD:** delivery mode for downloadable resources (like `LIVE_SESSION` it describes *how* content is delivered, not the payment model). Saleable digital resources — e-books, recorded courses, paid PDFs — are **prepaid** listings with this delivery mode; the 1.0 block is only on the secure-delivery mechanism (signed URLs, expiry, per-customer download limits), not on selling digital content (ADR-011)
- **LIVE_SESSION:** delivery mode (prepaid or postpaid), not payment model
- **PHYSICAL_GOODS** *(proposed, ADR-011)*: shipped goods, prepaid only

### Prepaid — marketplace flow

1. Buyer adds items from one or more sellers to a Default Channel aggregate Order.
2. `MvOrderSellerStrategy.setOrderLineSellerChannel` associates each line with its seller's Channel.
3. The buyer selects per-seller shipping methods during checkout (one method per seller group of lines); `SellerShippingLineAssignmentStrategy` maps each method to the correct lines.
4. Before any charge, the aggregate-level payment boundary checks every seller group (seller `canAcceptPrepaidPayments`, no `POSTPAID_SERVICE` line, shipping line on every line). The buyer then pays once through the marketplace `PaymentMethod` (Default Channel) against the aggregate.
5. When the aggregate reaches `PaymentAuthorized/PaymentSettled`, core's `OrderSplitter` creates one seller Channel Order per seller from `MvOrderSellerStrategy.splitOrder`; each contains only that seller's lines and shipping line. `afterSellerOrdersCreated` routes payment to each seller through `RazorpayCommercePlugin` (payment design: ADR-013 open gate).
6. Single-seller isolation holds on each split Order. The payment-boundary checks (no `POSTPAID_SERVICE`, seller `canAcceptPrepaidPayments`) have already run on the aggregate, per seller group, because the split happens only after payment.
7. Webhook verified, persisted, and processed idempotently per seller Order.
8. Payment confirmed → fulfillment/booking created per seller Order.
9. Commission: 0%.

### Prepaid — seller storefront flow (optional seller storefronts only)

When a buyer is on a seller's own storefront (resolved via host→Channel mapping, ADR-013 §6):

1. The session is in the seller Channel context from the start.
2. The Order contains only that seller's products.
3. The seller's own `RazorpaySellerPaymentHandler` is used directly.
4. `SingleSellerOrderInterceptor` enforces single-seller at cart time.
5. `singleSellerOrderProcess` enforces the payment boundary.
6. Steps 3–9 above (webhook, fulfillment, commission) apply unchanged.

### Postpaid

- `ServiceEnquiry` is the canonical entity.
- Persist before notification; derive seller Channel from Product/listing.
- States: `NEW → ACKNOWLEDGED → CONTACTED → CONVERTED | CLOSED`
- Creates no Order/Payment/Fulfillment.
- Display notice: payment agreed/settled outside Saa9vi.
- A `POSTPAID_SERVICE` line in a marketplace aggregate Order blocks checkout (the check is carried through to the split-Order validation in `singleSellerOrderProcess`).

### Mixed-seller aggregate Orders

Mixed-seller aggregate Orders are **expected and correct** in the Default Channel marketplace cart. The single-seller isolation invariant applies to the **split seller Channel Orders**, not the aggregate. `SingleSellerOrderInterceptor` must not reject mixed-seller carts in the Default Channel.

### LMS boundary

No course authoring, quizzes, gradebooks, or learner progress tracking. BBB meetings are not digital downloads.

---

## Alternatives considered

- **Zero-value Orders for postpaid:** rejected — contaminates reporting.
- **Collect postpaid through Saa9vi:** rejected — violates zero-commission model.
- **Per-seller checkout with each seller's own payment gateway (split-before-pay):** rejected for the marketplace cart — Vendure allows several Payments on one Order, but they are separate buyer-facing gateway journeys, one per seller gateway, and the Default Channel cannot resolve seller `PaymentMethod`s; splitting before payment means N sequential payment journeys for one cart (abandonment, partial-failure states where some seller Orders are paid and others are not). Zero-commission settlement is instead handled by automatic split settlement (Razorpay Route / linked accounts, ADR-013 §2): the buyer pays once and the gateway routes each seller's share to that seller's merchant account; the platform never manually moves money. Sellers who want direct-gateway settlement already have it on their own storefront (seller storefront flow above). **Revisit only if** the Finance/Legal gate decides the marketplace settlement product does not fit the zero-commission model.
- **Marketplace is discovery-only; Buy hands off to seller host:** rejected (ADR-013 amended 8 Dec 2026) — removes the multi-seller cart that is the core marketplace value; the session-switching problem is avoided by keeping one Channel (Default) throughout.
- **Alternate Channel tokens per product in marketplace session:** rejected — per-switch DB writes, lost guest carts; `OrderSellerStrategy` avoids this entirely.

---

## Consequences

- `MvOrderSellerStrategy` is the new required component; it replaces the "no order splitting" deferral from earlier versions of this ADR.
- `SingleSellerOrderInterceptor` must not apply to Default Channel aggregate Orders; it may be retained or relaxed for seller Channel Orders (seller storefronts).
- `singleSellerOrderProcess` applies to split seller Channel Orders.
- Marketplace payment handling (routing, reconciliation, partial failures, refunds) is a substantial new workload in `RazorpayCommercePlugin` (open gate — ADR-013 §7).
- Existing `PREPAID_SERVICE` seller-storefront behaviour is unchanged; the seller's own `PaymentMethod` is used when checking out from the seller's own host.

---

## Validation

- Test that a Default Channel Order can contain lines from two different sellers.
- Test `setOrderLineSellerChannel` returns the correct seller Channel for each line (core stores it as `sellerChannel` / `sellerChannelId`).
- Test that after payment the splitter produces one Order per seller with only that seller's lines and shipping line.
- Test the aggregate payment boundary blocks `ArrangingPayment` when any seller is not ready for prepaid payments, any line is `POSTPAID_SERVICE`, or a line has no seller Channel or no shipping line; no charge is created in those cases.
- Test that `SingleSellerOrderInterceptor` does not block adding a second seller's line to a Default Channel aggregate Order.
- Test webhook idempotency and seller credential resolution per seller Order.
- Test that a `POSTPAID_SERVICE` line blocks checkout for the whole aggregate Order.
- Marketplace checkout release gate M-CHECKOUT (ADR-013 Validation).

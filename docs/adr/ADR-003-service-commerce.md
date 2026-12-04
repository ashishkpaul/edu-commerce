# ADR-003 — Service Commerce: Prepaid, Postpaid, and Single-Seller Checkout

**Status:** Accepted  
**Date:** 2 December 2026  
**Owners:** Product / Architecture  
**Releases:** 1.0+

---

## Context

Saa9vi sells education services but is not an LMS. Some listings require payment before delivery; others begin with buyer interest and direct seller follow-up. Zero-commission model means Saa9vi does not collect postpaid payments.

---

## Decision

### Classifications

- **PREPAID_SERVICE:** checkout before delivery
- **POSTPAID_SERVICE:** enquiry first; external settlement
- **DIGITAL_DOWNLOAD:** downloadable resource via digital fulfillment
- **LIVE_SESSION:** delivery mode (prepaid or postpaid), not payment model

### Prepaid

1. Vendure Order for actual purchase
2. Order in seller Channel context throughout checkout
3. PaymentMethod uses `RazorpaySellerPaymentHandler`
4. Credentials resolved from trusted Order Channel/PaymentMethod (server-side)
5. Webhook verified and processed idempotently
6. Payment settled → fulfillment/booking created
7. Commission: 0%

### Single-seller checkout

- One Order = one seller Channel
- Reject mixed-seller carts via `OrderInterceptor` + payment-boundary validation
- Do not adopt multi-vendor order splitting in initial release

### Postpaid

- `ServiceEnquiry` is canonical entity
- Persist before notification; derive seller Channel from Product/listing
- States: `NEW → ACKNOWLEDGED → CONTACTED → CONVERTED | CLOSED`
- Creates no Order/Payment/Fulfillment
- Display notice: payment agreed/settled outside Saa9vi

### LMS boundary

No course authoring, quizzes, gradebooks, or learner progress tracking. BBB meetings are not digital downloads.

---

## Alternatives considered

- **Zero-value Orders for postpaid:** rejected — contaminates reporting
- **Collect postpaid through Saa9vi:** rejected — violates zero-commission
- **Aggregate multi-seller Orders:** deferred — incompatible with single-seller merchant handling

---

## Consequences

- Prepaid and postpaid have distinct flows and reporting
- `ServiceEnquiry` separate from Orders
- Buyer favorites are not enquiries

---

## Validation

- Test mixed-seller cart rejection at add-to-cart and payment boundaries
- Test webhook idempotency and seller credential resolution

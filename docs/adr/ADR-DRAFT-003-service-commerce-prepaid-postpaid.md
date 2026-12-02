# ADR-DRAFT-003 — Education Service Commerce: Prepaid and Postpaid

- **Status:** Accepted direction.
- **Date:** 2 December 2026.
- **Decision owners:** Product / Architecture.
- **Affected releases:** 1.0 and later.

## Context

Saa9vi sells education services but is not an LMS. Some listings require buyer payment before delivery; other listings begin with buyer interest and direct seller follow-up. Saa9vi operates a zero-commission marketplace and does not collect postpaid seller-buyer payments.

## Decision

### Product/service classifications

- `PREPAID_SERVICE`: buyer checks out and pays before service delivery.
- `POSTPAID_SERVICE`: buyer submits an enquiry; buyer and seller agree and settle payment outside Saa9vi.
- `DIGITAL_DOWNLOAD`: an electronic resource delivered using a digital fulfillment flow.
- `LIVE_SESSION`: a delivery mode that can be prepaid or postpaid; it is not itself a payment model.

### Prepaid

1. Use a Vendure Order for an actual prepaid purchase.
2. Start the active Order in the seller Channel context; keep the Order in that Channel through checkout.
3. Use a Channel-associated PaymentMethod and `RazorpaySellerPaymentHandler`.
4. Resolve seller credentials from the authoritative Order Channel/PaymentMethod server-side.
5. Verify payment and webhook state before settling the Vendure Payment and starting service fulfillment.
6. A service Fulfillment/booking does not itself prove the live meeting was delivered. Meeting/session completion is tracked separately.
7. Saa9vi commission is 0%.

### Single-seller checkout

- One Order may contain products/services from one seller Channel only.
- Use `OrderInterceptor` for add/adjust/remove line validation, plus order-process/payment-boundary validation.
- Reject mixed-seller carts before payment.
- Do not adopt the Vendure example's aggregate multi-vendor order splitting/connected-payment flow in the initial release. Independent seller Razorpay merchant accounts require multi-payment orchestration, partial-failure and reconciliation behavior that is not approved for initial scope.

### Postpaid

- Use one canonical entity, `ServiceEnquiry`.
- Persist the enquiry before sending notification; derive seller Channel from the authoritative Product/listing.
- Suggested lifecycle: `NEW -> ACKNOWLEDGED -> CONTACTED -> CONVERTED | CLOSED`.
- A postpaid enquiry creates no Vendure Order, Payment or Fulfillment.
- Buyer and seller agree and settle payment outside Saa9vi.
- Listings support `pricingDisplayMode` values `FROM`, `INDICATIVE`, `ON_REQUEST`.
- Display a notice that Saa9vi does not collect or verify external postpaid payment.

### Digital downloads and LMS boundary

Use a secure digital fulfillment flow only for actual downloadable resources. A BBB meeting is not a digital download. Do not add course authoring, curriculum, quizzes, gradebooks, assignments or learner progress tracking.

## Alternatives considered

- **Create zero-value Orders for postpaid interest:** rejected; it contaminates Order/payment reporting.
- **Collect external postpaid payment through Saa9vi:** rejected; violates the zero-commission/no-on-platform-flow model.
- **Use one aggregate Order for multiple sellers:** deferred; incompatible with current one-seller merchant handling without a separate orchestration design.
- **Model live meetings as digital downloads:** rejected; they are a live delivery process.

## Consequences

- Prepaid and postpaid have distinct state, reporting and operational flows.
- `ServiceEnquiry` is separate from Orders.
- Buyer favorites are not enquiries and do not notify sellers.
- Fulfillment records service booking/delivery state; BBB meeting lifecycle records live delivery.

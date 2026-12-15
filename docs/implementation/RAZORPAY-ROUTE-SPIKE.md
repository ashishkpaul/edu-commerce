# Razorpay Route Spike Plan — Marketplace Settlement & Refund Reversal

**Status:** Proposed (not yet implemented) · **Revised:** 12 December 2026  
**Owner:** Engineering (Finance/Legal for Task 0)  
**Blocks:** Marketplace checkout gate (M-CHECKOUT), `RazorpayCommercePlugin` (plugin 2), ADR-013 §8 payment gate  
**Related:** [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md), [ADR-022](../adr/ADR-022-promotion-policy-across-split.md), [ADR-023](../adr/ADR-023-fee-bearer-decision.md), [PLUGIN-ROADMAP §3.2](PLUGIN-ROADMAP.md), [ADR-018 sign-off pack](../governance/ADR-018-SIGNOFF-PACK.md)  

---

## Goal

Decide, with evidence, whether Razorpay Route can settle each split seller Order to the right seller's linked account after one buyer payment on the Default Channel aggregate, and whether refunds can reverse the buyer charge and the seller transfer together. The output is a **go / go-with-changes / no-go** decision, recorded in the register.

This spike is the **critical path** for 1.0 marketplace checkout: ADR-013 rejected split-before-pay, so a no-go has no cheap fallback. Run it in parallel with code, starting now.

## Time-box and decision

| Item | Value |
|---|---|
| Time-box | 2 weeks of calendar time (fill in start date and owner) |
| **Go** | Tasks 0 to 3 pass; fee debits and refund reversal behave as documented; seller approval rate acceptable (Task 5). |
| **Go with changes** | Works through a different lane than planned (for example Payments API instead of Orders API); design updated and ADR-013 §8 amended. |
| **No-go** | Regulatory or commercial blocker (Task 0), or refund reversal cannot be made reliable. Then decide: postpaid-only marketplace plus seller storefront checkout, or a different gateway/settlement model. Pre-agree who decides. |

## Background (checked 12 Dec 2026)

Razorpay Route (docs: <https://razorpay.com/docs/payments/route/transfer-funds-to-linked-accounts.md>):

- **Transfer via Orders API:** declared **at Razorpay order creation**, API only; `partial_payment` must be off; INR only; created after capture; on failure retried on consecutive days, up to 3 retries.
- **Transfer via Payments API:** created from a **captured** payment, full or partial amount.
- **Direct Transfer:** from account balance; on request only.
- **Linked accounts:** 24-hour cooling period before transfers; webhook `transfer.processed`.
- **Fees:** gateway fee on the full payment plus 0.25% + GST per transfer, both from the platform balance (ADR-023).
- **Refunds:** paid from the primary account; a matching linked-account reversal is needed, manually or with the reverse-all option (<https://razorpay.com/docs/route/dashboard/>).

Vendure 3.8.2 (`packages/core/src/service/helpers/order-splitter/order-splitter.ts`; the file is byte-identical in 3.8.3): `createSellerOrders` duplicates lines and shipping lines (new IDs), reprices in the seller Channel, then calls `afterSellerOrdersCreated(ctx, aggregate, sellerOrders)` with the order's context. See ADR-022.

## Design constraint the spike must settle: which transfer lane

The buyer pays **before** the split, and seller Order totals exist only **after** it. An Orders-API transfer must be declared when the Razorpay order is created, i.e. from aggregate lines, before seller Orders exist. A Payments-API transfer is created after capture, inside `afterSellerOrdersCreated`, from the real seller Order totals (ADR-022 D2/D3).

**Working hypothesis:** Payments API after capture is the primary lane. The spike must confirm this, and compare it with a pre-computed Orders-API lane (amounts computed from aggregate lines by the same grouping as `splitOrder`, then asserted equal to seller Order totals after the split).

## Spike tasks

### Task 0 — Eligibility and compliance (Finance / Legal, in parallel)

| Sub-task | Exit criteria |
|---|---|
| 0.1 Written confirmation from Razorpay that this model is supported: platform collects, 0% commission lines, per-seller linked accounts, education marketplace with individual sellers | Written answer on file |
| 0.2 Review Razorpay's RBI compliance FAQ for Route (<https://razorpay.com/docs/payments/route/faqs>) against the e-commerce operator position (TCS, GST) | Finance/Legal note on file |
| 0.3 Pricing: negotiated gateway and transfer rates | Rates recorded for ADR-023 |

### Task 1 — Linked-account setup and fees

| Sub-task | Exit criteria |
|---|---|
| 1.1 Route enabled on the platform merchant | Route product enabled |
| 1.2 Create linked accounts for test sellers (individual and business), observe 24h cooling | Accounts activated |
| 1.3 **Measure** gateway and transfer fee debits on the platform account (input to ADR-023; do not assume) | Actual debits recorded |
| 1.4 Platform balance too low for fees: what happens to the transfer? | Behaviour documented; alert rule defined |
| 1.5 `transfer.processed` webhook: persist first, idempotent processing (roadmap P6) | Duplicate events create no duplicate transfers |

### Task 2 — Transfer lane and mapping

| Sub-task | Exit criteria |
|---|---|
| 2.1 Build both lanes (Payments API after capture; Orders API with pre-computed amounts) for a 3-seller cart | Both work or one is ruled out |
| 2.2 One transfer per seller Order; store `razorpay payment/transfer id ↔ seller Order id` binding | Binding persisted |
| 2.3 Exact amount and currency match against the provider (roadmap P3); global `transactionId` uniqueness (P4) | Enforced |
| 2.4 ADR-022 invariant (Σ seller totals + fees = aggregate) checked before any transfer; forced mismatch → hold, no transfer | Hold state works |
| 2.5 Partial failure: one transfer fails, others succeed; retry is idempotent | Others unaffected; no duplicates |
| 2.6 Throw inside `afterSellerOrdersCreated`: is the split rolled back or left in a recoverable state? | Behaviour documented (it runs with the order's context) |
| 2.7 `on_hold` transfers: usable to delay release until delivery, and its effect on refunds | Documented |


### Task 3 — Refund reversal

| Sub-task | Exit criteria |
|---|---|
| 3.1 Full refund: platform refund plus linked-account reversal for each affected seller | Both legs complete |
| 3.2 Partial refund of one seller's line (including that seller's share of shipping) leaves other sellers untouched | Proportional reversal verified |
| 3.3 Idempotent refund and reversal per seller Order | No duplicates on retry |
| 3.4 Seller's linked-account balance too low to reverse: what happens, and who covers it? | Behaviour and policy documented |
| 3.5 Vendure side: how the refund is recorded when the buyer's Payment is on the aggregate and settlement Payments on seller Orders (ADR-013 §8) | Data model decision |
| 3.6 Chargebacks/disputes on a split payment | Flow documented |


### Task 4 — Fee model (ADR-023)

| Sub-task | Exit criteria |
|---|---|
| 4.1 Fees on a single-seller and a 3-seller cart match, or differ from, the ADR-023 table | Table updated with measured values |
| 4.2 Whether fees are returned on refund | Documented |
| 4.3 Per-order marketplace fee (NETTED) stays distinct from Razorpay fees in the ledger | Separate ledger lines |


### Task 5 — Seller KYC funnel

| Sub-task | Exit criteria |
|---|---|
| 5.1 Create linked accounts for a sample of real seller types (individual tutor without GST, small academy, GST-registered business) | Approval/needs-clarification outcome and elapsed time per type |
| 5.2 Estimate the share of sellers who can accept prepaid (`canAcceptPrepaidPayments`) and what the marketplace looks like at that share | Number recorded; product impact noted |


## Dependencies

- `RazorpayCommercePlugin` not yet started; the spike informs its design.
- Roadmap P1 to P8 payment-handler rules apply to spike code.
- Finance/Legal sign-off on ADR-023 for the fee model; ADR-018 sign-off pack only if delivery fees are in scope.

## Deliverables

1. Spike report: lane decision, fee debits, refund reversal behaviour, KYC funnel result, go/no-go.
2. Updated `RazorpayCommercePlugin` design doc.
3. Test cases: transfer, partial failure, hold on invariant failure, refund reversal, idempotency.
4. Register update: ADR-013 §8 gate closed or amended; ADR-023 and ADR-022 updated with findings.

## Open questions after the spike

- Does Route support the expected transaction volume?
- What is the operating procedure when a reversal cannot be funded by the seller?

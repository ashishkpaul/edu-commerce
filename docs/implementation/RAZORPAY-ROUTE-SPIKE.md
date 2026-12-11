# Razorpay Route Spike Plan — Marketplace Settlement & Refund Reversal

**Status:** Proposed (not yet implemented)  
**Date:** 11 December 2026  
**Owner:** Engineering  
**Blocks:** Marketplace checkout gate (M-CHECKOUT), `RazorpayCommercePlugin` (plugin 2)  
**Related:** [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md), [ADR-023](ADR-023-fee-bearer-decision.md), [PLUGIN-ROADMAP §3.2](../implementation/PLUGIN-ROADMAP.md), [ADR-018-SIGNOFF-PACK](../governance/ADR-018-SIGNOFF-PACK.md)

---

## Goal

Prove that Razorpay Route (linked accounts) can reliably settle each split seller Order to the correct seller's linked Razorpay account after a single buyer payment on the Default Channel aggregate, and that refunds correctly reverse both the buyer charge and the linked-account transfer.

## Background

From the cross-check of Razorpay docs (11 Dec 2026):

- **Transfer via Orders API:** Transfers can be set up at order creation. After payment is captured and the order is paid, the transfer is automatically created and settled to the respective Linked Accounts.
- **Transfer via Payments API:** Transfers can be initiated from a payment received from a customer.
- **Direct Transfer:** Transfer funds directly from account balance.
- **Linked account cooling period:** 24 hours after creation before transfers can be initiated.
- **Transfer via Order constraints:** Only via API, `partial_payment` must be `false`, INR currency only, max 3 retries on failure (starting next day, consecutive days).
- **Webhook:** `transfer.processed` event.
- **Fees:** Gateway fee charged on capture of the full payment amount (before split). Transfer fee (0.25% + GST) charged on each transfer amount. Both debited from the platform account. Transfer happens only if platform balance covers the fees (ADR-023).
- **Refunds:** A refund is paid out of the primary (platform) account. A matching reversal must be created for the linked account, manually or via the reverse-all option.

From Vendure core 3.8.2 source (`order-splitter.js`):

- `OrderSplitter.createSellerOrders()` runs `afterSellerOrdersCreated(ctx, aggregate, sellerOrders)` after creating seller Orders (post-payment).
- Seller OrderLines are copies with new IDs.
- Shipping line prices are not recalculated; shipping promotions are re-applied in the seller Channel.

---

## Spike Tasks

### Task 1 — Razorpay Route linked-account setup feasibility

| Sub-task | Detail | Exit criteria |
|---|---|---|
| 1.1 | Confirm Razorpay Route API availability for the project's Razorpay account (merchant must be onboarded to Route) | Route product enabled on platform Razorpay merchant |
| 1.2 | Create linked accounts for test sellers via Razorpay API | Linked accounts created, 24h cooling period observed |
| 1.3 | Verify transfer fee and gateway fee debit behaviour on the platform account | Fees match ADR-023 D1/D2 (platform bears both) |
| 1.4 | Test Transfer via Orders API: create order with transfer to linked account, capture payment, verify auto-transfer | Transfer auto-created after capture, settled to linked account |
| 1.5 | Test Transfer via Payments API as alternative | Transfer initiated from payment, settled to linked account |
| 1.6 | Handle `transfer.processed` webhook idempotently | Webhook persisted, duplicate transfers not created |

### Task 2 — Split seller Order to Razorpay transfer mapping

| Sub-task | Detail | Exit criteria |
|---|---|---|
| 2.1 | Map each Vendure seller Order to one Razorpay linked-account transfer | One transfer per seller Order |
| 2.2 | Store binding: Razorpay order_id/payment_id → Vendure seller Order ID | `receipt` or `notes.vendureOrderCode` binding stored |
| 2.3 | Verify exact amount and currency match between Razorpay payment and Vendure seller Order | Amount/currency match enforced (PLUGIN-ROADMAP P3) |
| 2.4 | Global `transactionId` uniqueness check (Vendure Payment is not Channel-aware) | Cross-Channel replay prevented (PLUGIN-ROADMAP P4) |
| 2.5 | Handle partial failure: one transfer fails while others succeed | Failed transfer retried (max 3), others unaffected |

### Task 3 — Refund reversal for linked accounts

| Sub-task | Detail | Exit criteria |
|---|---|---|
| 3.1 | Confirm Razorpay refund flow: refund paid out of primary account | Refund debit confirmed on platform account |
| 3.2 | Create matching reversal for the linked account (manual or reverse-all) | Linked account reversal created for each refund |
| 3.3 | Idempotent refund per seller Order | Duplicate refunds prevented |
| 3.4 | Refund must reverse both the buyer charge (aggregate) and the seller transfer (seller Order) | Cross-Payment reversal verified |
| 3.5 | Partial refund: proportional reversal across split seller Orders | Proportional reversal logic verified |

### Task 4 — Fee model validation (ADR-023)

| Sub-task | Detail | Exit criteria |
|---|---|---|
| 4.1 | Verify gateway fee debited from platform account on full payment amount | Matches ADR-023 D1 |
| 4.2 | Verify transfer fee (0.25% + GST) debited per transfer | Matches ADR-023 D2 |
| 4.3 | Confirm transfer only happens if platform balance covers fees | Balance check verified |
| 4.4 | Verify per-order marketplace fee (₹5, NETTED mode) is separate from gateway/transfer fees | Surcharge on seller Order distinct from Razorpay fees |

## Dependencies

- `RazorpayCommercePlugin` (plugin 2) not yet started — spike informs its design
- PLUGIN-ROADMAP P1–P8 payment-handler rules must be followed
- Finance/Legal sign-off on fee-bearer model (ADR-023 D4) before NETTED mode
- ADR-018 sign-off pack (Q1–Q4) if delivery fees are in scope

## Deliverables

1. Spike report documenting Route API behaviour, transfer flow, refund reversal, and fee debits
2. Updated `RazorpayCommercePlugin` design doc incorporating spike findings
3. Test cases for: linked-account transfer, partial failure, refund reversal, idempotency

## Open questions after spike

- Does Razorpay Route support the project's expected transaction volume?
- What are the actual negotiated gateway and transfer rates (vs. published example rates)?
- How are disputes/chargebacks handled for split seller Orders?
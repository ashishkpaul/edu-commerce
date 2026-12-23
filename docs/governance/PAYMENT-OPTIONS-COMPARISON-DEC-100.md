# Marketplace Payment Options — Comparison for DEC-100 (Proposed)

**Date:** 23 December 2026  
**Status:** Comparison only. **No option is chosen, recommended or accepted.** No ADR is amended, no payment code is authorised, and no fee, settlement or tax conclusion is recorded here.  
**Related:** [DEC-005, DEC-007, DEC-099, DEC-100 and the open gates](DECISION-REGISTER.md), [ADR-002](../adr/ADR-002-free-marketplace.md), [ADR-003](../adr/ADR-003-service-commerce.md), [ADR-011](../adr/ADR-011-physical-goods.md), [ADR-014](../adr/ADR-014-portal-revenue-services.md), [ADR-023](../adr/ADR-023-fee-bearer-decision.md), [Route spike plan](../implementation/RAZORPAY-ROUTE-SPIKE.md), [CA review brief](CA-REVIEW-BRIEF-DEC-099.md)

---

## 1. The question

How does a buyer pay for a **marketplace** (Default Channel) order, given that sellers keep their money and Saa9vi charges 0% commission? Three options are compared. They are not mutually exclusive over time.

| | Option | Short description |
|---|---|---|
| **A** | Seller's own Razorpay account | Extend the existing seller Razorpay integration (Flow B) to marketplace checkouts. Buyer pays into the seller's merchant account. This is the direction recorded in DEC-099. |
| **B** | Seller-owned QR / COD | Buyer pays the seller directly by UPI QR or cash on delivery. The seller confirms receipt in the Dashboard. Saa9vi has no gateway involvement. |
| **C** | Razorpay Route | Buyer pays the platform's Razorpay account once on the Default Channel aggregate Order; Route transfers each seller's share to a linked account. This is the accepted direction today (DEC-005). |

## 2. What exists today (checked in code, 23 Dec 2026)

- **Flow B, seller storefront:** `sellerPaymentHandler`, seller-Channel Orders only, using the seller's `RazorpayMerchantAccount` (encrypted key secret and webhook secret). It rejects Default Channel Orders.
- **Flow A, marketplace aggregate:** `marketplacePaymentHandler` on the platform Razorpay account, for the Default Channel aggregate Order.
- **Route:** transfer and refund-reversal code exists behind `enableRouteTransfers` (default off). The [Route spike](../implementation/RAZORPAY-ROUTE-SPIKE.md) is still Proposed, so no go / no-go is recorded.
- **Manual payment (B):** nothing exists. Vendure's dummy handler is development only, and our config loads it only when `IS_DEV` is true.
- **Cart:** Vendure keeps one active Order per buyer by default. No custom `ActiveOrderStrategy` is configured.
- **Saa9vi's own subscription billing:** not implemented. It would use the platform Razorpay account (DEC-090, DEC-088; `PORTAL_SERVICE` is not authorised). It is independent of A, B and C in all three.

## 3. Comparison

| Dimension | A: seller Razorpay | B: seller QR / COD | C: Razorpay Route |
|---|---|---|---|
| Buyer pays | Seller's Razorpay account | Seller directly (UPI QR, cash) | Platform Razorpay account |
| Saa9vi holds buyer money | No | No | Platform account receives it, then transfers |
| Saa9vi holds seller credentials | Yes, API keys (or OAuth if Razorpay requires it) | No; seller UPI ID / QR image only | Linked-account ids, not API secrets |
| Cart model needed | One active cart per seller (DEC-099, needs design) | Same | Existing multi-seller aggregate cart |
| Where the Payment must live | Preferred in DEC-099: aggregate Order (undecided) | **Seller-Channel Order**, because a seller cannot see or settle a Default Channel Order | Aggregate Order; seller Orders created by the splitter |
| Built today | Flow B handler and entity; marketplace use not built | Nothing | Aggregate handler and Route code (off) |
| Main new work | Handler for marketplace use, payment link between aggregate and seller Orders, cart model, credential controls | Manual handler, seller confirm / reject / cancel mutations with audit, expiry job, seller payment details, cart model; for COD, a custom order transition so a shipped Order can have an unsettled Payment | Route spike, settlement and refund-reversal proof, settlement-held handling |
| Razorpay gate | **Blocking:** written confirmation that holding sellers' API keys is permitted, versus Technology Partner registration and OAuth | None for buyer payments | **Blocking:** Route approval, linked-account onboarding and its commercial terms (spike Task 0) |
| CA / tax gate | Section 52 applicability and the ₹5 fee's GST and invoicing (open gate) | Same questions, and the answer may differ because Saa9vi never touches the money; only the CA can say | Same questions, plus the platform receiving the consideration |
| ₹5 per-order fee mode (ADR-014) | `INVOICED` only (`NETTED` needs control of settlement) | `INVOICED` only | `NETTED` possible in principle; Finance/Legal approval still needed |
| Who bears gateway fees | Seller (proposed in DEC-099) | None (cash / UPI) | Platform under ADR-023 (Proposed) unless changed |
| Refunds | Through the seller's merchant account | Outside the system; seller refunds the buyer and records it | From the platform account with a matching transfer reversal |
| Evidence for reconciliation | Gateway record | Seller's own attestation only; no gateway evidence | Gateway record |
| Dispute / fraud exposure | Gateway chargeback rules apply to the seller | "I paid" versus "not received" cannot be proven by Saa9vi; COD adds remittance and fraud risks (ADR-011 gate) | Chargebacks land on the platform account first |
| Accepted or proposed decisions it changes | DEC-005 (aggregate settlement), DEC-007 (multi-seller cart), ADR-002 item 4, DEC-063 / ADR-023 | The same, plus ADR-011 (COD deferred, open gate) and DEC-099's "static UPI QR is out of scope" | None accepted; ADR-023 (Proposed) would stay and DEC-099 would not proceed |

## 4. Points that apply to every option

- The Dashboard and Channel isolation rules apply: a seller sees and acts only on their own Channel's Orders.
- A buyer must never be able to mark a payment received, settled or refunded.
- Seller credentials, tokens and account identifiers are never logged or shown in chat, and PAN / GSTIN-style identifiers stay encrypted or masked (ADR-015).
- Vendure core's `settlePayment` requires `UpdateOrder`, which seller owners already hold. It records no reason or audit. Any option that relies on seller confirmation needs its own audited mutation.
- Whichever option is chosen, a separate payment implementation plan is written and approved before any code. Acceptance of a decision does not authorise payment implementation, Finance / Legal approvals or a production release.

## 5. What must be decided by the owner

1. Which option (or sequence, such as B first and A later) is the target for the marketplace.
2. Whether DEC-099 remains the single direct-payment decision or is replaced by DEC-100 once chosen.
3. For B: whether COD is in scope at all, the QR payment deadline, and who handles "paid / not received" disputes.
4. For A: the Razorpay written answer (API keys versus Technology Partner and OAuth).
5. For all: the CA answers in the [review brief](CA-REVIEW-BRIEF-DEC-099.md), and whether the ₹5 fee is invoiced monthly (ADR-014, DEC-090).

## 6. Not decided here

The option, the cart model, the Payment record owner, the handler design, fee treatment, tax treatment, refund handling for QR / COD, and the rollout order.

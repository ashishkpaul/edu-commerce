# Marketplace Payment Options — Comparison for DEC-100 (Proposed)

**Date:** 23 December 2026 (revised the same day after review)  
**Status:** Comparison only. **No option is chosen, recommended or accepted.** No ADR is amended, no payment code is authorised, and no fee, settlement or tax conclusion is recorded here.  
**Owner decision:** Pending. Selected option: none. Decision date: pending.  
**Related:** [DEC-005, DEC-007, DEC-099, DEC-100 and the open gates](DECISION-REGISTER.md), [ADR-002](../adr/ADR-002-free-marketplace.md), [ADR-003](../adr/ADR-003-service-commerce.md), [ADR-011](../adr/ADR-011-physical-goods.md), [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md), [ADR-014](../adr/ADR-014-portal-revenue-services.md), [ADR-023](../adr/ADR-023-fee-bearer-decision.md), [Route spike plan](../implementation/RAZORPAY-ROUTE-SPIKE.md), [CA review brief](CA-REVIEW-BRIEF-DEC-099.md)

---

## 1. The question

How does a buyer pay for a **marketplace** (Default Channel) order, given that sellers keep their money and Saa9vi charges 0% commission? Three options are compared. They are not mutually exclusive over time.

| | Option | Short description |
|---|---|---|
| **A** | Seller's own Razorpay account | Extend the existing seller Razorpay integration (Flow B) to marketplace checkouts. Buyer pays into the seller's merchant account. This is the direction recorded in DEC-099. |
| **B** | Seller-owned QR / COD | Buyer pays the seller directly by UPI QR or cash on delivery. The seller confirms receipt in the Dashboard. Saa9vi has no gateway involvement. |
| **C** | Razorpay Route | Buyer pays the platform's Razorpay account once on the Default Channel aggregate Order; Route transfers each seller's share to a linked account. This is the accepted direction today (DEC-005). |

## 2. Objectives and constraints

Any option that is selected must:

1. Keep zero-percentage marketplace commission (DEC-003, ADR-002). Zero commission does not mean zero gateway cost, statutory deduction or platform service charge.
2. Not treat sellers' sale proceeds as Saa9vi revenue.
3. Keep order ownership, fulfilment and refund accountability at the seller level.
4. Give reliable payment confirmation and reconciliation.
5. Keep Channel isolation and seller authorisation.
6. Avoid payment custody or settlement duties that are not needed.
7. Have written Finance, Legal, CA and payment-provider approval, where applicable, before production activation.

## 3. What exists today (checked in code, 23 Dec 2026)

- **Flow B, seller storefront:** `sellerPaymentHandler`, seller-Channel Orders only, using the seller's `RazorpayMerchantAccount` (encrypted key secret and webhook secret). It rejects Default Channel Orders.
- **Flow A, marketplace aggregate:** `marketplacePaymentHandler` on the platform Razorpay account, for the Default Channel aggregate Order.
- **Route:** transfer and refund-reversal code exists behind `enableRouteTransfers` (default off). The [Route spike](../implementation/RAZORPAY-ROUTE-SPIKE.md) is still Proposed, so no go / no-go is recorded.
- **Manual payment (B):** nothing exists. Vendure's dummy handler is development only, and our config loads it only when `IS_DEV` is true.
- **Cart:** Vendure keeps one active Order per buyer by default. No custom `ActiveOrderStrategy` is configured.
- **Saa9vi's own subscription billing:** not implemented. It would use the platform Razorpay account (DEC-090, DEC-088; `PORTAL_SERVICE` is not authorised). It is independent of A, B and C.

## 4. Comparison

| Dimension | A: seller Razorpay | B: seller QR / COD | C: Razorpay Route |
|---|---|---|---|
| Buyer pays | Seller's Razorpay account | Seller directly (UPI QR, cash) | Platform Razorpay account |
| Saa9vi holds buyer money | No | No | Platform account receives it, then transfers |
| Saa9vi holds seller credentials | Yes, API keys (or OAuth if Razorpay requires it) | No; seller UPI ID / QR image only | Linked-account ids, not API secrets |
| Cart model needed | One active cart per seller (DEC-099, needs design) | One active cart per seller (needs the same design) | Existing multi-seller aggregate cart |
| Where the Payment lives | **Unresolved.** DEC-099 prefers the aggregate Order, with a durable link to each seller Order. This is not proven and must be shown in tests (settlement, refunds, webhooks, reconciliation) | **Seller-Channel Order, required**: a seller cannot see or settle a Default Channel Order | Aggregate Order; seller Orders created by the splitter |
| Built today | Flow B handler and entity; marketplace use not built | Nothing | Aggregate handler and Route code (off) |
| Main new work | Handler for marketplace use, the aggregate-to-seller Payment link (if kept), cart model, credential controls | Manual handler, seller confirm / reject / cancel mutations with audit, expiry job, seller payment details, cart model. COD additionally needs the spike in section 5 | Route spike, settlement and refund-reversal proof, settlement-held handling |
| Razorpay gate | **Blocking:** written confirmation that holding sellers' API keys is permitted, versus Technology Partner registration and OAuth | None for buyer payments | **Blocking:** Route approval, linked-account onboarding and its commercial terms (spike Task 0) |
| CA / tax gate | Open. The [CA brief](CA-REVIEW-BRIEF-DEC-099.md) covers this scenario (scenario A) | Open and **not the same analysis**: Saa9vi does not collect the consideration, which may change the answer. Covered in scenario B of the brief | Open and **not the same analysis**: the platform receives the consideration. Covered in scenario C of the brief |
| ₹5 per-order fee (ADR-014), proposed compatibility | `INVOICED` is the compatible mode; `NETTED` is not, because Saa9vi does not control settlement | Same as A | `NETTED` may be compatible; it depends on the settlement implementation and permission to deduct |
| Who bears gateway fees | Seller (proposed in DEC-099) | None for cash; the seller's bank for UPI | Platform under ADR-023 (Proposed) unless changed |
| Refunds | Through the seller's merchant account | Outside the system; seller refunds the buyer and records it | From the platform account with a matching transfer reversal |
| Evidence for reconciliation | Gateway record | Seller's own attestation only; no gateway evidence | Gateway record |
| Dispute / fraud exposure | Gateway chargeback rules apply to the seller | "Paid" versus "not received" cannot be proven by Saa9vi; COD adds remittance and fraud risks (ADR-011 gate) | Chargebacks land on the platform account first |

Fee modes are shown as proposed compatibility only. `INVOICED` stays subject to the DEC-090 monthly billing decision and Finance/Legal approval, and no fee is charged by this document.

## 5. Option B: QR and COD are different cases

**QR** is the simpler case. The seller confirms receipt before shipping, so the normal Order lifecycle works. A buyer-uploaded screenshot or typed UTR never settles a Payment.

**COD** is not simply another payment method beside QR. Vendure's default Order process allows `PaymentAuthorized` to move only to `PaymentSettled`, `Cancelled`, `Modifying` or `ArrangingAdditionalPayment`, so an Order cannot be shipped before its Payment is settled. COD would need a custom `OrderProcess` transition and a spike that covers:

- progress from `PaymentAuthorized` to shipping and fulfilment;
- cash-collection confirmation after delivery;
- failed delivery and returned shipments;
- cancellation and payment expiry;
- seller reconciliation and audit.

COD also stays behind the ADR-011 gate (reconciliation, remittance, fraud controls) until Product/Finance decide it.

For both, Vendure core `settlePayment` needs `UpdateOrder`, which seller owners already hold, and it records no reason or audit. Seller confirmation therefore needs its own audited mutation.

## 6. Compliance and external approval gates

No tax exemption or regulatory approval is assumed.

- **A:** Razorpay's written answer on API keys versus Technology Partner and OAuth; CA assessment of the actual fund flow, GST Section 52 and the income-tax e-commerce provisions (Income-tax Act 2025 Section 393); documentation of seller gateway fees and refund responsibility.
- **B:** CA assessment of the same provisions for direct seller QR / COD payments. Direct payment does not automatically remove every e-commerce operator obligation. COD stays behind the ADR-011 gate. Product/Legal define refund, non-receipt dispute and seller-confirmation policy. Seller identity and payment-account ownership are verified.
- **C:** Razorpay's approval of the Route and linked-account arrangement; Finance/Legal approval of the payment arrangement and its classification; CA assessment of the same provisions; the Route spike (capture, transfer, partial failure, refund reversal, fee debits, reconciliation); ADR-023 Finance/Legal sign-off before real marketplace payments.

The [CA brief](CA-REVIEW-BRIEF-DEC-099.md) states the factual scenario for each option separately. Engineering has not checked the tax provisions and records no conclusion.

## 7. Impact on existing decisions, by option

| Existing decision | Status | If A | If B | If C |
|---|---|---|---|---|
| DEC-003 / ADR-002, zero commission | Accepted | Preserved | Preserved | Preserved |
| DEC-005, marketplace payment through the platform with Route | Accepted | Superseded or amended | Superseded or amended | Preserved |
| DEC-007, multi-seller aggregate Order and splitter | Accepted | Reassess | Reassess | Preserved |
| ADR-013, marketplace checkout | Accepted direction, payment gates open | Amend cart and payment design | Amend cart and payment design | Preserved, subject to gates |
| ADR-011, COD | Open gate | Not affected | COD needs the gate closed | Not affected |
| ADR-023, fee bearer | Proposed | Reassess | Reassess | Needs approval if Route proceeds |
| DEC-099, direct seller payment | Proposed | Becomes the working decision, details revisited | Scope and relationship revisited | Would not proceed |

Selecting A or B needs a formal review of the accepted decisions they supersede. Selecting C confirms DEC-005; it does not authorise a payment launch or approve ADR-023. This document itself supersedes nothing.

## 8. What the owner decides

1. Which option, or sequence (for example B first and A later), is the target for the marketplace. The choice should weigh the real costs of each: manual payment evidence and seller support (B), credential approval and handling (A), Route fees and platform duties (C), and statutory responsibilities for all three. An option should not be chosen or deferred only because it looks simpler.
2. Whether DEC-099 stays the direct-payment decision or is replaced.
3. For B: whether COD is in scope, the QR payment deadline, and who handles "paid / not received" disputes.
4. For A: Razorpay's written answer.
5. For all: the CA answers and the fee invoicing question (ADR-014, DEC-090). The non-payment response for an unpaid fee invoice stays a separate Product/Finance decision under ADR-014.

## 9. Scope boundary

This Proposed decision does not select an option, supersede DEC-005, amend any ADR, or authorise any removal or change of existing Razorpay handlers, merchant accounts, Route code or webhook routes. It authorises no migration, no payment implementation and no production activation. All implementation needs a separate plan and explicit owner approval.

## 10. Not decided here

The option, the cart model, the Payment record owner, the handler design, fee treatment, tax treatment, refund handling for QR / COD, and the rollout order.

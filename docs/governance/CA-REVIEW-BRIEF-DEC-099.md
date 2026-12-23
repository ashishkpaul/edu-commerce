# CA Review Brief — Direct-to-Seller Payment Flow (DEC-099, Proposed)

**For:** Chartered Accountant, Finance and Legal  
**Date:** 23 December 2026  
**Status:** Questions only. Engineering has reached no tax or legal conclusion, and nothing here is approved. [DEC-099](DECISION-REGISTER.md) is **Proposed**.  
**Related:** [ADR-014](../adr/ADR-014-portal-revenue-services.md) (the ₹5 per-order fee), [DEC-090](DECISION-REGISTER.md) (monthly billing)

---

## 1. The proposed flow

1. A buyer checks out products from **one seller only**. Each seller has a separate cart and checkout.
2. The buyer pays through **Razorpay, into the seller's own merchant account**. Saa9vi does not receive or hold the sale proceeds and does not control when the seller is settled.
3. The seller bears their own gateway fees. Saa9vi charges **0% commission**.
4. Saa9vi's only proposed charge is a fixed **₹5 per seller Order**, billed to the seller. Because Saa9vi does not control the seller's settlement, the fee cannot be deducted from it. The proposed mode is a **monthly invoice in arrears** to the seller (ADR-014 `INVOICED`), starting only when billing is implemented, tested and approved (DEC-090). Until then the fee is recorded but not charged.
5. Refunds are issued from the original seller merchant account. Orders can be cancelled before fulfilment, and the fee for such an Order is reversed.

Razorpay's written confirmation that this credential model is permitted is a separate, blocking gate (DEC-099) and is not part of this brief.

## 2. Questions for the CA

**A. Section 52 (TCS)**
1. Does Section 52 of the CGST Act apply to Saa9vi in this flow, given that the buyer pays the seller's own merchant account and Saa9vi does not collect the consideration?
2. If it does not apply, what conditions or facts should be recorded to support that position?
3. If it applies in any form, who is the collecting party for each step, and which records would be needed?

**B. The ₹5 fee: GST**
4. Is the fee a taxable supply by Saa9vi to the seller? Under which classification, and who is the recipient for invoicing?
5. Is the ₹5 amount treated as inclusive or exclusive of GST, and does that choice need to be fixed before invoicing starts?
6. How should a fee that is reversed for a cancelled Order be treated (credit note, or no invoice raised)?

**C. Invoicing**
7. Which entity issues the invoice, in what format, and at what point (monthly in arrears, per Order, or both)?
8. What must the invoice show (seller details, Order references, period, quantity)? Does a monthly invoice covering many small per-Order fees satisfy the rules?
9. If a seller does not pay the invoice, what is the correct treatment (overdue handling, write-off, interest)?

**D. Refunds and cancellations**
10. How are buyer refunds, returns and partial refunds reflected for the seller's tax position and for Saa9vi's fee, when the money moves between the buyer and the seller only?
11. Does Saa9vi have any obligation when a refund is issued after the month in which the Order was invoiced?

**E. Reconciliation and records**
12. Which records should Saa9vi keep for each Order, and for how long?
13. Is a monthly reconciliation of fee invoices to Order records sufficient, or is a different cadence needed?

## 3. What engineering will keep, whatever the answer

For every Order the system keeps the transaction reference, seller, amount, refund and cancellation records, so a later reconciliation is possible. Checkout does **not** calculate, show or deduct any TCS amount until the CA gate in the Decision Register is closed. This brief changes no payment behaviour, no fee collection and no settlement.

## 4. What we need back

Written answers to questions 1 to 13, or the points that need more facts, with any conditions stated. The answers will be recorded in the Decision Register and decide whether DEC-099 can move from Proposed, together with Razorpay's written confirmation.

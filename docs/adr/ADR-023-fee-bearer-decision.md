# ADR-023 — Gateway and Transfer Fee-Bearer Decision

**Status:** Accepted  
**Date:** 11 December 2026  
**Owners:** Finance / Legal / Product / Engineering  
**Releases:** 1.1+ (fee models)  
**Related:** [ADR-002](../adr/ADR-002-free-marketplace.md), [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md), [ADR-014](../adr/ADR-014-portal-revenue-services.md), [ADR-018-SIGNOFF-PACK](../governance/ADR-018-SIGNOFF-PACK.md), [DEC-044](../governance/DECISION-REGISTER.md#dec-044)

---

## Context

Razorpay's Route / linked-accounts product charges two categories of fees on marketplace transactions:

1. **Gateway fee:** Charged on capture of the **full** payment amount, before any split. Razorpay's published example: ₹1,000 payment at a 2% plan → gateway fee = 1000 × 2% × 1.18 GST = **₹23.60**, debited from "Your Account Balance" (the platform account).

2. **Transfer fee:** Charged on each linked-account transfer at **0.25% + GST** of the transfer amount. Razorpay's example: ₹900 transfer → transfer fee = 900 × 0.25% × 1.18 GST = **₹2.66**, also debited from the platform account balance. The transfer happens **only if the platform balance covers** the fees (e.g. balance ≥ ₹26.56 in the example).

Both fees land on the **platform account**, not the seller's linked account. The seller receives the transfer amount net of the transfer fee.

ADR-002 describes the platform account as a "pass-through" for seller settlement. ADR-014 §3 NETTED mode adds a seller-borne per-order fee (default ₹5 per seller Order) via a negative `Surcharge` on the split seller Order. ADR-018's sign-off pack covers delivery fees only — neither ADR decides who bears gateway + transfer fees for the per-order marketplace fee.

A ₹5 per-order fee does **not** cover a ₹23.60 gateway fee on a ₹1,000 payment plus per-transfer fees. The platform absorbs the difference unless a different bearer is decided.

---

## Decision

### D1 — Gateway fee: platform bears it

The Razorpay gateway fee (charged on the full payment amount, before the split) is borne by the **platform**. It is not passed through to the seller or the buyer. This is consistent with ADR-002's zero-commission promise to sellers and ADR-013 §2's description of the platform account as a pass-through for settlement (fees are a platform cost of operating the gateway, not a seller charge).

### D2 — Transfer fee: platform bears it

The Razorpay linked-account transfer fee (0.25% + GST per transfer) is borne by the **platform**. It is debited from the platform account balance along with the gateway fee. It is **not** deducted from the seller's transfer amount or invoiced to the seller.

### D3 — Per-order marketplace fee is separate

The seller-borne per-order marketplace fee (ADR-014 §3, default ₹5 per seller Order) is a distinct charge, netted via a negative `Surcharge` on the split seller Order in NETTED mode. It does **not** offset or cover the gateway fee or transfer fee. The platform bears both gateway and transfer fees in addition to any seller-borne fee revenue.

### D4 — Fee-bearer decision is a Finance/Legal precondition for NETTED mode

NETTED mode (ADR-014 §3) goes live only after Finance/Legal approve who bears gateway + transfer fees. Until then, the per-order fee runs in SHADOW mode (ledger entry only, no deduction).

---

## Alternatives considered

| Alternative | Disposition | Reason |
|---|---|---|
| Seller bears gateway + transfer fees | Rejected | Would contradict ADR-002's zero-commission promise; requires invoicing sellers for gateway costs; a ₹5 fee cannot cover ₹23.60+ gateway fee anyway. |
| Buyer bears gateway + transfer fees | Rejected | Would add a buyer-facing line, contradicting ADR-002 and ADR-014 principle 3 ("buyers are not charged"). |
| Platform absorbs all fees | Accepted | Consistent with pass-through model; platform cost of operating Razorpay Route; reviewed by Finance/Legal before NETTED mode. |

---

## Consequences

- The platform's Razorpay account must maintain sufficient balance to cover gateway fees + transfer fees per payout cycle (Razorpay only transfers if balance covers fees).
- The per-order marketplace fee revenue (₹5 default, NETTED mode) is incremental to the platform and does not cover gateway/transfer costs.
- ADR-014 NETTED mode requires Finance/Legal sign-off on this fee-bearer model before going live.
- Razorpay negotiated rates may differ from the published example rates; this decision should be re-reviewed when actual pricing is confirmed.

---

## Validation / open gates

| Gate | Owner | Blocks |
|---|---|---|
| Finance/Legal confirm platform bearing gateway + transfer fees | Finance / Legal | NETTED mode go-live |
| Confirm actual Razorpay negotiated rates (gateway %, transfer %) | Finance | Fee model accuracy |
| Verify platform balance covers fees before each transfer cycle | Engineering | Refund/reversal logic |
| Document refund reversal: refund paid out of primary account, matching linked-account reversal required | Engineering | Refunds per seller Order (ADR-013 §8) |

---

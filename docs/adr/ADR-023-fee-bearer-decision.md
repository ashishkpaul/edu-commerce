# ADR-023 — Gateway and Transfer Fee-Bearer Decision

**Status:** Proposed (needs Finance/Legal sign-off; see D4)  
**Date:** 11 December 2026 · **Revised:** 12 December 2026  
**Owners:** Finance / Legal / Product / Engineering  
**Releases:** 1.0 (gateway and transfer fees apply from the first marketplace payment); 1.1+ (per-order fee modes)  
**Related:** [ADR-002](ADR-002-free-marketplace.md), [ADR-013](ADR-013-storefront-deployment-and-channel-resolution.md), [ADR-014](ADR-014-portal-revenue-services.md), [ADR-018 sign-off pack](../governance/ADR-018-SIGNOFF-PACK.md), [RAZORPAY-ROUTE-SPIKE](../implementation/RAZORPAY-ROUTE-SPIKE.md)

---

## Context

Razorpay Route charges the account that collects the payment (the platform) in two places. Source: Razorpay's published Route fee example, <https://razorpay.com/docs/payments/route/transfer-fees-example.md>, and Route pricing, <https://razorpay.com/docs/payments/route/pricing.md>.

1. **Gateway fee**, on capture, on the **full** payment amount, before any split. Example: ₹1,000 at 2% + 18% GST = **₹23.60**.
2. **Transfer fee**, **0.25% + GST** of each linked-account transfer. Example: ₹900 → **₹2.66**.

Both are debited from the **platform account balance**, on top of the transfer. The seller receives the full transfer amount. A transfer only happens if the platform balance covers the fees.

ADR-002 describes the platform account as a pass-through for seller settlement; that is true for the *principal*, not for these fees. ADR-014's per-order fee (default ₹5, `SHADOW` then `NETTED`) is a separate seller-borne charge. ADR-018's sign-off pack covers delivery fees only. No ADR has decided who bears the gateway and transfer fees.

On a seller's own storefront the seller's own Razorpay account pays its own gateway fee. On marketplace checkout the platform does. Sellers therefore get fee-free sales on the marketplace; that asymmetry is part of this decision.

### Size of the exposure (at Razorpay's published example rates)

Gateway 2% + GST = 2.36% of the payment; transfer 0.25% + GST = 0.295% of what is transferred; together **about 2.65% of marketplace GMV**.

| Order | Gateway | Transfer | Total fees | ₹5 per-order fee | Net platform cost |
|---|---|---|---|---|---|
| ₹300 | ₹7.08 | ₹0.89 | ₹7.97 | ₹5.00 | ₹2.97 |
| ₹1,000 | ₹23.60 | ₹2.95 | ₹26.55 | ₹5.00 | ₹21.55 |
| ₹5,000 | ₹118.00 | ₹14.75 | ₹132.75 | ₹5.00 | ₹127.75 |

Negotiated rates may differ, and whether GST on the fees can be claimed as input credit is a Finance question. The per-order fee does not close this gap at any realistic order size, and it is not intended to.

## Decision

### D1 — Gateway fee: the platform bears it (pilot)

The gateway fee is borne by the platform and is not passed to the seller or the buyer. It is accepted **for the pilot**, within the cap in D5.

### D2 — Transfer fee: the platform bears it (pilot)

The 0.25% + GST transfer fee is borne by the platform, debited from the platform balance, not deducted from the seller's transfer, within the cap in D5.

### D3 — The per-order marketplace fee is separate

The per-order fee (ADR-014 §3) does not offset or cover D1 and D2. It stays a distinct, seller-borne charge.

### D4 — Finance/Legal precondition

Finance/Legal confirm D1 to D3 before NETTED mode, and confirm GST treatment of the fees, before the first real marketplace payment. Until then the per-order fee runs in `SHADOW` mode.

### D5 — Cap and review trigger

- The platform tracks marketplace gateway and transfer fees in the ledger from the first payment.
- Finance sets a monthly cap (absolute or percent of GMV). Reaching it, or a date set at pilot start, triggers a review of this ADR.
- The platform Razorpay balance is monitored; low balance alerts before transfers start failing.

## Alternatives considered

| Alternative | Disposition | Reason |
|---|---|---|
| Platform bears all gateway and transfer fees (pilot, capped) | **Proposed** | Matches the "free marketplace" promise at launch; cost is bounded and visible. |
| Platform bears fees indefinitely, no cap | Rejected | About 2.65% of GMV with no revenue to match; unbounded as GMV grows. |
| Pass payment-processing cost to the seller at cost, netted from the transfer | Open for Legal | Razorpay supports deducting fees before transfers (<https://razorpay.com/docs/partners/technology-partners/control-of-funds/process-fees.md>). It is cost recovery, not commission, but ADR-002 promises sellers a free marketplace; Legal decides whether this fits. Needs a superseding amendment to ADR-002. |
| Buyer pays a payment-processing line | Rejected | Contradicts ADR-014 §0 principle 3 ("Sellers are charged, buyers are not"). |

## Consequences

- The platform Razorpay balance must cover fees as well as float; it needs funding and monitoring (D5).
- Marketplace checkout has a real variable cost per order from day one of 1.0.
- If actual negotiated rates differ materially from the table above, this ADR is re-reviewed.

## Validation / open gates

| Gate | Owner | Blocks |
|---|---|---|
| Finance/Legal confirm D1 to D4, including GST on fees | Finance / Legal | First marketplace payment; NETTED mode |
| Actual negotiated gateway and transfer rates | Finance | Fee model accuracy |
| Monthly cap and review date (D5) | Finance | Pilot start |
| Spike measures actual debits and the balance-too-low behaviour (RAZORPAY-ROUTE-SPIKE Task 4) | Engineering | Fee-model confirmation |
| Document refund and reversal fee behaviour: refund is paid from the primary account, matching linked-account reversal required (<https://razorpay.com/docs/route/dashboard/>); whether fees are returned on refund | Engineering / Finance | Refunds per seller Order (ADR-013 §8) |
---
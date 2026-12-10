# ADR-018 — Platform Delivery Fees and Rider/Partner Settlement

**Status:** Proposed (deferred: no implementation until Finance and Legal approve)  
**Date:** 10 December 2026  
**Owners:** Finance / Legal / Product / Operations  
**Releases:** Not scheduled; follows [ADR-017](ADR-017-automated-fulfilment-integration.md) provider lanes  
**Related:** [ADR-002](ADR-002-free-marketplace.md) (zero commission), [ADR-013](ADR-013-storefront-deployment-and-channel-resolution.md) §8 (seller payment step), [ADR-014](ADR-014-portal-revenue-services.md) §3 (fee netting), [ADR-016](ADR-016-delivery-promise.md) (zones), [ADR-017](ADR-017-automated-fulfilment-integration.md)

---

## Context

ADR-017 gives Saa9vi the technical rails for platform-dispatched delivery (local riders through the driver service, courier APIs, hyperlocal partners). It says nothing about money, on purpose. As soon as the **platform** supplies delivery, five money questions appear that sellers' self-delivery never raised:

1. Who owns the delivery fee the buyer pays?
2. How is the seller's payout kept free of that fee?
3. What does the platform pay riders and partners, and how?
4. What tax and labour obligations does supplying delivery create?
5. How does this sit with ADR-002's zero commission?

This ADR frames those questions, records what is known, and sets the principles any design must meet. It decides **no implementation**.

### What is known

| Finding | Source | Status |
|---|---|---|
| Buyer-paid shipping is a `ShippingLine` on each split seller Order (ADR-011 §4, ADR-013); the seller payment is created for the seller Order's total | ADR-011, ADR-013, Vendure multivendor example | Design fact |
| A negative fixed `Surcharge` on a split seller Order is the Vendure-native way to keep an amount out of the seller's payment while the payment equals the Order total (ADR-014 §3 `NETTED`) | ADR-014, Vendure multivendor example and BuyLits | Reusable mechanism, **pending Finance/Legal approval** |
| The driver service computes earnings "assuming a base rate per delivery" and has no payout ledger or payout flow | `driver-micro-services` source | Not built |
| From **22 September 2025**, an e-commerce operator must pay GST at **18%** on local delivery services supplied through it by unregistered suppliers; local delivery services are excluded from the goods-transport-agency category | [EY tax alert, Sept 2025](https://www.ey.com/en_in/technical/alerts-hub/2025/09/cbic-issues-notifications-giving-effect-to-the-recommendations-made) (short summary; scope, conditions and registration rules not confirmed) | Applicability to Saa9vi **unconfirmed** |
| The Code on Social Security, 2020 makes aggregators contribute **1–2% of annual turnover to a social security fund, capped at 5% of payments to gig and platform workers**; workers register on e-Shram | [PIB backgrounder](https://pib.gov.in/PressReleasePage.aspx?PRID=2200767) | Commencement date, applicability to Saa9vi and rules **unconfirmed** |

---

## Principles

1. **Delivery is an optional service, priced separately.** A fee for an optional service, disclosed to the buyer as its own line, is not a percentage commission on the seller's goods (ADR-002). A seller can always self-deliver (ADR-016).
2. **The seller's merchandise payout is never reduced by a percentage, and never by a delivery fee the platform keeps unless that is the agreed, disclosed mechanism.** ADR-017's draft claim that "seller payouts are untouched by shipping fees" is only true if the design says so explicitly; it is not automatic.
3. **Price known at checkout.** The delivery fee is quoted by a `ShippingCalculator` from a zone-based rate card (ADR-016 zones), so no coordinates or live routing are needed to show a price. No surge or distance pricing in v1.
4. **One system of record per money flow.** The buyer-side fee and its tax belong in Saa9vi. Rider and partner payables belong in the delivery system or finance tooling, not in Vendure.
5. **Append-only ledgers, idempotent entries, accrual on verified completion only** (evidence level `VERIFIED_HANDOVER`, or the partner's confirmed completion for a partner lane).
6. **No stored value without an explicit decision** (ADR-014 principle 5). A prepaid float held with a hyperlocal partner counts.

---

## Options to decide

### A. Who owns the delivery fee and how the seller payout excludes it

| Option | How | Notes |
|---|---|---|
| **A1. Net it with a negative `Surcharge` (recommended direction)** | The seller Order keeps the shipping line (for tax and invoice presentation); a negative fixed `Surcharge` for the platform delivery fee is added in `afterSellerOrdersCreated`, so the seller Order total, and therefore the seller payment, equals the goods only | Reuses the ADR-014 `NETTED` mechanism and its failure and retry gate (ADR-013 §8); one Finance/Legal approval covers both; Vendure-consistent because the payment equals the Order total |
| A2. Pay the seller less than the Order total | Seller transfer = Order total minus delivery fee | Rejected for now: Vendure treats the Order as unsettled when payments fall short of the total, and refunds become ambiguous |
| A3. A separate platform-owned Order for delivery | Second payment for the buyer | Rejected: breaks the single checkout and conflicts with ADR-013 §3 and §5 |

### B. Rate card

Zone-based fee (same pincode, district, state, other state, and local-hub zones), with weight slabs only if a courier needs them. Stored as platform settings and applied by a calculator. Values are blank until Finance sign-off, as with ADR-014 D9.

### C. Settlement of riders and partners

- **Local riders contracted by Saa9vi:** accrue a per-delivery amount on verified completion into an append-only ledger **in the delivery system**, settled on a periodic cycle (for example weekly). Rate card, incentives, deductions and payout rail are Finance and Operations decisions. A Vendure-side `deliveryCost` snapshot per Fulfillment can exist for margin reporting only.
- **Partners and couriers:** settled through the commercial agreement (invoice and reconciliation, or a prepaid float). Reconcile partner invoices against provider-confirmed deliveries.
- Cancelled, failed and attributed-to-seller outcomes have defined payout rules (open gate).

### D. Refunds and failures

Buyer fee refund on cancellation before pickup, after pickup, on failed attempt and on return; rider payout on a failed attempt; who bears a provider failure (never the seller's reliability record, ADR-017 §6). All open.

---

## Tax and labour compliance (for Legal/Finance, nothing decided)

- **GST on delivery.** Establish whether the platform supplies the delivery service itself, or whether the service is supplied by riders or partners through the platform as an e-commerce operator, and who must register, pay and invoice. The September 2025 change above makes the operator liable for 18% on local delivery by unregistered suppliers; scope and conditions need professional confirmation. Also decide the invoice shown to the buyer and the seller of record for the delivery line.
- **Rider classification and obligations.** Employment versus platform-worker status, whether the Code on Social Security's aggregator contribution applies and from when, e-Shram registration, accident insurance, KYC, vehicle documents, tax deducted at source on payouts.
- **Partner contracts.** Liability for loss and damage, prohibited items, data protection, service levels.
- **Payments.** The rail for rider payouts and any prepaid partner float; gateway terms for holding or moving funds.

---

## Decision

None beyond the principles above. This ADR is a **placeholder for the decisions Finance and Legal must make**, so ADR-017 can ship its technical rails and the first paid lane cannot be switched on by accident. Until it is replaced by an accepted version:

- ADR-017 provider lanes run **free to the buyer and unpaid to riders in pilot only**, or not at all, as Operations decides.
- No delivery fee is added to any buyer order and no rider or partner payout is created by Saa9vi code.

---

## Consequences

- Platform delivery cannot launch commercially until this ADR is accepted.
- If A1 is chosen, ADR-014's netting approval and ADR-013 §8 seller-payment retry design become shared prerequisites.
- The delivery fee and its tax line affect invoicing (ADR-011 §6 gate).
- Rider and partner accounting live outside Vendure, so the delivery system or finance tooling needs reconciliation reporting back to Saa9vi.

---

## Open gates

| Gate | Owner |
|---|---|
| Fee ownership and netting mechanism (A1/A2/A3), seller payout wording | Finance / Legal |
| GST treatment, invoicing and seller-of-record for the delivery line; applicability of the September 2025 operator rule | Finance / Legal |
| Rider classification, aggregator contribution applicability and timing, insurance, KYC, tax deduction | Legal / Operations / Finance |
| Rate card, incentives, payout cycle and rail; ledger location and reconciliation | Finance / Operations / Engineering |
| Partner agreements and settlement mechanics; any prepaid float | Product / Operations / Finance |
| Fee refund and failed-attempt payout rules | Product / Finance |
| Whether pilot lanes run unpaid before this ADR is accepted | Operations / Finance |

# ADR-018 Sign-off Pack — Platform Delivery Fees and Rider Settlement

**For:** Finance and Legal  
**Date:** 10 December 2026  
**Source decision:** [ADR-018](../adr/ADR-018-platform-delivery-fees-and-settlement.md) section 1 (v1 operating profile)  
**Technical context:** [ADR-017](../adr/ADR-017-automated-fulfilment-integration.md) section 8

---

## What this is, and what it is not

Engineering has fixed every technical default for a first pilot of platform-dispatched local delivery (ADR-017 section 8). The pilot can run **without any of the money questions below**: the buyer pays nothing for delivery and Saa9vi creates no rider payable.

This pack covers only what must be approved **before a delivery fee is charged to buyers or riders are paid by the platform**. There are four questions. For each: a concrete proposal, what you need to confirm, and what engineering does with each answer. Nothing in the proposal has been checked by a tax or legal professional.

How to answer each question: **Approve**, **Approve with changes** (write the change) or **Reject** (we stay on the free pilot or on seller self-delivery).

---

## Question 1 — Fee ownership, netting, and the two invoices

**Proposal.**

- The buyer pays delivery only; there is no platform-funded or seller-funded free shipping in v1.
- On each split seller Order the shipping line stays (for tax and invoice presentation). A negative fixed `Surcharge` equal to the platform delivery fee is added, so the seller's Order total, and therefore the payment to the seller, equals the goods only. This is the same mechanism proposed for the per-order portal fee in ADR-014 and is the pattern used in Vendure's multi-vendor example, so one approval covers both.
- The buyer receives **two documents**: the seller's invoice for the goods, and a Saa9vi invoice for the delivery service, with GST at **18%** where the e-commerce operator rule applies.

**Please confirm.**

1. From 22 September 2025, an e-commerce operator pays GST at 18% on local delivery services supplied through it by unregistered suppliers ([EY alert, September 2025](https://www.ey.com/en_in/technical/alerts-hub/2025/09/cbic-issues-notifications-giving-effect-to-the-recommendations-made); we only read a short summary). Does this apply to Saa9vi's riders, and who is the supplier of the delivery service: Saa9vi itself, or the rider with Saa9vi as operator?
2. Is Saa9vi registered, and in which states, for the invoice it would issue?
3. Does a negative `Surcharge` on the seller Order create any invoicing or reporting problem for the seller (for example, the seller sees an Order total lower than goods plus shipping)?
4. Does collecting the delivery fee conflict with ADR-002's zero-commission promise to sellers? Our view: a separately disclosed fee for an optional service is not a commission on goods, but this is a legal reading.

**If approved:** engineering builds the netting in the same release as the ADR-014 fee netting and adds the delivery invoice. **If rejected:** the lane stays free to the buyer, or the fee moves to a different structure (ADR-018 options A2 or A3, both currently rejected on technical grounds).

---

## Question 2 — Rate card and rider payout

**Proposal.** Four zones that match the delivery promise zones (ADR-016), one flat fee per zone, no weight slabs, no distance or surge pricing in v1. Real courier platforms also price by zone (Shiprocket, for example, defines zones A to E from the relationship between pickup and delivery pin codes), so the structure is conventional.

| Zone | Meaning | Starting proposal (to be replaced) |
|---|---|---|
| `SAME_PINCODE` | Seller and buyer pin code identical | ₹30 |
| `SAME_DISTRICT` | Same district | ₹50 |
| `SAME_STATE` | Same state | ₹80 |
| `OTHER_STATE` | Different state | ₹120 |

> **These amounts are an unsourced illustration from the assessment that proposed this profile. They are not taken from any platform's published rates and were not costed.** Configuration stays blank until Finance enters real values. In v1 only the first two zones can be served by the local hub; the others apply when a courier lane exists.

Riders: pay accrues **per delivery that ends in `VERIFIED_HANDOVER`**, into an append-only ledger in the delivery system (not in Vendure), settled **weekly** by bank transfer or UPI, with tax deducted at source if it applies.

**Please decide.**

1. The fee for each zone, and whether GST is added on top or included.
2. The rider payment per delivery, and the rule for a **failed or returned trip**: the assessment pays only on verified handover, which means a rider who makes the trip but finds the buyer unreachable earns nothing. Is that acceptable, or is there a fixed allowance for failed trips?
3. Weekly cycle and payout rail (bank or UPI), who runs the payout, and reconciliation against provider-confirmed deliveries.
4. Whether TDS applies to rider payouts and at what treatment.

**If approved:** engineering fills the zone calculator, builds the ledger and weekly export in the delivery system, and a reconciliation report back to Saa9vi. **Not building yet:** incentives, surge, distance pricing, weight slabs.

---

## Question 3 — Rider onboarding and labour compliance

**Proposal.** Riders are engaged as independent contractors on a written agreement; each is registered on e-Shram; platform-provided accident cover; identity and vehicle KYC before first dispatch; tax handling per Question 2.

**Please confirm.**

1. Contractor versus employee classification for the pilot, and the agreement terms (including liability for lost or damaged goods and prohibited items).
2. The Code on Social Security, 2020 provides for an aggregator contribution of 1–2% of annual turnover, capped at 5% of payments to gig and platform workers ([PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2200767)). We could not confirm the commencement date, the rules, or whether Saa9vi is an "aggregator" under it. Does it apply, and from when?
3. Which KYC documents are mandatory, and how long they may be retained (rider KYC retention is separate from the 30-day buyer-data purge in ADR-017 section 8.2).
4. Whether Saa9vi may run the pilot (2 to 3 riders, free to buyers, possibly a written fixed stipend paid by Operations) before the above is final, and whether using **one local fleet partner under its own agreement** instead of individually contracted riders changes which obligations fall on Saa9vi.

**If approved:** the rider onboarding checklist becomes a gate in the delivery system (no dispatch to an un-onboarded rider). **If rejected:** the pilot runs only with a third-party partner under its own agreement, which needs a different provider (ADR-017 provider lanes).

---

## Question 4 — Refunds and failures after the parcel is picked up

**Proposal.** The goods refund follows ADR-011 §8; this table is about the **delivery fee** and the rider.

| Situation | Delivery fee to buyer | Rider | Seller reliability |
|---|---|---|---|
| Cancelled before pickup (dispatch queued or accepted) | Refunded in full (the netting `Surcharge` is reversed) | Nothing owed | No effect |
| No rider accepts within the window | Refunded in full if the order is cancelled; nothing charged if the seller self-delivers | Nothing owed | No effect |
| Buyer unreachable or refuses after the maximum attempts (2 in v1) | **Not refunded** | Per Question 2 | No effect |
| Provider fault (rider lost the parcel, damage in transit) | Refunded in full; goods handled as a claim | Per contract | Not counted (ADR-017 §6) |
| Seller fault (goods not ready or wrong at pickup) | Refunded in full | Per Question 2 | Counted as a seller event |
| Cancelled after pickup | Blocked on provider lanes; handled as a return | Per Question 2 | Depends on cause |

**Please confirm** the buyer-unreachable rule against consumer protection requirements (a fee kept after a failed delivery is the item most likely to need a legal view), and decide who bears the fee on a return caused by neither party.

**If approved:** the refund rules are coded as reason-coded outcomes on the Fulfillment. **If changed:** engineering follows the changed table; the structure supports each cell independently.

---

## What engineering will do with each answer

| Answer | Result |
|---|---|
| Q1 approved | Netting plus delivery invoice are scheduled with the ADR-014 fee work |
| Q2 approved | Rate card values entered; ledger and payout export built in the delivery system |
| Q3 approved | Rider onboarding gate added; paid pilot allowed |
| Q4 approved | Fee refund outcomes coded |
| Any rejected | The lane stays free to the buyer, or stays seller-delivered; nothing is built for that item |

Until all four are approved, ADR-018 keeps the lane free and Saa9vi creates no payable (ADR-018 section 2). Approvals are recorded in the [decision register](DECISION-REGISTER.md) as a new decision that accepts ADR-018.

---

## Sources

- [ADR-018](../adr/ADR-018-platform-delivery-fees-and-settlement.md), [ADR-017](../adr/ADR-017-automated-fulfilment-integration.md), [ADR-014](../adr/ADR-014-portal-revenue-services.md), [ADR-016](../adr/ADR-016-delivery-promise.md)
- [EY tax alert, September 2025](https://www.ey.com/en_in/technical/alerts-hub/2025/09/cbic-issues-notifications-giving-effect-to-the-recommendations-made) (short summary only)
- [PIB backgrounder on the Code on Social Security](https://pib.gov.in/PressReleasePage.aspx?PRID=2200767)
- [Shiprocket: shipping zones](https://support.shiprocket.in/support/solutions/articles/43000664184-explaining-shipping-zones-how-shipment-zones-affect-order-fulfillment-and-rates-) and [delivery attempts](https://support.shiprocket.in/support/solutions/articles/43000664215-how-many-attempts-will-be-made-by-the-courier-company-to-deliver-my-order-) (support pages; they show the zone structure and attempt limits, not prices)

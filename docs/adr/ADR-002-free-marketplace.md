# ADR-002 — Free Marketplace, Zero Commission, No Mandatory Subscription

**Status:** Accepted  
**Date:** 2 December 2026 (updated 4 December 2026)  
**Owners:** Product / Finance / Architecture  
**Releases:** 1.0–1.2

---

## Context

Mandatory recurring Channel fees would create a registration barrier for tutors, trainers, and small academies. Saa9vi intends to grow marketplace participation first and monetize optional infrastructure separately.

---

## Decision

1. Seller registration is free — **no payment is involved in onboarding** (see ADR-008 for the onboarding flow itself)
2. Marketplace listing and participation are free
3. Zero **percentage** commission on seller-to-buyer transactions. The only transaction-linked charge is the optional, flag-controlled fixed per-order marketplace fee billed to the seller, never the buyer (ADR-014 §3); it is off until Finance approves and never applies on a seller's own storefront
4. Prepaid payments settle to the seller's Razorpay merchant account with no platform commission: directly on a seller's own storefront, and in the marketplace cart through the Default Channel `PaymentMethod` with automatic split settlement to each seller's linked account (ADR-013 §2, DEC-005; Finance/Legal gate open)
5. Postpaid payments agreed/settled outside Saa9vi
6. One free room per seller account (45 min/day default, 1:1, recording disabled, created at provisioning; caps dashboard-configurable) is the free entry capability
7. Optional group-room capacity sold as prepaid, fixed-term, non-auto-renewing grants
8. No mandatory recurring Channel subscription or TenantSubscriptionPlugin. Optional paid services (BBB capacity, reach and ads, hosting plans, per-order fee) are governed by ADR-014 and are off by default
9. **Phone OTP verification is deferred** — phone is collected for contact only; email OTP is the sole onboarding verification gate in Release 1.0
10. **Onboarding auto-provisions** the seller after email verification; no manual review step; abuse is handled post-provision via admin suspend/delete (ADR-008)

---

## Alternatives considered

- **Fixed monthly seller fee:** rejected — barrier before seller has demand
- **Commission on sales:** rejected — violates zero-commission model
- **Attendee-hour billing from launch:** rejected — usage measured first
- **Auto-renew room subscriptions:** rejected — grants are explicit purchases
- **Manual review before activation:** rejected — friction; replaced by post-provision suspend/reject

---

## Consequences

- Release plans must not add mandatory Channel subscription
- Optional room grants need platform Order/payment path
- Infrastructure cost controls needed for free preview/1:1
- Admin dashboard must support seller suspend/delete as the abuse control (ADR-008)

---

## Open gates

- Room grant price, term, tax/SAC, refund policy
- Complimentary/promotional grant policy
- Phone OTP reintroduction (later release, optional)
- Optional portal service pricing, tax and enablement: see ADR-014 open gates

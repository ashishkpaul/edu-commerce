# Saa9vi Architecture Decision Records

---

## ADR index

| ADR | Title | Status | Releases |
|---|---|---|---|
| [ADR-001](ADR-001-seller-channel-tenancy.md) | Seller/Channel tenancy and plugin boundaries | Accepted | 1.0–1.2 |
| [ADR-002](ADR-002-free-marketplace.md) | Free marketplace, zero commission, no mandatory subscription | Accepted | 1.0–1.2 |
| [ADR-003](ADR-003-service-commerce.md) | Prepaid/postpaid service commerce | Accepted | 1.0+ |
| [ADR-004](ADR-004-buyer-engagement.md) | ServiceEnquiry, favorites, reviews (logged-in reviewers only, amended 11 Dec; favorites detail 14 Dec) | Accepted | 1.0–1.1 |
| [ADR-005](ADR-005-bbb-free-access.md) | Free room and usage accounting | Accepted | 1.0+ |
| [ADR-006](ADR-006-bbb-rooms-grants.md) | Rooms, grants, pools, recordings | Accepted | 1.1+ |
| [ADR-007](ADR-007-dashboard-operations.md) | Dashboard operations and PILOS reference | Accepted | 1.2 |
| [ADR-008](ADR-008-seller-onboarding-auto-provision.md) | Seller onboarding: verify-then-provision, email OTP, auto-provision | Accepted | 1.0+ |
| [ADR-009](ADR-009-seller-lifecycle-notifications.md) | Seller lifecycle notifications (post-auto-provision ops visibility) | Accepted | 1.0+ |
| [ADR-010](ADR-010-admin-social-login.md) | Admin social login for sellers (post-provision only) | Accepted | 1.0+ |
| [ADR-011](ADR-011-physical-goods.md) | Physical goods: prepaid shipped listings | Proposed | 1.1+ |
| [ADR-012](ADR-012-seller-category-taxonomy.md) | Seller category taxonomy: Collections and Facets assigned at provisioning | Proposed | 1.0–1.1 |
| [ADR-013](ADR-013-storefront-deployment-and-channel-resolution.md) | Storefront deployment model: marketplace Default Channel cart/checkout (`OrderSellerStrategy`), optional seller storefronts, host→Channel resolution | Accepted (direction; payment design open) | 1.0 |
| [ADR-014](ADR-014-portal-revenue-services.md) | Optional portal revenue services: BBB monthly, per-order seller fee, reach and ads, hosting plans | Accepted (direction) | 1.1+ |
| [ADR-015](ADR-015-seller-compliance-and-operational-standards.md) | Seller compliance and operational standards: tax profile, pin-code service areas, reliability metrics | Accepted (direction) | 1.1+ |
| [ADR-016](ADR-016-delivery-promise.md) | Delivery promise: estimated delivery date from pin-code zones | Accepted (direction) | 1.1+ |
| [ADR-017](ADR-017-automated-fulfilment-integration.md) | Automated fulfilment integration: provider handlers, inbound status inbox, delivery evidence, production v1 operating profile | Accepted (direction) | 1.1+ |
| [ADR-018](ADR-018-platform-delivery-fees-and-settlement.md) | Platform delivery fees and rider/partner settlement (deferred; ready for sign-off, see [sign-off pack](../governance/ADR-018-SIGNOFF-PACK.md)) | Proposed | Not scheduled |
| [ADR-019](ADR-019-production-runtime-infrastructure.md) | Production runtime infrastructure: Redis (BullMQ) job queue, S3-compatible asset storage, scaling prerequisites | Accepted (direction) | Before first production launch |
| [ADR-020](ADR-020-fulfilment-dispatch-plugin.md) | Plugin ownership for automated fulfilment: a new `FulfilmentDispatchPlugin`, with a dependency-free `fulfilment-contracts` for shared events | Accepted (direction) | 1.1+ |
| [ADR-021](ADR-021-guest-checkout-policy.md) | Guest checkout policy: authenticated buyer required for marketplace checkout; guest enquiries remain available. Amendment 1 (login before checkout) accepted 28 Dec 2026 | Accepted | 1.0+ |
| [ADR-022](ADR-022-promotion-policy-across-split.md) | Promotion policy across the Order split: no marketplace promotions in 1.0, fail-closed settlement invariant | Accepted (direction) | 1.0+ |
| [ADR-023](ADR-023-fee-bearer-decision.md) | Gateway and transfer fee-bearer decision: platform bears both Razorpay fees during the pilot, capped (needs Finance/Legal) | Proposed | 1.0+ |
| [ADR-024](ADR-024-saa9vi-shipping-strategy.md) | Saa9vi Shipping strategy: local direct delivery, local fleet partners and national/international courier integrations | Accepted (strategy direction; implementation gated) | Phased |

## Cross-ADR amendments

Where one ADR changes or extends a section of another. Read the later ADR for the current rule.

| Later ADR | Changes | Earlier ADR section |
|---|---|---|
| ADR-014 | Zero percentage commission plus optional seller fees and services | ADR-002 decisions 3 and 8 |
| ADR-014 | Entitlements, reminders, portal admin | ADR-006, ADR-007 |
| ADR-014 §2a (DEC-088, accepted as direction, implementation gated) | Plan-defined `roomSlots`, bounded by the `maxBbbRoomsPerSeller` safety ceiling, replace ADR-006's fixed five-room ceiling; adds a shared Channel `seatPool` and `perMeetingSeats`; BBB owns its plan grant | ADR-006 (room grants, capacity, open gates) |
| ADR-015 | Reach by serviceable pin codes instead of a radius | ADR-014 §4 |
| ADR-015 | Seller tax profile as a listing-readiness requirement; service-area rows are not seller-editable | ADR-011 §6 and §9, ADR-012 |
| ADR-016 | Zone-based delivery promise replaces seller-level delivery and dispatch values | ADR-015 §3.2 and §4.1 |
| ADR-016 | Seller shipping method uses the delivery-estimate calculator | ADR-011 §4 |
| ADR-017 | Provider-dispatched fulfilment, `SellerPickupProfile`, derived `shipFromPostalCode`, delivery-evidence levels, v1 review-evidence minimum (closes the ADR-004 gate) | ADR-011 §4, §5, §7; ADR-013 §5; ADR-016 §8; ADR-004 gate |
| ADR-018 | Platform delivery fee and settlement (deferred) | ADR-013 §8, ADR-014 §3 |
| ADR-019 | Production job queue (BullMQ on Redis), object storage for assets, identifier-only job payloads; scale-out checklist | ARCHITECTURE §13; ADR-017 §8.2 (job payloads) |
| ADR-020 | Adds `FulfilmentDispatchPlugin` to the target layout; names the owner of ADR-017's entities and endpoint | ARCHITECTURE §4; ADR-017 §3, §7 |
| ADR-021 | Decides that marketplace payment requires an authenticated buyer; guest enquiries stay open | ADR-013 §5 (checkout), ADR-004 (guest enquiry claim) |
| ADR-022 | Promotion policy and settlement invariant across the Order split | ADR-013 §3 and §8; ADR-014 §3 (netting) |
| ADR-023 | Platform bears gateway and transfer fees (pilot, capped); per-order fee is separate | ADR-002 decision 4, ADR-013 §2, ADR-014 §3 |
| ADR-024 | Defines Saa9vi Shipping provider channels and separates provider serviceability from delivery estimates | ADR-016 §2, §8 and Consequences |

---

## ADR format

Each ADR contains:
- Status (`Proposed`, `Accepted`, `Superseded`, `Rejected`)
- Context and problem
- Decision
- Alternatives considered
- Consequences
- Validation/open gates

---

## Numbering

ADRs are numbered sequentially from 001. The temporary `ADR-DRAFT-*` set was retired on 2026-12-04 when this repository's numbering was finalized. Next available number: 025.

---

## See also

- [`governance/DECISION-REGISTER.md`](../governance/DECISION-REGISTER.md) — decision-to-ADR mapping and gates
- [`architecture/ARCHITECTURE.md`](../architecture/ARCHITECTURE.md) — canonical architecture

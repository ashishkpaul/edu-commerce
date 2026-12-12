# ADR-006 — BBB Persistent Rooms, Prepaid Grants, Server Pools, and Recordings

**Status:** Accepted  
**Date:** 2 December 2026  
**Owners:** Product / Architecture / Finance / Security / Legal / Operations  
**Releases:** 1.1+  
**Scheduling note (12 Dec 2026, DEC-064):** built after the 1.0 payments, reviews and free-room scope; nothing here changes

---

## Context

Sellers who need group teaching require reusable rooms and higher capacity. Saa9vi provides BBB infrastructure but doesn't charge commission or require recurring subscription.

---

## Decision

### Room grants

- `BbbRoomGrant`: prepaid, fixed-term, non-auto-renewing entitlement to one persistent room slot
- Assigned to one seller Channel; claimed by at most one persistent room
- Proposed 30-day term from payment settlement (pricing/tax pending approval); extension on repurchase, rate-card pricing and renewal reminders: ADR-014 §2
- Originates from: paid platform Order, portal complimentary, promotion, migration
- Grant issuance follows verified Saa9vi platform payment (never browser redirect alone)
- Uses Saa9vi's Razorpay merchant, not seller credentials
- No recurring auto-renewal or mandatory subscription
- Five active persistent rooms per Channel ceiling (technical cap, not lifetime purchase limit)

### Room/session/meeting

- `BbbRoom`: persistent reusable classroom
- `BbbScheduledSession`: planned occurrence
- `BbbMeeting`: one BBB execution
- No concurrent meetings in same room unless later ADR approves

### Capacity

- Proposed: ≤100 attendees + ≤5 moderators
- BBB `maxParticipants=105` as backstop
- Load testing required for production caps

### Server pools

- `BbbServerPool`, `BbbServer`, `BbbServerPoolMember` with health, capacity, drain states
- Health-aware placement
- Meeting affinity immutable (no live migration)
- On ambiguous create timeout: query original server before retry (never create duplicate)

### Recordings

- Opt-in, consent-gated, policy-controlled
- Minor/ineligible attendee → `record=false` for whole meeting
- Consent stored in Saa9vi before meeting creation
- JWT verified with server's shared secret; confirmed via `getRecordings`
- Protected playback mandatory; no public raw BBB URLs
- Proposed 30-day retention (pending approval)

---

## Alternatives considered

- **Mandatory monthly subscription:** rejected — violates free marketplace
- **Recurring room subscription:** rejected — grants are prepaid, non-auto-renewing
- **Seller merchant for room grants:** rejected — Saa9vi sells infrastructure
- **Active meeting migration:** rejected — meeting state not portable
- **Public recording URL:** rejected — no entitlement boundary

---

## Consequences

- Room creation tied to valid grant and Channel cap
- Platform checkout identity must be proven via Option B spike
- Server affinity and health are first-class operational requirements
- Recording creates legal, storage, access-control responsibilities

---

## Open gates

- Room grant term, INR price, GST/SAC, refund policy
- Five-room and 100+5 capacity via load tests
- Server placement policy, global concurrency, load balancer choice
- Consent UX, protected playback, retention, deletion approval

# ADR-006 — BBB Persistent Rooms, Prepaid Grants, Server Pools, and Recordings

**Status:** Accepted  
**Date:** 2 December 2026  
**Owners:** Product / Architecture / Finance / Security / Legal / Operations  
**Releases:** 1.1+  
**Proposed amendment (19 Dec 2026, DEC-088, not accepted):** the section "Proposed amendment: plan grants and shared seats" below. Nothing in it authorises code until it is accepted  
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

## Proposed amendment: plan grants and shared seats (19 Dec 2026, DEC-088, not accepted)

This is the BBB side of ADR-014 §2a. Read that section for what a plan is, how it is bought and what happens at the end of a term. The accepted text above stays in force until this is accepted.

- **One grant per plan purchase**, not per room. It holds a snapshot of `roomSlots`, `seatPool`, `perMeetingSeats`, `startsAt` and `endsAt`. Each persistent room claims one slot. Still prepaid, fixed-term and non-auto-renewing.
- **Room count:** a Channel may keep `min(roomSlots, maxBbbRoomsPerSeller)` rooms active. The quota stays the Super Admin ceiling (DEC-081); it must be at least the largest plan's slots, so the proposed five-room default ceiling has to be raised if a seven-room plan is sold. The free room never counts.
- **Seats are shared by all of a Channel's rooms.** When a paid meeting is created, under the Channel's lock, BBB `maxParticipants` is set to `min(perMeetingSeats, seats not set aside by the Channel's other open meetings)` plus the moderator allowance (ADR-006 already counts 100 attendees + 5 moderators = 105, because BBB counts every joiner). Those seats are held until the meeting completes, through the one completion function. BBB then enforces the limit itself and no live head-count is needed. The cost: seats do not move between meetings while they run. Dynamic rebalancing would need live join and leave tracking and is not proposed.
- **Platform admission:** before creating a paid meeting, check that the chosen server pool has headroom. If it does not, refuse with a clear message (fail closed). Channel limits alone do not protect a shared server.
- **Fair-use limits for paid meetings** (names to be checked against the installed BBB version when built): a maximum meeting length, expiry when nobody joins, expiry a few minutes after the last person leaves, and a webcam cap. Moderator "Lock viewers" settings are a convenience, not a limit, because a moderator can undo them.
- **Entitlement is checked when a meeting starts.** A running meeting is never cut off by expiry. A suspended seller (DEC-083) is still blocked first, whatever the grant says.
- **Scheduled sessions never start anything.** `BbbScheduledSession` records a planned time and sends reminders by email. The moderator still starts the meeting. There is no scheduled auto-start. A room may also carry an optional "usable from" and "usable until" window; that is a separate small feature.
- **Recording** stays off at launch for plans too; it remains the consent-gated option described above.

**New open gates:** the same seat and single-meeting load test as ADR-014 §2a; and where reminder email addresses come from. Attendees can be minors, so the answer needs Legal: the proposal is that the seller enters an address when creating an invite, it is used only for that reminder, and it is deleted after the session.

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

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

## Proposed amendment: plan grants and shared seats (19 Dec 2026, DEC-088, revised the same day after review; not accepted)

This is the BBB side of ADR-014 §2a, which defines the plan, the price source and the purchase. The accepted text above stays in force until this is accepted. Nothing here authorises implementation.

**Grant ownership.** `BigBlueButtonPlugin` owns its **plan grant** and the room claims on it. It creates the grant from the published plan event of ADR-014 §2a, idempotent on the Order line id, and never reads another plugin's entity. The grant is an immutable snapshot (`roomSlots`, `seatPool`, `perMeetingSeats`, `webcamCap`, `startsAt`, `endsAt`, price paid, tax details). Complimentary, promotional and migrated grants use the same record. Each persistent room claims one slot. There is one effective grant per Channel; overlapping purchases extend, replace or queue as ADR-014 §2a says, and capacities are never summed.

**Rooms.** A Channel keeps `roomSlots` rooms active. `maxBbbRoomsPerSeller` is the safety ceiling and gates the sale; it never trims a grant already bought (DEC-081: default 1, five is this ADR's 1.1 figure). The free room is separate and uses no slot and no seats.

**Seat reservation, in this order, in one short transaction** (committed before asynchronous BBB provisioning; the queued job carries identifiers only, ADR-019):

1. Lock the Channel's capacity row (`BbbChannelCapacity`, one row per Channel). Do not use the existing per-room lock; two rooms would take two locks and both read the same free seats.
2. Choose the server (B10 ranking), then lock that server's capacity row (`BbbServerCapacity`, one row per server; its seat capacity comes from load testing and is a setting). If candidates are tried in turn they are locked in ascending id order. The exact scheme is fixed in the task plan.
3. **Recheck both** inside the transaction: reserved seats = `min(perMeetingSeats, the Channel's free seats)`, and the server must have room for them plus moderators.
4. Save the reservation on the meeting (reserved seats and server), then commit.

The lock order is always Channel first, then server, so two Channels cannot overbook a server and two requests cannot deadlock. The one completion function (B4) releases both reservations, and so does a failed provisioning. If either check fails, refuse with a clear message (fail closed).

**BBB limit.** `maxParticipants` = reserved attendee seats + the number of moderators. At launch that is **one moderator per meeting**: only the seller owner gets a moderator join (no staff Role exists), and BBB has no parameter that caps moderators, so the rule is enforced by who we issue moderator joins to. The earlier "100 attendees + 5 moderators = 105" stays the largest tested ceiling for later multi-moderator work and is not offered to sellers. Whether BBB counts moderators in `maxParticipants` is unconfirmed (the API docs are silent), so until it is tested on our server assume it does. BBB then enforces the limit itself; seats do not move between meetings while they run, and live join and leave tracking is not proposed.

**Fair-use limits for paid meetings.** `duration`, `meetingExpireIfNoUserJoinedInMinutes`, `meetingExpireWhenLastUserLeftInMinutes`, `meetingCameraCap` and `userCameraCap` exist in the official BBB create API (checked 19 Dec 2026; confirm against the installed version when built). Moderator "Lock viewers" settings are a convenience, not a limit, because a moderator can undo them.

**Entitlement is checked when a meeting starts.** No paid meeting starts after `endsAt`; a running meeting is never cut off. A suspended seller (DEC-083) is blocked first, whatever the grant says. The retention window of ADR-014 §2a gives no meeting access.

**Scheduled sessions.** The accepted `BbbScheduledSession` decision above is unchanged, and nothing auto-starts: the moderator starts the meeting. It is independent of buying a plan and of renewal reminders. Reminders to participants would need attendee email addresses; attendees can be minors, so that stays a **separate, Legal-gated capability** (proposal for later: the seller enters an address when making an invite, it is used only for that reminder and deleted after the session). Plan renewal reminders go to the seller administrator's verified email.

**Recording** stays off for plans at launch; it remains the consent-gated option described above.

**New open gates:** the three load tests and the moderator-count check of ADR-014 §2a; the `PORTAL_SERVICE` payment route (owner approval); the exact lock scheme for trying several servers.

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

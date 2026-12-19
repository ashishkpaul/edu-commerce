# ADR-006 — BBB Persistent Rooms, Prepaid Grants, Server Pools, and Recordings

**Status:** Accepted  
**Date:** 2 December 2026  
**Owners:** Product / Architecture / Finance / Security / Legal / Operations  
**Releases:** 1.1+  
**Amended (19 Dec 2026, DEC-088, accepted as direction; implementation gated):** the section "Amendment: plan grants and shared seats" below. Accepting it does not authorise payment work, a production release or any capability whose gates are open  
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
- Persistent rooms per Channel: the number comes from the plan grant (`roomSlots`), bounded by the configurable safety ceiling `maxBbbRoomsPerSeller` (DEC-081: runtime default 1, range 1 to 50). *This replaces the earlier fixed ceiling of five rooms (DEC-088, accepted 19 Dec 2026).* A plan is sold only while the ceiling supports its `roomSlots`, and a later ceiling change never reduces a purchase already made

### Room/session/meeting

- `BbbRoom`: persistent reusable classroom
- `BbbScheduledSession`: planned occurrence
- `BbbMeeting`: one BBB execution
- No concurrent meetings in same room unless later ADR approves

### Capacity

- Proposed: ≤100 attendees + ≤5 moderators
- BBB `maxParticipants=105` as backstop
- Load testing required for production caps
- *Qualification (19 Dec 2026, DEC-088, accepted as direction):* the 100 + 5 figure is an untested technical ceiling for later multi-moderator work, **not** a launch plan entitlement. DEC-088 sets one moderator per meeting at launch and per-plan limits (`perMeetingSeats`, ADR-014 §2a). Whether BBB counts moderators in `maxParticipants` must be tested on the installed server before the mapping is final.
- *Ground truth from the BigBlueButton FAQ (read 19 Dec 2026):* the FAQ states no fixed per-meeting user or webcam cap and ties capacity to server hardware. Its rule of thumb is that a server meeting the minimum requirements supports about 200 simultaneous users **in total**; since BBB 2.5 it recommends against single sessions of around 200 users; and audio starts to degrade once CPU reaches 80%. Outgoing webcam bandwidth is proportional to `W × (U − 1)` (W webcams shared, U users), so with everyone on camera it grows roughly with the square of the users. It strongly recommends stress testing your own server and taking any stress-test figure with caution. *Our reading, not the FAQ's:* a 175-seat Channel could take most of one minimum-spec server's rule-of-thumb capacity, which is why the platform-wide admission check and the three load tests are gates. See [how many users](https://docs.bigbluebutton.org/support/faq/#how-many-simultaneous-users-can-bigbluebutton-support) and [bandwidth](https://docs.bigbluebutton.org/support/faq/#what-are-the-bandwidth-requirements-for-running-a-bigbluebutton-server)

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

## Amendment: plan grants and shared seats (19 Dec 2026, DEC-088, accepted as direction; implementation gated)

This is the BBB side of ADR-014 §2a, which defines the plan, the price source and the purchase. Where this section and the text above differ, this section governs (the fixed five-room ceiling is replaced). **Acceptance covers the direction below, not any capability whose gates are open.**

| Accepted architectural direction | Still gated, not authorised |
|---|---|
| Shared Channel seat pool and per-meeting limits | Actual safe seat limits (three load tests) |
| Channel capacity row, then server capacity row, rechecked, fixed lock order | The exact lock and candidate scheme when several servers are tried; paid server allocation and global admission control |
| BBB-owned operational grant, created from a published event | Verifying the event-bus crash assumption; building and testing the reconciliation |
| Seats released only once BBB is known to hold no live meeting | The recovery step for a FAILED paid meeting with unknown remote state |
| One effective plan per Channel | Launch approval |
| Immediate expiry and a retention-only window | Production readiness |
| One moderator per meeting at launch | Testing whether BBB counts moderators in `maxParticipants` |
| A platform-owned payment route, in principle | `PORTAL_SERVICE` implementation and the billing-Channel spike, each needing the owner's separate approval |
| Plan prices come from the `ProductVariant` only | Actual prices, GST and cost per seat-hour (Finance) |

Each implementation task names the gates it needs and closes them before coding that capability. Accepting this does not authorise a production release.

**Grant ownership.** The purchase, its payment and the `PortalEntitlement` are the **commercial record** and belong to `PortalServicesPlugin` (the authority for "was it paid and issued"). The **plan grant** is BBB's own **operational record** and the authority for room and seat enforcement. `BigBlueButtonPlugin` owns it and the room claims on it, creates it from the published plan event of ADR-014 §2a (stable ids, versioned payload), idempotent on the Order line id, and never reads another plugin's entity. A repeated event creates nothing new. A delayed or lost event is repaired by a **reconciliation**: BBB periodically asks a published contract port for settled plan purchases it has not recorded yet (the pattern of `SELLER_READINESS_PORT`) and creates the missing grants. Vendure's event bus is in-process, so the event alone is not relied on (to be re-verified when built). An event that cannot be consumed raises an alert; the seller's payment is never lost. The grant is an immutable snapshot (`roomSlots`, `seatPool`, `perMeetingSeats`, `webcamCap`, `startsAt`, `endsAt`, price paid, tax details). Complimentary, promotional and migrated grants use the same record. Each persistent room claims one slot. There is one effective grant per Channel; overlapping purchases extend, replace or queue as ADR-014 §2a says, and capacities are never summed.

**Rooms.** A Channel keeps `roomSlots` rooms active. `maxBbbRoomsPerSeller` is the safety ceiling and gates the sale; it never trims a grant already bought (DEC-081: runtime default 1; the former fixed five-room ceiling is replaced). The free room is separate and uses no slot and no seats.

**Seat reservation, in this order, in one short transaction** (committed before asynchronous BBB provisioning; the queued job carries identifiers only, ADR-019):

1. Lock the Channel's capacity row (`BbbChannelCapacity`, one row per Channel). Do not use the existing per-room lock; two rooms would take two locks and both read the same free seats.
2. Choose the server (B10 ranking), then lock that server's capacity row (`BbbServerCapacity`, one row per server). Its capacity is counted in **BBB participants, moderators included**, comes from load testing and is a setting. Paid-room placement is **future work** (release 1.0 has one server, DEC-077; pools are 1.1) and must be built and tested before any plan launches. If candidates are tried in turn they are locked in ascending id order. The exact scheme is fixed in the task plan.
3. **Recheck both** inside the transaction. The request names the **attendee seats wanted** (the start form pre-fills the plan's `perMeetingSeats`). It must be no more than `perMeetingSeats` and no more than the Channel's free seats, and the server must have room for it plus the moderator. If any check fails, **refuse with a clear capacity message; never start a smaller meeting silently.**
4. Save the reservation on the meeting (the requested seats and the server), then commit.

The lock order is always Channel first, then server, so two Channels cannot overbook a server and two requests cannot deadlock. If either check fails, refuse with a clear message (fail closed).

**Releasing seats.** The one completion function (B4) releases both reservations. A meeting that **failed to provision** releases them only once it is established that no live BBB meeting exists: BBB answered that the meeting is not found, or reconciliation confirmed the end. An ambiguous create timeout asks the original server before any retry (this ADR's server-pool rule), and a retryable job failure releases nothing. This differs from the free room: today `BbbMeetingProvisionerService` releases the free allowance when BBB is unreachable on the last attempt, which costs only free minutes. For paid seats that would let a Channel overbook while a meeting may exist remotely, and the current reconciliation looks only at ACTIVE meetings, so a FAILED meeting with unknown remote state needs a new recovery step.

**BBB limit.** `maxParticipants` = reserved attendee seats + the number of moderators. At launch that is **one moderator per meeting**: only the seller owner gets a moderator join (no staff Role exists), and BBB has no parameter that caps moderators, so the rule is enforced by who we issue moderator joins to. The earlier "100 attendees + 5 moderators = 105" is an untested ceiling for later multi-moderator work and is not offered to sellers. Whether BBB counts moderators in `maxParticipants` is unconfirmed (the API docs are silent), so until it is tested on our server assume it does. BBB then enforces the limit itself; seats do not move between meetings while they run, and live join and leave tracking is not proposed.

**Fair-use limits for paid meetings.** `duration`, `meetingExpireIfNoUserJoinedInMinutes`, `meetingExpireWhenLastUserLeftInMinutes`, `meetingCameraCap` and `userCameraCap` exist in the official BBB create API (checked 19 Dec 2026; confirm against the installed version when built). Moderator "Lock viewers" settings are a convenience, not a limit, because a moderator can undo them.

**Entitlement is checked when a meeting starts.** No paid meeting starts after `endsAt`; a running meeting is never cut off. A suspended seller (DEC-083) is blocked first, whatever the grant says. The retention window of ADR-014 §2a gives no meeting access.

**Scheduled sessions.** The accepted `BbbScheduledSession` decision above is unchanged, and nothing auto-starts: the moderator starts the meeting. It is independent of buying a plan and of renewal reminders. Reminders to participants would need attendee email addresses; attendees can be minors, so that stays a **separate, Legal-gated capability** (proposal for later: the seller enters an address when making an invite, it is used only for that reminder and deleted after the session). Plan renewal reminders go to the seller administrator's verified email.

**Recording** stays off for plans at launch; it remains the consent-gated option described above.

**New open gates:** the three load tests and the moderator-count check of ADR-014 §2a; the `PORTAL_SERVICE` payment route (owner approval); the exact lock scheme for trying several servers; the recovery step for a FAILED paid meeting whose remote state is unknown; the contract port and reconciliation for plan purchases whose event was lost.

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
- Capacity via the three load tests of the plan amendment (one meeting; one Channel's meetings together; several Channels at once). The 100 + 5 figure is a separate, untested future technical ceiling, not a launch entitlement
- Server placement policy, global concurrency, load balancer choice
- Consent UX, protected playback, retention, deletion approval

---

## References

- [BigBlueButton FAQ](https://docs.bigbluebutton.org/support/faq/), read 19 Dec 2026: the source for meetings existing only after the API `create` call (BBB is stateless about them, [scheduling](https://docs.bigbluebutton.org/support/faq/#where-do-i-schedule-a-meeting-in-bigbluebutton)), recording requested by the `record` flag at create ([record button](https://docs.bigbluebutton.org/support/faq/#where-is-the-record-button)), and the capacity guidance and stress-test advice above. The FAQ also says presenters have no recording button; that may predate current versions, so the moderator stop and start of PLUGIN-ROADMAP rule B11 is checked on our installed version before it is relied on.
- [BigBlueButton API reference](https://docs.bigbluebutton.org/development/api/), read 19 Dec 2026: the create parameters used in the plan amendment (`maxParticipants`, `duration`, the two meeting-expiry parameters, `meetingCameraCap`, `userCameraCap`). It does not say whether `maxParticipants` counts moderators.

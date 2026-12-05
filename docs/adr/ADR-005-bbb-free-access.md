# ADR-005 — BBB Trainer Preview, Free Trial Room, and Usage Accounting

**Status:** Accepted  
**Date:** 2 December 2026 (amended 5 December 2026: free 1:1 replaced by daily free trial room)  
**Owners:** Product / Engineering / Operations  
**Releases:** 1.0+

---

## Context

Saa9vi offers a free BBB experience to help trainers try before buying infrastructure. Moderator and attendee roles are different. Free usage must not become an unbounded cost exposure.

---

## Decision

### Trainer Preview

- Free, moderator-only, no attendees
- Proposed 30-minute wall-clock cap
- `record=false`
- Does not consume the free trial room allowance
- Daily/global starts capped via abuse/load-tested limits

### Free trial room (replaces the former 180-minute monthly free 1:1)

- **One free trial room per seller Channel per day**, 30-minute wall-clock cap
- `record=false` — recording is never available in a trial room
- One moderator + one attendee (the trial is a 1:1 session)
- The daily allowance resets at the `Asia/Kolkata` day boundary; timestamps stored UTC
- Unused time does not roll over within the day, and days do not accumulate
- A monthly trial budget (proposed default: 20 trial rooms / 600 minutes per Channel per calendar month) bounds total free usage; the exact figure is an open gate
- If the daily room or monthly budget is exhausted, deny a new trial (fail closed). Do not silently convert to paid.
- The trial room is a preview of the persistent-room experience; it does not allocate a persistent room

### Reservation and metering

- Short DB transaction for reservation; never hold a row lock for the room's duration
- Durable reservation with release/reconcile after end or failure
- Poll `getMeetingInfo` for attendee presence (snapshot, not event stream); document polling granularity and tolerance
- BBB `create.duration` must cover the 30-minute cap + join grace + poll interval + end buffer
- Confirm end via `getMeetingInfo`/`isMeetingRunning`
- Global caps from load/cost testing; fail closed when caps are reached or BBB is unhealthy

### Identity and accounting

- Explicit MODERATOR and ATTENDEE roles in all records
- Track meeting duration, moderator time, attendee time separately
- Usage facts append-only; corrections are separate `BbbUsageAdjustment` records

---

## Alternatives considered

- **180-minute monthly 1:1 allowance (original decision):** superseded — harder for a seller to reason about ("how many minutes do I have left?") than "one trial room per day"; the daily model also spreads infrastructure load and gives recurring free touchpoints
- **Unlimited free trial rooms:** rejected — abuse and infrastructure cost
- **Recording allowed in trial rooms:** rejected — trial rooms must minimize privacy/legal surface (minors, consent) and recording retention costs
- **Charge every attendee-minute:** rejected — usage recorded first
- **Long-lived DB row lock:** rejected — lock exhaustion
- **Assume polling is exact:** rejected — snapshots miss short joins

---

## Consequences

- The Channel receives one clearly-bounded, recording-free trial per day
- Quota reservation, duration safety, and end confirmation remain critical paths
- The monthly trial budget must be configured before public launch

---

## Open gates

- Monthly trial-room budget per Channel (proposed 20/month)
- Trial poll interval, join grace, end buffer, tolerated overrun
- Global daily/monthly trial caps
- Whether trial rooms allow a small group (2–3 attendees) instead of strict 1:1 — currently 1:1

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

- **One free trial room is created per seller Channel automatically upon successful account verification (provisioning)** — the seller starts with a usable room, not a blank slate
- **45 minutes per day**, wall-clock cap
- `record=false` — recording is never available in a trial room
- One moderator + one attendee (the trial is a 1:1 session)
- The daily allowance resets at the `Asia/Kolkata` day boundary; timestamps stored UTC
- Unused time does not roll over within the day, and days do not accumulate
- If the daily allowance is exhausted, deny a new trial-room meeting (fail closed). Do not silently convert to paid.
- **All numeric limits are superadmin-configurable via the admin dashboard, not hardcoded** (see below) — requirements may change over time
- The trial room is a preview of the persistent-room experience; it does not allocate a persistent room

### Admin-controlled caps (superadmin dashboard)

Because free-tier and room limits are expected to change as the marketplace grows, all quota numbers are **runtime settings managed from the superadmin dashboard**, persisted via the Vendure settings store, and enforced server-side:

| Setting | Default (initial) | Scope |
|---|---|---|
| Trial room daily duration | 45 minutes | per Channel |
| Monthly trial budget | configured at launch | per Channel (cap on trial meetings per calendar month) |
| Max BBB rooms per seller account | configured at launch | per Channel |
| Preview cap | 30 minutes | per Channel |

- Defaults are set at launch and **expected to be tuned from the dashboard without a code change**
- ADRs record only the *existence* and *semantics* of a cap, never its permanent numeric value; any default stated here is the initial launch value only
- Changing a cap is an audited admin action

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

- **180-minute monthly 1:1 allowance (original decision):** superseded — harder for a seller to reason about than "one trial room, 45 minutes a day"; the daily model also spreads infrastructure load and gives recurring free touchpoints
- **Fixed numeric limits in code/ADR (original approach):** superseded — cap requirements are expected to change; all limits are superadmin-configurable dashboard settings with audited changes, so an ADR records semantics, not permanent values
- **Unlimited free trial rooms:** rejected — abuse and infrastructure cost
- **Recording allowed in trial rooms:** rejected — trial rooms must minimize privacy/legal surface (minors, consent) and recording retention costs
- **Charge every attendee-minute:** rejected — usage recorded first
- **Long-lived DB row lock:** rejected — lock exhaustion
- **Assume polling is exact:** rejected — snapshots miss short joins

---

## Consequences

- The Channel starts with a ready-to-use, recording-free trial room at 45 minutes/day, capped by admin-configured budgets
- Quota reservation, duration safety, and end confirmation remain critical paths
- Cap values are launch-time defaults, tunable from the superadmin dashboard without code changes
- The trial room is created by the provisioning transaction (ADR-008 §5 gains a seventh step)

---

## Open gates

- Initial values for the monthly trial budget and max-rooms-per-account settings (set at launch, then dashboard-controlled)
- Trial poll interval, join grace, end buffer, tolerated overrun
- Global daily/monthly trial caps
- Whether trial rooms allow a small group (2–3 attendees) instead of strict 1:1 — currently 1:1

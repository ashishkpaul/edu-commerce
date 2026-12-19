# ADR-005 — BBB Free Room (45 min/day, 1:1) and Usage Accounting

**Status:** Accepted  
**Date:** 2 December 2026 (amended 5 December 2026: preview and 1:1 merged into one free room; caps moved to superadmin dashboard)  
**Owners:** Product / Engineering / Operations  
**Releases:** 1.0+

---

## Context

Saa9vi offers a free BBB experience to help trainers try before buying infrastructure. Moderator and attendee roles are different. Free usage must not become an unbounded cost exposure.

---

## Decision

### Free room (single mechanic — merges the former trainer preview and 1:1 trial)

- **One free room per seller Channel**, created automatically upon successful account verification (provisioning) — the seller starts with a usable room, not a blank slate
- **45 minutes per day**, wall-clock cap
- `record=false` — recording is never available in the free room
- **1:1 session: one moderator (the seller) + one attendee** — the seller can invite one person (e.g. a colleague or student) to test the full moderator/attendee experience
- The daily allowance resets at the `Asia/Kolkata` day boundary; timestamps stored UTC
- Unused time does not roll over within the day, and days do not accumulate
- If the daily allowance is exhausted, deny a new free-room meeting (fail closed). Do not silently convert to paid.
- The free room is a preview of the persistent-room experience; it does not allocate a persistent room
- The former separate trainer preview (30 min, moderator-only) and 1:1 trial are merged into this single room

### Admin-controlled caps (superadmin dashboard)

All quota numbers are **runtime settings managed from the superadmin dashboard**, persisted via the Vendure settings store (`settingsStoreFields`, with a scope function such as per-Channel and read/write permissions; seller Roles must not be able to write the cap fields), and enforced server-side. **Launch values are set by the superadmin in the dashboard UI at launch — not pre-decided in ADRs** (gate closed 2026-12-05):

| Setting | Initial UI default | Scope |
|---|---|---|
| Free room daily duration | 45 minutes | per Channel |
| Free room monthly budget | launch value via UI | per Channel |
| Max BBB rooms per seller account | launch value via UI | per Channel |

- Any default stated in this ADR is the initial UI default only
- Changing a cap is an audited admin action; no code change or redeploy

### Reservation and metering

- Short DB transaction for reservation; never hold a row lock for the room's duration
- Durable reservation with release/reconcile after end or failure
- Poll `getMeetingInfo` for room state (snapshot, not event stream); document polling granularity and tolerance
- BBB `create.duration` must cover the 45-minute cap + join grace + poll interval + end buffer
- Confirm end via `getMeetingInfo`/`isMeetingRunning`
- Global caps from load/cost testing; fail closed when caps are reached or BBB is unhealthy

### Identity and accounting

- Explicit MODERATOR and ATTENDEE roles in all records
- Track meeting duration, moderator time, attendee time separately
- Usage facts append-only; corrections are separate `BbbUsageAdjustment` records

---

## Alternatives considered

- **180-minute monthly 1:1 allowance (original decision):** superseded — harder for a seller to reason about than "one room, 45 minutes a day"; the daily model also spreads infrastructure load and gives recurring free touchpoints
- **Separate trainer preview + trial room (two free mechanics):** superseded 2026-12-05 — overlapping concepts; one free room (1:1) serves both purposes
- **Fixed numeric limits in code/ADR (original approach):** superseded — cap requirements are expected to change; all limits are superadmin-configurable dashboard settings with audited changes, so an ADR records semantics, not permanent values
- **Unlimited free rooms:** rejected — abuse and infrastructure cost
- **Recording allowed in the free room:** rejected — the free room must minimize privacy/legal surface (minors, consent) and recording retention costs
- **Charge every attendee-minute:** rejected — usage recorded first
- **Long-lived DB row lock:** rejected — lock exhaustion
- **Assume polling is exact:** rejected — snapshots miss short joins

---

## Consequences

- The Channel starts with a ready-to-use, recording-free free room (45 min/day default, 1:1), capped by admin-configured budgets
- Quota reservation, duration safety, and end confirmation remain critical paths
- Cap values are launch-time defaults, set and tuned from the superadmin dashboard without code changes
- The free room is created by the provisioning transaction (ADR-008 §5 step 7)

---

## Open gates

- Free room poll interval, join grace, end buffer, tolerated overrun
  - *Built 19 Dec 2026 (DEC-085): meetings are completed by BBB's end callback or by a one-minute reconciliation that acts only when BBB confirms the end; billed time is capped at the reservation, and a meeting BBB still reports as running 5 minutes after its scheduled end is asked to end. These numbers (90 s minimum age, 5 minutes, 50 meetings per run) are proposed values.*
- Global free-room caps
- One attendee admitted in the free room (1:1) — confirmed; no open gate
  - *Built 19 Dec 2026 (DEC-084): the seller creates one invite link per room (token shown once, only its hash stored); the invited person joins without an account; BBB's seat limit of 2 is the backstop.*

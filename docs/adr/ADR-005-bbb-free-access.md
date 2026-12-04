# ADR-005 — BBB Trainer Preview, Free 1:1, and Usage Accounting

**Status:** Accepted  
**Date:** 2 December 2026  
**Owners:** Product / Engineering / Operations  
**Releases:** 1.0+

---

## Context

Saa9vi offers free BBB experience to help trainers try before buying infrastructure. Moderator and attendee roles are different. Free allowance must not become unbounded cost exposure.

---

## Decision

### Trainer Preview

- Free, moderator-only, no attendees
- Proposed 30-minute wall-clock cap
- `record=false`
- Does not consume free 1:1 allowance
- Daily/global starts capped via abuse/load-tested limits

### Free 1:1

- 180 attendee-connected minutes/month/Channel
- Shared across all Channel moderators
- One moderator + one attendee max
- Consumption while attendee connected (polling-based)
- Unused minutes don't roll over
- Monthly boundary: Asia/Kolkata (timestamps UTC)

### Reservation and metering

- Short DB transaction for reservation; never hold row lock for meeting duration
- Durable `BbbAllowanceReservation` with release/reconcile after end
- Poll `getMeetingInfo` for attendee presence (snapshot, not event stream)
- Document polling granularity and tolerance
- BBB `create.duration` starts at creation; safety duration = remaining allowance + join grace + poll interval + end buffer
- Confirm end via `getMeetingInfo`/`isMeetingRunning`
- Global caps from load/cost testing; fail closed when caps reached or BBB unhealthy

### Identity and accounting

- Explicit MODERATOR and ATTENDEE roles in all records
- Track meeting duration, moderator time, attendee time separately
- Usage facts append-only; corrections are separate `BbbUsageAdjustment` records

---

## Alternatives considered

- **Trainer-only as sole free experience:** rejected — can't test moderator-attendee interaction
- **Unlimited free meetings:** rejected — abuse and cost
- **Charge every attendee-minute:** rejected — usage recorded first
- **Long-lived DB row lock:** rejected — lock exhaustion
- **Assume polling is exact:** rejected — snapshots miss short joins

---

## Consequences

- Simple, understandable free trial per Channel
- Quota reservation, polling, duration safety, end confirmation are critical paths
- System exposes measured precision/tolerance, not second-level promises
- Global free-tier caps required before public launch

---

## Open gates

- Preview daily start caps and maximum concurrency
- 1:1 poll interval, join grace, end buffer, tolerated overrun
- Global monthly minutes and concurrent meeting cap
- Actual `maxParticipants=2` behavior on deployed BBB version

# ADR-DRAFT-006 — BBB Trainer Preview, Free 1:1 and Usage Accounting

- **Status:** Accepted direction; timeouts, polling precision and global caps require test evidence.
- **Date:** 2 December 2026.
- **Decision owners:** Product / Engineering / Operations.
- **Affected releases:** 1.0 and later.

## Context

Saa9vi offers a free BBB experience to help trainers understand and try the service before buying optional infrastructure. Moderator and attendee roles are different. The free allowance must not become an unbounded infrastructure-cost exposure.

## Decision

### Trainer Preview

- Free and moderator-only.
- No attendee admission credential is issued.
- Proposed 30-minute wall-clock cap (`duration=1800` seconds), starting from meeting creation.
- Initially one running preview per seller Channel; daily/global starts are capped using abuse/load-tested limits.
- `record=false`.
- Preview does not consume free 1:1 allowance and does not allocate a persistent room.

### Free one-to-one

- 180 attendee-connected minutes per calendar month per seller Channel.
- Shared across all moderators in the Channel.
- One moderator and at most one attendee.
- Initially one running free 1:1 meeting per Channel.
- Consumption begins only while an attendee is connected; moderator-only waiting time is not consumed.
- Usage period boundary: `Asia/Kolkata`; all timestamps are persisted in UTC.
- Unused minutes do not roll over.
- If allowance is exhausted, end the meeting and deny a new free 1:1. Do not silently convert to paid.

### Reservation and metering

- Use a short database transaction to reserve the Channel allowance and active-meeting slot.
- Never hold a database row lock for the full meeting duration.
- Use a durable `BbbAllowanceReservation` and release/reconcile after meeting end or failure.
- Poll BBB `getMeetingInfo` for current attendee presence; it is a snapshot, not an event stream. Document polling granularity, conservative rounding and overrun tolerance.
- BBB `create.duration` starts at meeting creation, while allowance starts at attendee connection. The safety duration must include remaining allowance + finite join grace + poll interval + end-propagation buffer.
- After issuing BBB `end`, confirm state using `getMeetingInfo`/`isMeetingRunning` before releasing all active reservations.
- Use global monthly attendee-minute, daily start and concurrent meeting limits set from load/cost testing. Fail closed for new starts when caps are reached or BBB is unhealthy.

### Identity and accounting

Use explicit `MODERATOR` and `ATTENDEE` roles in API, records, logs and reports. Keep `BbbModeratorInterval` and `BbbAttendeeInterval` distinct. Track meeting duration, moderator time, attendee time, peak attendee count and total connected participant count separately.

Usage facts/observations are append-only. Corrections are additional `BbbUsageAdjustment` records with source, actor and reason. Usage is commercially neutral until a separate pricing ADR says otherwise.

## Alternatives considered

- **Trainer-only preview as the sole free experience:** rejected as insufficient to test real moderator-attendee interaction.
- **Unlimited free meetings:** rejected due to abuse and infrastructure cost.
- **Charge every attendee-minute immediately:** rejected; usage is recorded first, and the billing model is not decided.
- **Long-lived DB row lock:** rejected due to connection/lock exhaustion risk.
- **Assume polling gives exact attendance events:** rejected; snapshots can miss short joins/disconnects.

## Consequences

- The Channel receives a simple, understandable free trial.
- Quota reservation, polling, meeting duration safety and end confirmation are critical correctness paths.
- The system must expose measured precision/tolerance rather than promise second-level accounting.
- Global free-tier caps must be configured before public launch.

## Open gates

- Preview daily start caps and maximum preview concurrency.
- 1:1 poll interval, join grace, end buffer and tolerated quota overrun.
- Global monthly minutes and concurrent meeting cap.
- Actual `maxParticipants=2` role-count behavior on deployed BBB version.

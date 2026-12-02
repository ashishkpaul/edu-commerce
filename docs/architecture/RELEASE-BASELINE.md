# Saa9vi Release Baseline — 1.0, 1.1 and 1.2

**Status:** Planning baseline; actual implementation status must be updated from repository evidence.

## Release 1.0 — Marketplace MVP and Free 1:1

### In scope
- Free seller registration/provisioning and verification using native Vendure Seller, Channel, Role and Administrator.
- Marketplace service listings and discovery.
- Prepaid single-seller checkout through the seller's Razorpay account.
- Postpaid ServiceEnquiry; external settlement; no Order/Payment for enquiry.
- Private buyer favorites.
- Reviews for prepaid services after verified completion.
- Moderator-only trainer preview (proposed 30-minute wall-clock cap).
- 180 attendee-connected free 1:1 minutes per calendar month per seller Channel.
- Single BBB server; moderator/attendee intervals; usage ledger, callback inbox and reconciliation.

### Deferred
Persistent group rooms, room grants, room types, server pools, recordings, postpaid reviews, paid room products and recurring subscriptions.

### Exit gates
- Seller/Channel provisioning and status checks work; cross-Channel tests pass.
- Prepaid merchant resolution and webhook verification are correct; mixed-seller Orders cannot reach payment.
- Postpaid enquiries create no Order/Payment and notify the correct seller.
- Favorites remain private; review eligibility requires completed prepaid service.
- Preview and free 1:1 restrictions, allowance concurrency and meeting termination pass E2E tests.
- Queue, database, backup and encryption-key restore are production-ready.
- Child/guardian privacy and legal responsibilities receive counsel approval.

## Release 1.1 — Persistent Group Rooms and Infrastructure

### In scope
- Fixed-term, prepaid, non-auto-renewing room-slot grants (`BbbRoomGrant`).
- Persistent reusable rooms and room types.
- Scheduled sessions and group meetings.
- Proposed ceiling of five active persistent rooms per Channel.
- Proposed group capacity of 100 attendees plus five moderators; total BBB cap 105, subject to load tests and version-specific behavior.
- BBB server pools, health-aware placement, draining and immutable meeting/server affinity.
- Optional consent-controlled recording, protected playback, callback verification and proposed 30-day retention.
- Buyer-confirmed postpaid review eligibility, with explicit no-payment-verification wording.

### Conditional gate
Option B platform purchase identity must pass its technical spike before purchase UI is built. The spike must prove platform billing Customer mapping, platform Channel Order/PaymentMethod context, no seller Channel spoofing, privacy isolation and idempotent grant issuance.

### Deferred
Mandatory recurring Channel subscription, auto-renewal, attendee-hour billing, commission, active meeting migration, public recording URLs and LMS.

### Exit gates
- Payment settlement provisions exactly one grant; replay/refund/dispute behavior is auditable.
- Grant claim, room limits and expiry enforce atomically.
- Role-specific group capacities and BBB total participant cap pass load and admission tests.
- Server draining/placement/meeting affinity and ambiguous create recovery work.
- Recording consent, minor exclusion, protected playback, retention and deletion pass end-to-end tests.
- Postpaid buyer confirmation is single-use and never labelled verified payment.

## Release 1.2 — BBB Administration and Classroom Experience

### In scope
- Vendure React Dashboard portal operations, seller Channel administration and restricted trainer workspace.
- Server/pool health, maintenance/drain, running meeting monitoring and room-type policy administration.
- Seller room details, moderators/members, settings and grant visibility.
- Private room assets, malware scan, presentation selection and short-lived BBB fetch URLs.
- Meeting history, separate moderator/attendee attendance reports and CSV exports.
- Alerts, audit, support diagnostics, accessibility, performance and operational SLOs.

### Deferred
Live streaming/RTMP, native mobile apps, public room directory, calendar sync, LMS and a separate identity system.

### Exit gates
- Portal vs Channel vs trainer permission parity passes; direct API calls enforce authorization.
- Room assets are private, scanned and securely delivered to BBB.
- Room-type enforced settings cannot be bypassed.
- Meeting history and attendance reports expose moderator and attendee metrics separately.
- Operational dashboards show sample freshness, server/queue/callback/recording state and actionable alerts.
- Rollback, migration, backup and support runbooks are exercised.

## Proposed PR tracking IDs

The previous unified plan lists 12 PR work items for 1.0, 14 for 1.1 and 15 for 1.2. Those are planning identifiers, not evidence that PRs exist. Each work item should move through:

`Planned -> Implemented -> Tested -> Production`

A release is complete only when all mandatory exit gates pass.

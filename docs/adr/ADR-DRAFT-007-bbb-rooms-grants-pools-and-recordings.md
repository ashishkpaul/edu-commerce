# ADR-DRAFT-007 — BBB Persistent Rooms, Prepaid Grants, Server Pools and Recordings

- **Status:** Accepted architecture direction; pricing, capacity and recording policy gates remain open.
- **Date:** 2 December 2026.
- **Decision owners:** Product / Architecture / Finance / Security / Legal / Operations.
- **Affected releases:** 1.1 and later.
- **Supersession note:** The no-mandatory-subscription direction conflicts with the prior fixed monthly seller subscription recorded as ADR-058; repository process must explicitly supersede that historical decision.

## Context

Sellers who need group teaching require reusable rooms and higher participant capacity. Saa9vi provides BBB infrastructure but does not charge commission on the seller's customer transactions and does not require a recurring Channel subscription merely to join the marketplace.

## Decision

### Room grants and commercial treatment

- Use `BbbRoomGrant` as a prepaid, fixed-term, non-auto-renewing entitlement to one persistent room slot.
- A grant is assigned to exactly one seller Channel and can be claimed by at most one persistent room.
- Proposed term is 30 days, starting at successful payment settlement; price, tax/SAC, invoice, refund and chargeback policy require Finance/Legal/Product approval.
- A grant can originate from a paid platform Order, portal complimentary grant, promotion or controlled migration.
- Grant issuance follows verified Saa9vi platform payment, never browser redirect alone.
- Room grant purchase is Saa9vi-to-seller infrastructure commerce and uses Saa9vi's Razorpay merchant, separate from seller customer commerce.
- No recurring auto-renewal, mandatory Channel subscription or attendee-hour billing.
- Proposed five active persistent-room ceiling per Channel is a technical/product cap, not a lifetime limit on grants purchased.

### Room/session/meeting distinction

- `BbbRoom`: persistent reusable seller classroom.
- `BbbScheduledSession`: planned occurrence in that room.
- `BbbMeeting`: one actual BBB execution for a session.
- A room may host multiple meetings over time; do not create two concurrent meetings in the same room unless a later ADR approves it.
- Grant expiry blocks new meetings but does not silently delete room history or media. Define how a running meeting is treated at expiry.

### Capacity

- Proposed group maximum: 100 attendees and up to 5 moderators.
- Saa9vi maintains separate role-specific seat accounting; BBB `maxParticipants=105` is a total connection backstop.
- Capacity values are not production promises until the deployed BBB version and production-equivalent infrastructure pass load/role-count tests.
- Enforce seller Channel, room and server/pool limits atomically.

### Server pools

- Use `BbbServerPool`, `BbbServer` and `BbbServerPoolMember` with health, capacity, drain and maintenance states.
- Select an eligible server using measured health/capacity-aware policy.
- Persist server assignment before BBB create and keep meeting affinity immutable.
- On ambiguous create timeout, query the originally assigned server before retrying. Do not create duplicate meetings on another server.
- Active meetings are not migrated between BBB servers.
- Choose one routing authority. Do not layer an external load balancer and an application selector without defining routing/affinity/secret ownership.

### Recordings

- Recording is opt-in, consent-gated and platform-policy controlled.
- If any attendee is a minor or recording eligibility is unknown/ineligible, the whole meeting uses `record=false`; do not merely exclude that attendee from the recording.
- Consent evidence is stored in Saa9vi before meeting creation. BBB notification is supplementary and not the consent record.
- Recording-ready JWT is verified with HS256 using the shared secret for the server that created the meeting, then recording state is confirmed through `getRecordings`.
- BBB published recording URLs are not assumed private. Protected playback authorization is mandatory; no raw public BBB recording links.
- Proposed retention is 30 days, pending policy/legal approval. Unpublish, delete and verify; preserve minimal audit evidence.

## Alternatives considered

- **Mandatory monthly Channel subscription:** rejected; seller registration and marketplace participation must remain free.
- **Recurring room subscription:** rejected for initial grants; grant is fixed-term prepaid and non-auto-renewing.
- **Seller Razorpay account for Saa9vi infrastructure sale:** rejected; Saa9vi is merchant for its own infrastructure product.
- **Active meeting migration across servers:** rejected; BBB meeting state/media cannot be assumed portable.
- **Public raw recording URL:** rejected; no reliable entitlement/Channel access boundary.

## Consequences

- Room creation is tied to a valid grant and Channel cap.
- Platform checkout identity must be proven through the Option B spike.
- Server affinity and server health become first-class operational requirements.
- Recording creates legal, storage, access-control and deletion responsibilities.

## Open gates

- Room grant term, INR price, GST/SAC, invoice issuer, refund/chargeback policy.
- Five-room cap and group capacity confirmed by load tests.
- Server placement policy, global concurrency and external load balancer choice.
- Consent UX, protected playback, retention and deletion approved by Security/Legal.

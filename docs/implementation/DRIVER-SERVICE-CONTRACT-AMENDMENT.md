# Driver-service contract amendment — draft for review

**Status:** Draft, for the owner's review. Not accepted, not started.
**Date:** 25 December 2026
**Applies to:** the `ashishkpaul/driver-micro-services` repository (its own ADRs and code). Nothing here can be changed from this repository.
**Needed by:** [ADR-017](../adr/ADR-017-automated-fulfilment-integration.md) §8.3 and the local-hub lane of `FulfilmentDispatchPlugin` ([ADR-020](../adr/ADR-020-fulfilment-dispatch-plugin.md)).
**Checked against:** driver-service `main` at commit `7a368c5` (read only) and the installed Vendure 3.9.0 source.

This document collects what the driver service must change, what it does today, and the decisions the owner has to make before the change is written. It is a study and review aid; it authorises no code.

## 1. Conflict to resolve first: ADR-012 versus ADR-017

The driver repository's ADR-012 (*Fulfillment vs Delivery Boundary*, Accepted, 23 January 2026) says:

- "In **v1**, driver-originated events **MUST NOT** cause Fulfillment state transitions."
- Inbound delivery events (`DELIVERY_*_V1`) must not call `transitionFulfillmentToState`, modify `Fulfillment.state` or use `FulfillmentProcess`.
- Delivery completion must not trigger customer notifications, refunds or payment capture.
- "Vendure MUST remain **passive** with respect to delivery outcomes"; Vendure may only store delivery metadata (in `SellerOrder.customFields`) and show it read-only.

ADR-017 §4 requires the opposite on the Saa9vi side: a worker that consumes the driver service's signed events and performs `Pending → Shipped` and `Shipped → Delivered` through `transitionFulfillmentToState`, with notifications following from `FulfillmentStateTransitionEvent`. ADR-017 says both rules hold because the driver service itself only reports facts. That reads the ADR-012 prohibition as binding the driver service alone. ADR-012's wording ("Inbound delivery events MUST NOT call `transitionFulfillmentToState`") is about the Vendure side too, so the two cannot both be accepted as written.

**Options for the owner:**

| Option | What it means |
|---|---|
| A. Amend ADR-012 with a profile for Saa9vi-created deliveries | Keeps ADR-012's rules for any other consumer. For deliveries created by Saa9vi under ADR-017: the driver service still never calls Vendure state, credentials or Admin API; Saa9vi's own worker validates a verified event and performs the transition. Recommended, because it keeps one rule about who may touch Fulfillment state |
| B. Supersede ADR-012 with a new ADR in the driver repository | Same content as A, as a new decision. More paperwork, cleaner history |
| C. Change ADR-017 to match ADR-012 | Delivery facts are stored and shown, and a human or Super Admin performs every `Shipped` and `Delivered`. Removes the automation that ADR-017, ADR-004 review eligibility and the reliability metrics rely on |

Until one is accepted, no code that consumes delivery events may be written.

## 2. What the driver service does today, and what must change

| # | Today (verified in code) | Needed (ADR-017 §8.3) |
|---|---|---|
| 1 | `POST /deliveries` is behind a user login token (JWT) and a policy guard. The only shared-secret route is `POST /events/seller-order-ready`, which dispatches at once (creates the delivery, scores drivers, creates an offer) with a payload of ids and pickup and drop coordinates only | **Decide the service authentication model** (section 3), then extend the create payload with `dispatchRequestId` (`fulfillmentId:attempt`), contact name and phone for both ends, address lines, landmark, city, pincode, `coordSource`, `coordAccuracyM` |
| 2 | Signature headers on inbound `events/*` are checked only when `ENFORCE_WEBHOOK_SIGNATURE=true`; default is off | Signature and timestamp mandatory, no environment opt-out |
| 3 | Outbound webhooks carry `event`, `version: 1`, a body `timestamp`, a random `eventId` per emit and an `X-Webhook-Secret` header. No HMAC of the body, no timestamp header | `X-Signature` (HMAC-SHA256 over `timestamp + "." + raw body`) and `X-Timestamp`; keep the unique event id (the Saa9vi inbox key is `(provider, event id)`) |
| 4 | Handover code made with `Math.floor(100000 + Math.random() * 900000)`, stored in plaintext on the delivery, 3 wrong attempts | Saa9vi sends an HMAC (per-delivery salt and shared secret); the service stores and verifies only that, never generates or returns the code; 5 attempts |
| 5 | The drop-off check skips the geofence when the entered code equals the string `BYPASS_GEO` | Remove it; apply the `coordSource` and `coordAccuracyM` rule from ADR-017 §8 item 6 |
| 6 | On an invalid shared secret the service logs the received value | Never log a submitted secret |
| 7 | Event names in code (`DELIVERY_ASSIGNED`, `DELIVERY_PICKUP_CONFIRMED`, `DELIVERY_DROPOFF_CONFIRMED`, `DELIVERY_FAILED`, `DELIVERY_CANCELLED`) differ from ADR-009 (`DELIVERY_PICKED_UP_V1`, `DELIVERY_DELIVERED_V1`) and from ADR-017 §8.3 (`ACCEPTED`, `PICKED_UP`, `DELIVERY_ATTEMPT_FAILED`, `DELIVERED`, `RETURNED`) | One canonical set, versioned, used by all three documents and the Saa9vi contract (section 3) |
| 8 | Cancel is allowed only from `PENDING` and `ASSIGNED` (its transition table); after pickup the move is refused with a conflict error | A provider `cancelDispatch` the Saa9vi job can call and retry; a cancel arriving after pickup is refused with a clear result |
| 9 | README shows driver events moving the Vendure order to `Shipped` and `Delivered` | Corrected to the facts-only model chosen in section 1 |
| 10 | No purge of buyer coordinates, address or phone found in the code (only audit-log and event-archive clean-up exist) | 30-day purge and 15-minute rider-app masking (ADR-017 §8.2) |

## 3. Decisions for the owner

1. **ADR-012 option** (section 1).
2. **Service authentication for the create call.** (a) A scoped service credential accepted by `POST /deliveries`, with its own secret and signed requests, or (b) extend `events/seller-order-ready` (already shared-secret) and call it from the dispatch job. Either way no human JWT is used, the driver service holds no Vendure credentials, and the call is idempotent on `dispatchRequestId` and on the seller order id.
3. **Canonical event names.** Recommendation: take the names the code already emits, add the `_V1` suffix from its ADR-016, add `RETURNED` for the return path, and reconcile ADR-009 and ADR-017 §8.3 to the list.
4. **Handover code transport**: confirm HMAC with a per-delivery salt and one shared secret, rotated by the owner.

## 4. Vendure side: veto rules (for ADR-017 §4)

Verified on Vendure 3.9.0: the default Fulfillment process allows `Created → Pending`, `Pending → Shipped | Delivered | Cancelled`, `Shipped → Delivered | Cancelled`, `Delivered → Cancelled`. A handler's `onFulfillmentTransition` runs for Fulfillments created with that handler and vetoes by returning `false` or a string. The automatic `Created → Pending` runs in the seller's request. Proposed rules, to be proved on a scratch server before any code:

1. Always allow `Created → Pending`.
2. For a person (seller or administrator), veto every other transition on a provider-managed Fulfillment, except `Pending → Cancelled` while the dispatch is `QUEUED` or `ACCEPTED`.
3. Veto `Shipped → Cancelled` and `Delivered → Cancelled` for everyone except the system worker (Vendure allows both by default and creates stock movements for them).
4. Recognise the system worker by an explicit marker set by our own code on its request context, not by the absence of a user, which other internal code paths share.
5. The Super Admin override is an audited plugin mutation that runs the same worker path; it never bypasses the veto.

## 5. Order of work

1. Owner decides section 3.
2. Owner accepts the ADR-012 amendment or superseding ADR in the driver repository.
3. The amendment package is written and reviewed in that repository as one change.
4. Saa9vi side, in order: contracts folder, plugin skeleton and veto spike, then the dispatch job and inbound inbox (roadmap §3.6).

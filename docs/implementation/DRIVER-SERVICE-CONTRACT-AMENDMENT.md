# Driver-service contract amendment — approved Saa9vi direction, draft for the driver repository

**Status:** Saa9vi owner direction approved for this documentation update; driver-repository amendment remains unaccepted and implementation has not started.
**Naming note (1 Jan 2027):** this 25 December draft uses unsuffixed event names (`DELIVERY_ASSIGNED`, `DELIVERY_PICKUP_CONFIRMED` and so on). The current names are the `_V1` family in `saa9vi-driver-platform`'s `docs/api/CONTRACT-v1-CANDIDATE.md` (for example `DELIVERY_ASSIGNED_V1`), as used in [DISPATCH-DRIVER-CONTRACT-ALIGNMENT.md](DISPATCH-DRIVER-CONTRACT-ALIGNMENT.md). Read the names below as historical.
**Date:** 25 December 2026 (owner direction recorded 25 December 2026)
**Applies to:** historical reference `ashishkpaul/driver-micro-services` (read-only; the ADR-012 profile proposed in driver PR #1 was never accepted). Current integration target: `ashishkpaul/saa9vi-driver-platform` (see the update note below). Nothing here can be changed from this repository.
**Update 29 Dec 2026 (documentation correction; no new decision):** `ashishkpaul/driver-micro-services` was used as read-only reference and as the target of this proposed ADR-012 profile (driver PR #1, open, never accepted). The active driver-platform repository is `ashishkpaul/saa9vi-driver-platform`. Its ADR-001 (Proposed, awaiting that repository's owner) states the same facts-only boundary (the driver platform reports facts, never connects to Vendure and never transitions a Fulfillment) and calls `driver-micro-services` reference-only. Read "driver ADR-012" and "the driver repository" below as ADR-001 and `saa9vi-driver-platform`. The Option A direction is carried by ADR-001 decision item 3; whether acceptance of ADR-001 closes the Option A gate is for the owner to confirm. The findings of a read-only review of the active repository (commit `2624f96`) and the remaining contract gaps are in [the dispatch roadmap](FULFILMENT-DISPATCH-ROADMAP.md) section 4. The text below is unchanged and still describes the reference repository as it was on 25 Dec 2026.
**Scope:** This amendment is only for the `local-hub` integration: local rider and local fleet-partner dispatch/delivery operations. It does not make the driver service Saa9vi's national/inter-city or international courier integration layer. Those carriers are separate provider integrations orchestrated by Saa9vi Shipping.
**Needed by:** [ADR-017](../adr/ADR-017-automated-fulfilment-integration.md) §8.3 and the local-hub lane of `FulfilmentDispatchPlugin` ([ADR-020](../adr/ADR-020-fulfilment-dispatch-plugin.md)).
**Checked against:** historical reference review of `driver-micro-services` `main` at commit `7a368c5` (read only; not a review of the active repository, which was reviewed separately at commit `2624f96`, see the dispatch roadmap section 4) and the installed Vendure 3.9.0 source.

This document collects what the driver service must change, what it does today, and the decisions the owner has to make before the change is written. It is a study and review aid; it authorises no code.

## 1. Conflict to resolve first: ADR-012 versus ADR-017

The driver repository's ADR-012 (*Fulfillment vs Delivery Boundary*, Accepted, 23 January 2026) says:

- "In **v1**, driver-originated events **MUST NOT** cause Fulfillment state transitions."
- Inbound delivery events (`DELIVERY_*_V1`) must not call `transitionFulfillmentToState`, modify `Fulfillment.state` or use `FulfillmentProcess`.
- Delivery completion must not trigger customer notifications, refunds or payment capture.
- "Vendure MUST remain **passive** with respect to delivery outcomes"; Vendure may only store delivery metadata (in `SellerOrder.customFields`) and show it read-only.

ADR-017 §4 requires the opposite on the Saa9vi side: a worker that consumes the driver service's signed events and performs `Pending → Shipped` and `Shipped → Delivered` through `transitionFulfillmentToState`, with notifications following from `FulfillmentStateTransitionEvent`. ADR-017 says both rules hold because the driver service itself only reports facts. That reads the ADR-012 prohibition as binding the driver service alone. ADR-012's wording ("Inbound delivery events MUST NOT call `transitionFulfillmentToState`") is about the Vendure side too, so the two cannot both be accepted as written.

**Saa9vi owner decision (25 December 2026): Option A approved as the direction.** Amend ADR-012 with a profile limited to Saa9vi-created deliveries. The driver service remains facts-only and has no Vendure credentials, API access or Fulfillment authority. The amendment must still be accepted in the driver repository; this document cannot amend that repository by itself.

**Options considered:**

| Option | What it means |
|---|---|
| A. Amend ADR-012 with a profile for Saa9vi-created deliveries | Keeps ADR-012's rules for any other consumer. For deliveries created by Saa9vi under ADR-017: the driver service still never calls Vendure state, credentials or Admin API; Saa9vi's own worker validates a verified event and performs the transition. Approved (DEC-101), because it keeps one rule about who may touch Fulfillment state |
| B. Supersede ADR-012 with a new ADR in the driver repository | Same content as A, as a new decision. More paperwork, cleaner history |
| C. Change ADR-017 to match ADR-012 | Delivery facts are stored and shown, and a human or Super Admin performs every `Shipped` and `Delivered`. Removes the automation that ADR-017, ADR-004 review eligibility and the reliability metrics rely on |

Until the driver repository formally accepts the amendment, no code that consumes its delivery events may be written.

## 2. What the driver service does today, and what must change

| # | Today (verified in code) | Needed (ADR-017 §8.3) |
|---|---|---|
| 1 | `POST /deliveries` is behind a user login token (JWT) and a policy guard and, as read, only creates the delivery record (whether assignment follows was not confirmed). The only shared-secret route is `POST /events/seller-order-ready`, which creates and dispatches at once (scores drivers, creates an offer) with a payload of ids and pickup and drop coordinates only | **Dedicated service-to-service dispatch route, approved direction** (section 3.2), then extend the create payload with `dispatchRequestId` (`fulfillmentId:attempt`), contact name and phone for both ends, address lines, landmark, city, pincode, `coordSource`, `coordAccuracyM` |
| 2 | Signature headers on inbound `events/*` are checked only when `ENFORCE_WEBHOOK_SIGNATURE=true`; default is off | Signature and timestamp mandatory, no environment opt-out |
| 3 | Outbound webhooks carry `event`, `version: 1`, a body `timestamp`, a random `eventId` per emit and an `X-Webhook-Secret` header. No HMAC of the body, no timestamp header | `X-Signature` (HMAC-SHA256 over `timestamp + "." + raw body`) and `X-Timestamp`; keep the unique event id (the Saa9vi inbox key is `(provider, event id)`) |
| 4 | Handover code made with `Math.floor(100000 + Math.random() * 900000)`, stored in plaintext on the delivery, 3 wrong attempts | Saa9vi sends an HMAC (per-delivery salt and shared secret); the service stores and verifies only that, never generates or returns the code; 5 attempts |
| 5 | The drop-off check skips the geofence when the entered code equals the string `BYPASS_GEO` | Remove it; apply the `coordSource` and `coordAccuracyM` rule from ADR-017 §8 item 6 |
| 6 | On an invalid shared secret the service logs the received value | Never log a submitted secret |
| 7 | Event names in code (`DELIVERY_ASSIGNED`, `DELIVERY_PICKUP_CONFIRMED`, `DELIVERY_DROPOFF_CONFIRMED`, `DELIVERY_FAILED`, `DELIVERY_CANCELLED`) differ from ADR-009 (`DELIVERY_PICKED_UP_V1`, `DELIVERY_DELIVERED_V1`) and from ADR-017 §8.3 (`ACCEPTED`, `PICKED_UP`, `DELIVERY_ATTEMPT_FAILED`, `DELIVERED`, `RETURNED`) | One canonical set, versioned, used by all three documents and the Saa9vi contract (section 3.4) |
| 8 | Cancel is allowed only from `PENDING` and `ASSIGNED` (its transition table); after pickup the move is refused with a conflict error | A provider `cancelDispatch` the Saa9vi job can call and retry; a cancel arriving after pickup is refused with a clear result |
| 9 | README shows driver events moving the Vendure order to `Shipped` and `Delivered` | Corrected to the facts-only model chosen in section 1 |
| 10 | No purge of buyer coordinates, address or phone found in the code (only audit-log and event-archive clean-up exist) | 30-day purge and 15-minute rider-app masking (ADR-017 §8.2) |

## 3. Decisions for the owner

The Saa9vi owner approved the directions below on 25 December 2026. This records Saa9vi's intended integration contract; it does not constitute acceptance by the driver repository or authorise implementation before the gates in section 5 close.

### 3.1 ADR-012 option

**Approved: Option A.** The profile text must also contain the delivery handover workflow in section 3.7. Amend driver ADR-012 with a Saa9vi integration profile. The driver service reports delivery facts only and never accesses Vendure credentials, APIs or Fulfillment state. Saa9vi independently verifies signed events and controls its own Fulfillment transitions. This profile applies only to Saa9vi-created deliveries; other consumers retain the existing ADR-012 contract. Driver-repository acceptance remains an external gate.

### 3.2 Service authentication for the create call

| Option | Notes |
|---|---|
| (a) Scoped service credential on `POST /deliveries` | Reuses the existing create service and its idempotency interceptor. Needs a non-human credential type, a scope that allows only create and cancel, and signed requests |
| (b) Extend `events/seller-order-ready` | Already shared-secret, but it is a create-**and-dispatch** event shaped for the older seller flow, and dispatch timing would no longer be under the Saa9vi job's control |
| (c) **Approved: dedicated service-to-service route (create and cancel)** | Scoped service credentials, signed requests with timestamps, stable idempotency key (`dispatchRequestId`) and durable dispatch reference. No human JWT and no Vendure credentials held by the driver service. The route calls the same internal delivery-creation service as other entry points; it does not duplicate dispatch logic |

This approved direction amends ADR-017 §8.3 item 1: use a dedicated service-to-service dispatch route rather than reusing the human-authenticated `POST /deliveries` or the immediate-dispatch `events/seller-order-ready` route. Engineering must finalize the route path, schemas, scopes, credential lifecycle, timestamp window and replay protection. The operation is idempotent on `dispatchRequestId`; retries return the same durable dispatch reference.

### 3.3 Cancellation semantics

Four different things can look like "cancelled". They must not be mixed, because only some may change a Vendure Fulfillment.

| Case | Who or what | Dispatch status | Fulfillment effect |
|---|---|---|---|
| Seller cancels, dispatch `QUEUED` (not yet sent) | Seller | `CANCELLED` | `Pending → Cancelled` by the seller's request; the queued job is dropped or its `cancelDispatch` is a no-op |
| Seller cancels, dispatch `ACCEPTED` | Seller | `CANCEL_REQUESTED` until provider response | No immediate Fulfillment transition; worker cancels only after provider acknowledgement |
| Provider cancels the delivery (no rider found, provider decision) | Driver service event | `FAILED` (dispatch failed) | **None.** The Fulfillment stays `Pending`; operations and the seller are alerted and the seller may deliver themselves (ADR-017 §6) or retry. Not a Fulfillment cancel |
| A delivery attempt fails (buyer absent) | Driver service event | `ATTEMPT_FAILED`, not terminal until the final-attempt flag | None until the return completes |
| Return to seller confirmed (`RETURNED`) | Driver service event | `RETURNED` | Record return evidence and alert Operations/seller. **No Fulfillment transition** until ADR-011 defines return, stock restoration and refund handling |
| `Delivered → Cancelled` | Nobody on the provider lane | n/a | Only the audited Super Admin override, running the worker path (section 4) |

**Approved: Option 2 — `CANCEL_REQUESTED`.**

For an `ACCEPTED` dispatch, the seller's request records `CANCEL_REQUESTED` and a job requests provider cancellation. The worker cancels the Vendure Fulfillment only after provider acknowledgement. If the provider refuses because pickup has started, the seller's cancellation is rejected and delivery continues. Cancellation and pickup events must be serialized through one idempotent state-processing path. A `QUEUED` dispatch (not yet sent) can be cancelled immediately by the seller.

The veto rule therefore allows a person to perform `Pending → Cancelled` only while the dispatch is `QUEUED`; an `ACCEPTED` cancellation is completed by the worker after acknowledgement.

### 3.4 Event contract

One canonical, versioned set, used by the driver ADR-009, ADR-016, ADR-017 §8.3 and the Saa9vi contract. Names below are **proposed**; the recommendation is to take the names the code already emits, add the `_V1` suffix and add the return events.

| Event (proposed) | Carries (besides the envelope) | Saa9vi action |
|---|---|---|
| `DELIVERY_ACCEPTED_V1` | rider display name and masked contact reference | `dispatchStatus = ACCEPTED`; no Fulfillment transition |
| `DELIVERY_PICKED_UP_V1` | pickup time, pickup proof reference | Worker: `Pending → Shipped`; then **Saa9vi** (never the driver service) generates the handover code at that moment (ADR-017 §8.1 item 1) |
| `DELIVERY_ATTEMPT_FAILED_V1` | attempt number, `final` flag, reason code | Record evidence; non-terminal unless `final`; no Fulfillment transition |
| `DELIVERY_DELIVERED_V1` | `handoverVerified` flag, proximity result, timestamps | Worker: `Shipped → Delivered` only if `handoverVerified` is true on the `local-hub` lane; otherwise quarantine and alert (section 3.7). The event never carries the code or verifier |
| `DELIVERY_RETURNED_V1` | return time, reason | Record return evidence and alert Operations/seller; **no Fulfillment transition** until ADR-011 defines the return workflow |
| `DELIVERY_CANCELLED_V1` | cancel source, time | Per the cases in section 3.3 |

**Envelope on every event:** event name, version, unique event id (the Saa9vi inbox key is `(provider, event id)`), delivery id, `dispatchRequestId`, occurrence time, emit time. Signature headers: `X-Signature` (HMAC-SHA256 over `timestamp + "." + raw body`) and `X-Timestamp`, mandatory.

**Handling (ADR-017 §4):** a duplicate event id is acknowledged and ignored; a late or out-of-order event that does not fit the dispatch status is quarantined and shown to operations, never applied; an unknown event name or version is quarantined; an event outside the five-minute clock skew is rejected. The driver service today treats `FAILED` as terminal with no outgoing transition, so `ATTEMPT_FAILED` (non-terminal) and `RETURNED` (terminal) need new states there.

### 3.5 Handover code contract (proposed, to confirm with the driver amendment)

| Item | Proposal |
|---|---|
| Who knows the code | The buyer (Order page and email, ADR-017 §8.1) and Saa9vi. The rider enters what the buyer tells them. The rider app and the driver service's rider API never receive the plaintext code or any reusable verification material |
| What Saa9vi sends the driver service | A verifier, not the code: `HMAC-SHA256(key, "v1" + "." + deliveryId + "." + dispatchRequestId + "." + salt + "." + code)`, hex encoded, with a per-delivery random salt, a version tag and a key id. The salt is sent with the verifier because the service must recompute it |
| Where the key lives | One shared secret per environment, identified by a key id so it can be rotated; held in server configuration only, never in a job payload or log. Rotation: the service accepts the previous key id for in-flight deliveries for a stated period |
| Honest limit | A 6-digit code is only 1,000,000 values. A party holding both the salt and the verifier can find the code offline in moments. The protection is that the rider app never holds them, plus the attempt limit and the lock. The service holds them, so the driver service database is inside the trust boundary |
| Validity | Created when the Fulfillment is `Shipped`; expiry stated per zone and measured from the latest generation; single use; a regenerated code (buyer resend or failed-attempt retry) gets a higher `verifierGeneration`, which replaces the verifier and invalidates the previous one (section 3.7) |
| Limits | 5 wrong entries, then a 15-minute lock visible to operations (ADR-017 §8.1 item 5) |
| Evidence returned on success | Verified flag, proximity result and its inputs, verification time, attempt count. Never the code or verifier |
| Driver service today | Generates its own code with `Math.random`, stores it in plaintext, 3 attempts; all three change for Saa9vi-created deliveries |

### 3.6 Retention scope (Legal confirms the period)

ADR-017 §8.2 decides a 30-day purge after a terminal status. "Purge" has to name every place the data lives.

| Place | Data | Treatment (proposed) |
|---|---|---|
| Driver service primary database | Coordinates, street address, buyer phone | Purged or anonymised 30 days after the terminal status |
| Driver service events, outbox and archive | Event payloads | Payloads carry ids only where possible; archived payloads follow the same 30 days; the archive clean-up exists but its retention was not checked here |
| Driver service logs and audit logs | Request and error logs | No buyer address or phone logged; audit logs keep ids and have their own 90-day clean-up today |
| Object storage | Proof photos (if any) | Same 30 days, or the Legal-set evidence period, whichever is stated |
| Backups | Everything above | Not edited; they expire on the backup schedule. A deletion promise for immutable backups would be false |
| Exports and reports | Ad hoc extracts | No buyer address or phone in standard exports; ad hoc extracts are covered by the Legal retention rule |
| Saa9vi database | `DeliveryDropPin`, inbox payloads, `DeliveryHandoverCode` | Pin purged on its own schedule (§8.4); inbox payloads limited to ids and evidence; handover code removed after use or expiry; order and invoice records keep their statutory period |
| Saa9vi job payloads | Dispatch jobs | Identifiers only (ADR-019) |

### 3.7 Delivery handover workflow (proposed detail inside the DEC-101 direction)

Two separate facts, two owners. The **Driver Platform** confirms the physical handover (the rider entered the buyer's code and it verified). **Saa9vi** confirms the commercial delivery by validating that signed fact and moving the Fulfillment to `Delivered`. The buyer is **not** asked to confirm again afterwards: giving the rider the code is the confirmation.

**Sequence**

| # | Step | Owner |
|---|---|---|
| 1 | Rider picks up; the driver service emits a signed `DELIVERY_PICKED_UP_V1` | Driver service |
| 2 | Inbox validates it; the worker moves `Pending → Shipped` | Saa9vi |
| 3 | Saa9vi generates the code, stores it encrypted, emails it to the buyer and shows it on the Order page | Saa9vi |
| 4 | A job sends the verifier (section 3.5) to the driver service for this delivery, idempotent on `dispatchRequestId` | Saa9vi |
| 5 | Rider arrives and asks the recipient for the code; the rider app never shows it | Rider, recipient |
| 6 | Rider enters it; the driver service checks it against the verifier, applies attempt limit, lock and the proximity rule | Driver service |
| 7 | On success it records the verification and emits a signed, unique `DELIVERY_DELIVERED_V1` with `handoverVerified = true` and no code | Driver service |
| 8 | Inbox validates signature, timestamp, event id, delivery reference and that the Fulfillment is `Shipped`; the worker moves `Shipped → Delivered` with `VERIFIED_HANDOVER` evidence | Saa9vi |
| 9 | `FulfillmentStateTransitionEvent` drives the notifications: the seller of **that** seller Order and the buyer. They are triggered by the successful Vendure transition, never directly by the incoming webhook, so a duplicate or retried event cannot notify twice | Saa9vi |

**What this adds to the contract.** Step 4 happens after pickup, because the code is generated at `Shipped` (ADR-017 §8.1 item 1), so the dispatch API has four operations: **create**, **cancel**, **`setHandoverVerifier`** and **read delivery status**. *Owner approved the last two as additions to DEC-101 on 25 Dec 2026.* The alternative of generating the code at dispatch creation contradicts "not earlier" in §8.1. Engineering finalises the schemas.

`setHandoverVerifier` accepts only a verifier (section 3.5), never a code, with a **`verifierGeneration`** number that Saa9vi increments on every issue and resend. The driver service stores a verifier only if its generation is **higher** than the stored one, atomically, and that replaces and invalidates the previous generation; a delayed retry of an older generation is refused and can never overwrite a newer one. The wrong-attempt counter and the lock belong to the delivery, not the generation, so a resend does not reset them (resend is rate limited, ADR-017 §8.1 item 2).

**Read delivery status** returns the delivery identity (`deliveryId`, `dispatchRequestId`), the status, and for a delivered delivery the verification evidence (`handoverVerified`, `verifiedAt`, `verifierGeneration`, proximity result). It is an authenticated request and response (same scoped service credential and signed request as the other operations, over TLS). It is not a delivery event: events stay independently signed with their own event id, and a status response is never applied directly but only through the inbox validation described below.

**How it works in practice**

| Situation | Handling (proposed) |
|---|---|
| Verifier not yet at the driver service when the rider enters a code | The service answers "verifier pending", which is **not** a wrong attempt and does not count toward the limit. The rider retries. The Saa9vi job retries step 4 and alerts operations if it is still missing after a set time |
| Buyer cannot give the code (lost email, no data) | The order page and the email both carry it; the buyer can request a rate-limited resend; a resend replaces the verifier and invalidates the previous code. Operations cannot read the code |
| Rider cannot complete the handover | The rider records a failed attempt with a reason (ADR-017 §8 item 7: at most 2 attempts). It is non-terminal and the Fulfillment stays `Shipped` |
| Code validity | A per-zone setting measured **from the latest generation** (a resend restarts the window), long enough to cover the delivery window plus one retry so that it does not expire between attempt 1 and attempt 2. Only the latest generation is valid, and no generation is valid once the delivery is terminal |
| Five wrong entries | 15-minute lock visible to operations (ADR-017 §8.1 item 5); the delivery is not failed by the lock alone |
| Buyer ordered from two sellers | There are two Fulfillments and therefore **two codes**. Each code record, verifier and generation is keyed to its own Fulfillment and `dispatchRequestId`, never to the aggregate Order, and the email and the Order page label each code with the seller and the parcel so the buyer gives the right one |
| The person at the door is not the buyer (gift, family) | The code goes to the buyer's account email; the buyer shares it with the recipient. The email says to give it only when the rider is physically present |
| `DELIVERY_DELIVERED_V1` without `handoverVerified` on `local-hub` | Not applied: quarantined and alerted (a rider cannot close a delivery without the code in the pilot) |
| The event is lost or late | Saa9vi's reconciliation reads the delivery status for Fulfillments left `Shipped` too long. A bare "delivered" string is never trusted: the response must carry the delivery identity, `dispatchRequestId`, `handoverVerified`, `verifiedAt` and generation, and Saa9vi turns it into an inbox item marked `source = RECONCILIATION` that goes through the same validation as a webhook (reference match, Fulfillment state, evidence fields, duplicate check); a delivered status without evidence is quarantined and alerted |
| Duplicate event | Ignored by the inbox; no second transition or notification |
| Event for a Fulfillment that is no longer `Shipped` (cancelled, already `Delivered`) | Recorded, quarantined and alerted; changes nothing |
| Dispute: buyer says the code was never used, or the code could not be produced | Only the audited Super Admin override applies (ADR-017 §4 item 4). It records evidence level `ADMIN_OVERRIDE`, which is never review-eligible (owner approved 25 Dec 2026; ADR-017 §5). An administrative resolution is not proof that the recipient received the parcel |

**Safeguards (all already in ADR-017 §8.1 or section 3.5):** six-digit `crypto.randomInt` code, verifier only at the service, attempt limit and lock, expiry, single use, audit of who verified and when, nothing about the code in logs or events.

## 4. Vendure side: veto rules and worker marker (for ADR-017 §4)

Verified by reading the installed Vendure 3.9.0 source and then proved by a run on a scratch server (26 Dec 2026, see "Proof result" below): the default Fulfillment process allows `Created → Pending`, `Pending → Shipped | Delivered | Cancelled`, `Shipped → Delivered | Cancelled`, `Delivered → Cancelled`. A handler's `onFulfillmentTransition` runs for Fulfillments created with that handler and vetoes by returning `false` or a string. The automatic `Created → Pending` runs in the seller's request. Proposed rules:

1. Always allow `Created → Pending`.
2. For a person (seller or administrator), veto every other transition on a provider-managed Fulfillment, except `Pending → Cancelled` while the dispatch is `QUEUED`. For `ACCEPTED`, the seller records `CANCEL_REQUESTED`; only the worker may cancel the Fulfillment after provider acknowledgement.
3. Veto `Shipped → Cancelled` and `Delivered → Cancelled` for everyone except the system worker (Vendure allows both by default and creates stock movements for them).
4. Recognise the system worker by an explicit marker, not by the absence of a user, which other internal code paths share.
5. The Super Admin override is an audited plugin mutation that runs the same worker path; it never bypasses the veto.

### Worker marker

What the source shows, and what that means for the design:

- `withTransaction` does **not** pass the same context object on: it calls `originalCtx.copy()`, and `copy()` is `Object.assign(Object.create(prototype), this, ...)`. A registry of context objects (for example a `WeakSet`) would lose the marker at the first transaction.
- `copy()` does carry own enumerable properties, including symbol-keyed ones. A marker stored under a **module-private `Symbol`** therefore survives a transaction and a copy.
- `serialize()` writes a fixed list of fields and drops the session token, so the marker does **not** survive a job. That is wanted: the worker must build its context fresh in each job, never reuse a serialised one.

Proposed mechanism:

1. A single factory in the dispatch plugin (`createSystemWorkerContext(...)`) builds the worker's context and sets the marker under a `Symbol` that is not exported. The only exported function is `isSystemWorkerContext(ctx)`, which the veto handler calls.
2. The factory is called from only two places: the dispatch worker and the audited Super Admin service. Neither takes a context from a request or from job data.
3. Request input can never carry the marker: it is a symbol property, set by our code only, and a serialised context does not contain it.
4. Fail closed: if the handler cannot see the marker (a copy path that drops it), the transition is vetoed and logged.

Tests required before the veto is accepted (unit and scratch-server): a seller context, an administrator context (including Super Admin without the audited path), an ordinary internal context, a context rebuilt with `deserialize()`, a `copy()` of each, and a plain object with a similar-looking property all fail `isSystemWorkerContext`; the worker's context passes after `withTransaction` and after `copy()`; the worker's `Pending → Shipped` runs through the same hook that vetoes the person; a seller's manual `Shipped`, `Delivered`, `Shipped → Cancelled` and `Delivered → Cancelled` are refused; `Created → Pending` is allowed; the Super Admin path is audited.

### Proof result (26 Dec 2026, Vendure 3.9.0, scratch server)

A throwaway harness (not committed) registered a `FulfillmentHandler` whose `onFulfillmentTransition` called `evaluateProviderTransition` and logged the context. It created paid orders in a seller Channel through the Admin API and drove transitions both as Super Admin (Admin API) and through a worker built with `createSystemWorkerContext` inside `connection.withTransaction`.

| Case | Result |
|---|---|
| Person creates Fulfillment (`Created → Pending` runs in the request) | Allowed (`activeUserId` set, no marker) |
| Person `Pending → Cancelled`, dispatch `QUEUED` | Allowed |
| Person `Pending → Cancelled`, dispatch `ACCEPTED` | Refused with the "request cancellation instead" message |
| Person `Pending → Cancelled`, no dispatch status | Refused (fail closed) |
| Person `Pending → Shipped`, `Pending → Delivered`, `Shipped → Delivered` | Refused |
| Person `Shipped → Cancelled`, `Delivered → Cancelled` (default process allows both) | Refused |
| Worker context, `Pending → Shipped` inside `withTransaction` | Allowed, marker seen; order moved to `PartiallyShipped` |
| Worker context after `copy()`, `Shipped → Delivered` | Allowed; order moved to `PartiallyDelivered` |
| Worker context, `Shipped → Cancelled` | Allowed by the hook (when to use it is worker policy; see ADR-011 §8) |
| Context rebuilt with `serialize()`/`deserialize()` | Refused (marker not carried) |
| Ordinary internal context with no marker (no user) | Refused (absence of a user is not a marker) |
| Fulfillment created with `manual-fulfillment`, same server | Unaffected: `Shipped`, `Delivered` and `Delivered → Cancelled` all work |

Notes for the real plugin: the hook only applies to Fulfillments created with the provider handler; the plugin must **add** its handler to `shippingOptions.fulfillmentHandlers` in its `configuration` hook (a plain `mergeConfig` replaces the array and drops `manualFulfillmentHandler`); the harness bypassed the marketplace single-seller interceptor and seller-readiness order process only to build a paid order, so this proves the Vendure hook and context mechanics, not the marketplace checkout. Passing this proof does not authorise building the plugin; the other gates stay open.

## 5. Order of work

1. Saa9vi owner direction is recorded in section 3; do not reopen those three choices without a new owner decision.
2. Driver-repository owner reviews and formally accepts/merges the ADR-012 Saa9vi integration profile.
3. Driver repository finalizes the service-to-service API, canonical versioned events, HMAC signatures, handover verifier and retention implementation as one reviewed contract change.
4. Saa9vi engineering finalizes the API/event contract, then proves the worker marker and Fulfillment veto on a Vendure 3.9.0 scratch server (the veto proof is done, 26 Dec 2026; see section 4).
5. Only after those gates: contracts folder, plugin skeleton, dispatch job and inbound inbox (roadmap §3.6).

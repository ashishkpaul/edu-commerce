# ADR-017 — Automated Fulfilment Integration (Provider-Agnostic)

**Status:** Accepted (direction): technical rails and the v1 operating profile in section 8; money stays gated by ADR-018  
**Date:** 10 December 2026  
**Owners:** Product / Architecture / Engineering / Operations  
**Releases:** 1.1+ (feature-flagged; pilot zone first, see Release plan and section 8)  
**Extends:** [ADR-011](ADR-011-physical-goods.md) §4 (shipping), §5 (stock location and ship-from), §7 (fulfilment); [ADR-013](ADR-013-storefront-deployment-and-channel-resolution.md) §5 (payment boundary); [ADR-016](ADR-016-delivery-promise.md) §8 (later providers)  
**Related:** [ADR-002](ADR-002-free-marketplace.md), [ADR-004](ADR-004-buyer-engagement.md) (what `Delivered` means), [ADR-015](ADR-015-seller-compliance-and-operational-standards.md) (reliability metrics, pin-code areas)  
**Defers to:** [ADR-018](ADR-018-platform-delivery-fees-and-settlement.md) for every question about money (delivery fees, rider and partner payouts, tax)

---

## Context

In 1.x a seller creates a Fulfillment with Vendure's `manual-fulfillment` handler and types a courier name and tracking code. That is slow, error-prone and gives no pickup or drop-off evidence. ADR-016 §8 said courier and platform-driver providers need their own ADR. This is that ADR, for the **technical integration only**: how a dispatch request leaves Saa9vi, how status comes back, and how Fulfillment state changes safely.

Commercial questions (who owns a delivery fee, how riders and partners are paid, tax and labour compliance) are deliberately split into ADR-018, because they need Finance and Legal and must not hold up the integration work.

### Reference studied (`ashishkpaul/driver-micro-services`, design reference only)

| Observed | Consequence here |
|---|---|
| Today's contract (its ADR-023) dispatches when the seller Order reaches `PaymentSettled`, i.e. before the goods are packed. Status comes back as a webhook and is recorded as Order custom fields, not as Fulfillment transitions | Saa9vi must change the **trigger** (section 2) and own the **state transitions** (section 4). The driver service's contract needs a matching amendment in its own repo |
| Its ADR-012 forbids driver events from causing Fulfillment transitions; its README describes driver events moving the order to Shipped and Delivered | Resolved here: the driver service only reports facts. A Saa9vi-side consumer performs every transition, so both rules hold |
| Drop-off needs a 6-digit OTP, optional proof URL and driver coordinates, and the service rejects a drop-off more than 250 m from the stored drop coordinates | The drop coordinates must exist at dispatch time and the buyer must receive an OTP (open gates) |
| Driver earnings are computed "assuming a base rate per delivery"; no payout ledger or payout flow exists | Payouts are not built; nothing in this ADR depends on them (ADR-018) |
| Pickup and drop are plain `lat/lon` pairs; no street address, phone number or contact name is carried | The payload must be extended (section 3) |

### What Vendure gives us (checked against Vendure `master`, 10 Dec 2026)

| Vendure behaviour | Source | Consequence here |
|---|---|---|
| `addFulfillmentToOrder` needs only `Permission.UpdateOrder`, and the handler is chosen in the mutation input. Handlers are registered globally (`shippingOptions.fulfillmentHandlers`), not per Channel | `order.resolver.ts`, `default-config.ts` | A seller with `UpdateOrder` can pick **any** registered handler, including one that costs the platform money. The handler itself must check eligibility |
| `createFulfillment(ctx, orders, lines, args)` runs inside the mutation; if it throws, no Fulfillment is created and `CreateFulfillmentError` is returned | `fulfillment-handler.ts` | Use it to validate the payload and fail cleanly; do **not** call the provider inside it |
| A new Fulfillment moves `Created → Pending` automatically; from `Pending` the default process allows `Shipped`, `Delivered`, `Cancelled`; from `Shipped`, `Delivered` or `Cancelled` | `default-fulfillment-process.ts` | "Ready for pickup" needs no new state: **creating the Fulfillment (`Pending`) is the seller's ready act** |
| `OrderService.transitionFulfillmentToState(ctx, id, state)` returns an error result for an invalid move and publishes `FulfillmentStateTransitionEvent` | `order.service.ts`, `fulfillment.service.ts` | Webhook workers use it; downstream listeners (notifications, reliability, reviews) already hang off the event |
| A handler may define `onFulfillmentTransition`, which receives `{ ctx, orders, fulfillment }` and can veto a transition by returning a string | `fulfillment-handler.ts`, `fulfillment-state.ts` | Can stop sellers marking `Delivered` by hand on a provider-dispatched Fulfillment |
| `Fulfillment` accepts custom fields | `custom-field-types.ts` | Dispatch status and delivery evidence are stored on the Fulfillment |

---

## Decision

### 0. Principles

1. **Providers report facts; Saa9vi decides state.** Only a Saa9vi consumer calls `transitionFulfillmentToState`.
2. **Seller-fulfilled delivery stays the default** (ADR-011, ADR-016). Platform-dispatched lanes are additions a seller opts into, never mandatory (ADR-002).
3. **No external call inside a request.** Handlers validate and enqueue; jobs call providers.
4. **Every provider call and every inbound event is idempotent.**
5. **Evidence, not assertion.** What `Delivered` proves is recorded, so reviews and reliability metrics can use it honestly (ADR-004).
6. **No money in this ADR.** Delivery fees, payouts and tax are ADR-018.

### 1. Lanes and providers

A small interface, `DispatchProvider`, with one implementation per provider:

| Lane | Provider | Notes |
|---|---|---|
| Seller-fulfilled | `manual` (existing) | Unchanged; the 1.x `manual-fulfillment` handler stays |
| Local hub | `local-hub` | The driver service (platform-run riders). Exists today, v1 contract |
| Courier | `courier-api` | One or more courier aggregators, for non-local shipments |
| Third-party hyperlocal | `hyperlocal-partner` | Optional overflow or uncovered zones |

**Provider availability is not assumed.** A search of Rapido's public developer footprint found no published parcel or delivery API; whether Rapido (or any other hyperlocal operator) offers business access is a commercial question to confirm directly. Other hyperlocal and courier aggregators exist but were not evaluated. The interface exists so a provider can be added or swapped without touching the checkout.

A lane is enabled per **zone** (sets of pin codes from `PincodeRegion`, ADR-015 §3.1) and per **seller opt-in**. Which provider serves a shipping method is an argument on that ShippingMethod's handler/calculator configuration.

### 2. Trigger and handler

**Trigger:** the seller creates a Fulfillment on a paid split seller Order using a provider handler (`dispatch-local-hub`, `dispatch-courier`, ...). No dispatch happens at `PaymentSettled`, so no rider or courier is sent before the goods are packed.

The handler's `createFulfillment`, which must stay fast and side-effect-free apart from writing its own records:

1. **Eligibility guard.** The seller Order's shipping line uses a ShippingMethod mapped to this provider; the seller has opted into the lane; the buyer's pincode is in an enabled zone; the seller's pickup profile is complete (section 3). If any check fails it throws with an actionable message. This guard is mandatory because handlers are global and sellers hold `UpdateOrder`.
2. **Payload validation** (section 3). Incomplete payloads fail here, before any external call.
3. **Record and enqueue.** Create a `DispatchRequest` (idempotency key `fulfillmentId:attempt`, provider, status `QUEUED`) and enqueue a job. Return the Fulfillment data (`method` = provider code; `trackingCode` is filled in later).

The **job** calls the provider with the idempotency key, writes the provider reference and tracking code to the Fulfillment, and sets `dispatchStatus` (`QUEUED → ACCEPTED | FAILED`) as a Fulfillment custom field. A failed dispatch after retries raises an operations alert and notifies the seller; fallback is section 6. A retried job never creates a second rider or consignment.

### 3. Pickup profile and dispatch payload

**Pickup profile.** A platform-validated entity `SellerPickupProfile` (one per seller location in 1.x, one per Seller), not a set of fields bolted onto `StockLocation`, which stays a stock record:

| Field | Notes |
|---|---|
| `contactName`, `contactPhone` | For rider or courier arrival; masked in logs and never in Shop API |
| `addressLine1`, `addressLine2?`, `landmark?`, `city`, `district`, `stateCode`, `postalCode` | `postalCode` validated against `PincodeRegion` |
| `latitude?`, `longitude?` | Geocoded **once, on save**, only if a lane needs coordinates (local hub); never used for search (ADR-015 §3) |

**One pincode, not two.** The profile's `postalCode` **is** the ship-from pincode used for delivery zones and service areas (ADR-015 §3, ADR-016 §2). The Seller custom field `shipFromPostalCode` (ADR-011 §5) becomes derived from the profile, so the two can never disagree.

**Readiness.** `SellerReadinessPolicy` (ADR-011 §9) additionally requires a complete pickup profile before any provider lane is enabled.

**Delivery side.** The split seller Order's `shippingAddress` supplies `fullName`, `phoneNumber` (required for physical deliveries; enforced in the ADR-013 §5 guard), street lines, landmark, city, province, `postalCode` (validated against `PincodeRegion`), country. Drop coordinates are **resolved on demand at dispatch creation** (ADR-016 §8) and sent to the provider; Vendure does not store them. The driver service stores them to verify drop-off proximity, so their retention there is an open gate.

**Package metadata:** seller Order code, `fulfillmentId`, line summary, weight and dimensions where a courier needs them, and whether delivery OTP applies.

**Minimisation:** pickup and drop details go only to the assigned provider, at dispatch, over an authenticated channel. They are not in Shop API responses, job logs or error messages.

### 4. Status ingestion and state transitions

1. **Endpoint:** one authenticated inbound endpoint in a Saa9vi plugin. Per-provider secrets; HMAC over the **raw** body; a timestamp window to reject replays.
2. **Inbox:** verified events are stored in an idempotent inbox keyed `(provider, externalEventId)` and acknowledged immediately; processing is a job.
3. **Worker:** rebuilds a system `RequestContext` scoped to the seller's Channel and maps events to Fulfillment moves. An event that is out of order or would regress state is recorded and ignored. An event for an unknown Fulfillment is quarantined and alerted.

| Provider fact | Saa9vi action |
|---|---|
| Rider or courier accepted | `dispatchStatus = ACCEPTED`; tracking reference and buyer tracking link stored |
| Picked up | `Pending → Shipped` |
| Delivered, with evidence | `Shipped → Delivered`, evidence recorded (section 5) |
| Delivery attempt failed | Recorded as a fact; Fulfillment stays `Shipped`; operations queue and seller and buyer notification |
| Returned to seller | Fulfillment `Cancelled` and the return path in ADR-011 §8 (details are an open gate) |

4. **Manual override is closed on provider lanes.** The handler's `onFulfillmentTransition` rejects `Shipped` and `Delivered` set by a seller or administrator on a provider-dispatched Fulfillment. Only the system actor may set them. A Super Admin override exists for disputes and is audited. Manual-lane Fulfillments are unaffected.
5. **Order state, notifications, reliability and review eligibility** follow from `FulfillmentStateTransitionEvent` exactly as in ADR-011 §7, now with evidence.

### 5. Delivery evidence

`Delivered` stays a workflow state (ADR-004). Each `Delivered` Fulfillment gets a custom field `deliveryEvidence` = `{ level, source, reference, at }`:

| Level | Meaning | Typical source |
|---|---|---|
| `SELLER_REPORTED` | Seller recorded it | `manual` lane (1.x) |
| `CARRIER_REPORTED` | Courier's signed status says delivered | `courier-api` |
| `VERIFIED_HANDOVER` | OTP entered by the buyer and/or photo proof, with a proximity check | `local-hub` |

The draft rule "Delivered only with proof of delivery" is workable for the local hub but not for couriers, whose status feeds rarely carry proof. Levels let each lane be honest. **Minimum level for review eligibility (decided, closes the ADR-004 gate):** provider lanes require at least `CARRIER_REPORTED`; the manual lane stays `SELLER_REPORTED` as in 1.x. In v1 the only provider lane is `local-hub`, so a review on it needs `VERIFIED_HANDOVER`. A Super Admin override (section 4, rule 4) records level `ADMIN_OVERRIDE`, which is never review-eligible.

### 6. Failure, fallback and attribution

- **Dispatch not accepted within a window** (set per zone): retry, then fail over to a configured alternate provider, then offer the seller **self-delivery** (their consent, ADR-016 zone promise applies), then Super Admin decision to cancel and refund. There is no automatic cancellation or refund in v1 (ADR-015 D3).
- **Attribution.** Lateness before the Fulfillment exists is the seller's (ADR-015 §4). Failures after it, such as no rider, provider outage or failed attempts, are recorded as provider events and **do not** count against the seller's reliability metrics.
- **Promise.** A provider-dispatched shipping method gets its promise from a `DeliveryPromiseProvider` (ADR-016 §8): the local hub supplies a time-window estimate, couriers their transit estimate, and `SELLER_ZONE` remains the default. A promise is an estimate, as in ADR-016.

### 7. Release plan

1. Pickup profile, derived `shipFromPostalCode`, required recipient phone, the `DispatchProvider` interface, handler guard, `DispatchRequest`, inbox and transition worker, with the `manual` provider re-implemented behind the interface and the new lanes disabled.
2. `local-hub` provider behind a flag in one pilot zone. Requires the driver-service contract amendment (trigger and event fields) and the OTP channel decision.
3. `courier-api` provider.
4. Evidence levels in review eligibility, once the ADR-004 gate is decided.
5. Anything that charges for delivery or pays riders waits for ADR-018.

Steps 1 to 2 are what the production pilot needs; section 8 fixes the defaults they run with.

### 8. Production v1 operating profile

These are the defaults the first live pilot runs with. They are conservative on purpose: one provider, one small zone, prepaid orders, no money flows. Every value that is a number is a **zone setting** in `DispatchZoneConfig`, so Operations can tune it without a deploy.

| # | Topic | v1 default | Why |
|---|---|---|---|
| 1 | **Scope** | Prepaid orders only. One pilot zone covering deliveries that are `SAME_PINCODE` or `SAME_DISTRICT` (ADR-016 zone names) from opted-in pilot sellers. Providers enabled: `manual` and `local-hub`. `courier-api` and `hyperlocal-partner` exist as interfaces only and stay disabled | `local-hub` is the only provider with a working contract today; a short radius keeps rider time predictable |
| 2 | **Who enables what** | A seller opts in; Super Admin enables the zone and lists pilot sellers. Neither alone is enough | Handlers are global (section 2); eligibility is checked by the guard |
| 3 | **Per-zone configuration** | A plugin-owned `DispatchZoneConfig` table, editable by Super Admin and audited: zone, provider, `enabled`, acceptance window, max delivery attempts | Per-zone numbers do not fit a single global setting; this closes the "where is it configured" gate |
| 4 | **Rider acceptance window** | 10 minutes. On expiry: notify seller and operations; the seller may **self-deliver** (the dispatch is cancelled and a `manual` Fulfillment is created, ADR-016 promise applies) or operations cancels and refunds (section 6, no automatic refund) | No alternate provider exists in v1, so failover is the seller or ops |
| 5 | **Handover code** | See 8.1 | |
| 6 | **Proximity check** | Enforced only when the drop coordinates come from a buyer-supplied map pin. Geocoded coordinates (the only kind in v1) make the check **warn-only**: the distance is recorded as a signal, it does not block the handover | A geocoded address can be well over 250 m from the door; blocking on it would strand valid deliveries |
| 7 | **Failed attempts** | Maximum 2 per delivery (zone setting, range 1 to 3). After that the rider returns the goods and the Fulfillment follows the return path (ADR-011 §8) | Indian courier networks commonly allow up to 3 attempts, and some return after 1 (Shiprocket support, December 2026); a same-day rider lane gets a tighter default |
| 8 | **Cancellation** | While the dispatch is `QUEUED` or `ACCEPTED` (Fulfillment `Pending`): cancel the Fulfillment first (`Pending → Cancelled`), then a job calls the provider's `cancelDispatch`. Once the Fulfillment is `Shipped` on a provider lane, buyer and seller cancellation is blocked and the case goes through return (RTO) | The Fulfillment state is the source of truth; the provider call can be retried |
| 9 | **Late events** | A `Picked up` or `Delivered` event arriving for a Fulfillment cancelled in step 8 is recorded, quarantined and alerted to operations; it never moves the Fulfillment | The cancel-then-call sequence has a short race window; ops resolves it by hand |
| 10 | **Delivery fee and rider pay** | None in code. The pilot lane charges the buyer nothing and Saa9vi creates no payable; Operations arranges and pays pilot riders outside Saa9vi (ADR-018) | Money is gated |
| 11 | **Kill switch** | `DispatchZoneConfig.enabled = false` stops new dispatches in that zone immediately. In-flight Fulfillments continue to completion | Safe rollback |
| 12 | **Pilot metrics** | Per zone and per day: dispatches, acceptance rate, time to accept, handover-code failures, failed attempts, returns, quarantined events | Decide whether to widen the zone |

#### 8.1 Handover code (OTP)

The principle: **the code is known only to the buyer and the verifier, never to the rider's app.**

1. **Generation.** Saa9vi generates a 6-digit code with a cryptographically secure generator when the Fulfillment becomes `Shipped` (pickup confirmed), not earlier. (The driver service today uses `Math.random`, which is not suitable.)
2. **Buyer delivery.** The code is shown on the buyer's Order page and sent by email, which avoids an SMS sender registration for the pilot. A buyer-initiated "resend" is rate-limited. Operations staff cannot read the code.
3. **At rest.** It lives in a plugin-owned `DeliveryHandoverCode` record, encrypted with an application key, with expiry, attempt count and status. It is **not** a Fulfillment custom field, so it cannot leak through an API that exposes custom fields.
4. **To the verifier.** Saa9vi sends the driver service a keyed hash of the code (HMAC with a per-delivery salt), never the code. The driver service verifies what the rider enters and **never returns the hash or the code to the rider's app**. A bare hash alone would not protect a 6-digit code against offline guessing by anyone who holds it; the protection is that the rider's app never holds it, plus the limits below.
5. **Limits.** Single use, expiry, maximum 3 wrong attempts then a 15-minute lock (the driver service's existing limits), lock events visible to operations.
6. **Result.** A correct entry produces `VERIFIED_HANDOVER` evidence with the code check as the proof and the proximity distance (item 6) as a supplementary signal.
7. **Guest buyers.** A buyer without an account gets the code by email only.

#### 8.2 Personal data

- **Recipient phone:** sent to the provider with the dispatch, shown to the assigned rider only while the delivery is between `ACCEPTED` and a terminal status, and hidden after. Never in logs or error messages. Masked calling needs a telephony provider and is a later step.
- **Coordinates:** resolved once at dispatch creation and sent to the provider; not stored in Vendure (section 3). **A buyer map pin at checkout is not part of v1**: Vendure's `Order.shippingAddress` has no place for it, so adding one needs its own design.
- **Provider-side retention:** address, phone and coordinates fields at the provider are nullable and a scheduled task clears them a set number of days after the delivery reaches a terminal status. The number of days is a Legal decision and has no default until Legal confirms it.

#### 8.3 Driver-service contract amendment (work in its own repository)

Saa9vi cannot make these changes; they are the checklist the pilot depends on:

1. Dispatch is created by Saa9vi when the Fulfillment is created (not at `PaymentSettled`), carrying the section 3 payload, `fulfillmentId:attempt` as the idempotency key, and the zone settings that matter to it.
2. The service accepts the keyed code hash from Saa9vi and stops generating or storing a plaintext code for Saa9vi-created deliveries; its code generator becomes cryptographically secure.
3. The test bypass for the proximity check is disabled in production builds.
4. Its outbound webhook is signed (HMAC over the raw body with a timestamp) and carries a stable `externalEventId`.
5. It reports facts only (accepted, picked up, attempt failed, delivered, returned). It does not write order or Fulfillment state; its README is corrected to say so, which resolves the README versus ADR-012 mismatch in favour of ADR-012.

---

## Alternatives considered

- **Dispatch at `PaymentSettled`, as the driver service does today:** rejected; riders would arrive before goods are packed.
- **A new Fulfillment state "ReadyForPickup":** rejected; creating a `Pending` Fulfillment is the act, and a custom state adds a `FulfillmentProcess` to maintain for no gain.
- **Calling the provider API inside `createFulfillment`:** rejected; it blocks the seller's action and leaves a half-finished state on failure.
- **The driver service calling Vendure to transition Fulfillments:** rejected; it contradicts the driver service's own ADR-012. A Saa9vi consumer owns transitions.
- **Pickup address and phone as fields on `StockLocation`:** rejected for v1; a separate validated profile keeps `StockLocation` a stock record, holds contact data in one governed place, and removes the duplicate pincode.
- **Requiring proof of delivery for every provider:** rejected; evidence levels instead.
- **Making platform-dispatched delivery mandatory:** rejected (ADR-002).
- **Storing buyer drop coordinates on the Order:** rejected; resolved at dispatch only.
- **Sending the rider app a hash of the code, or letting the rider app see the code:** rejected; a 6-digit space is trivially guessable offline (section 8.1).
- **Blocking handover on a 250 m proximity check for geocoded addresses:** rejected; warn-only unless the coordinates came from a buyer pin.
- **Launching with couriers or a hyperlocal partner as well:** rejected for v1; no contract or API access is confirmed.

---

## Consequences

- New plugin-owned data: `SellerPickupProfile`, `DispatchRequest`, an inbound event inbox, and Fulfillment custom fields (`dispatchStatus`, `deliveryEvidence`).
- `shipFromPostalCode` changes from an entered value to a derived one (amends ADR-011 §5).
- Checkout must require a recipient phone for physical deliveries.
- The driver service contract must change (trigger, payload, and who owns state); that work is tracked in its repository.
- A plugin-owned `DeliveryHandoverCode` record and a `DispatchZoneConfig` table (section 8).
- Personal data (addresses, phone numbers, coordinates) now flows to providers; section 8 sets the masking rules and a purge mechanism, Legal sets the retention period.
- A pilot zone and a provider commercial agreement are prerequisites for any live lane.

---

## Validation

- **Handler guard:** a seller using a provider handler on an order whose shipping method is not mapped to it is rejected; so is one who has not opted in, has an incomplete pickup profile, or ships to a pincode outside an enabled zone. No external call is made in these cases.
- **Idempotency:** retrying the dispatch job never creates a second rider or consignment; the idempotency key is `fulfillmentId:attempt`.
- **Webhooks:** a wrong signature, a stale timestamp, a duplicate `(provider, externalEventId)`, and an out-of-order event are each rejected or ignored without changing state. A late `Picked up` after `Delivered` never regresses it.
- **Ownership:** a seller or administrator cannot move a provider-dispatched Fulfillment to `Shipped` or `Delivered`; the Super Admin override is audited.
- **Evidence:** each `Delivered` Fulfillment has a `deliveryEvidence` level; reviews follow the decided minimum.
- **Attribution:** a provider failure never appears in the seller's reliability metrics; a seller who never creates the Fulfillment does.
- **Pincode consistency:** `shipFromPostalCode` always equals the pickup profile's pincode.
- **Privacy:** no phone number, address or coordinate appears in Shop API responses, logs or error messages.
- **Handover code:** it is generated only when the Fulfillment is `Shipped`; the rider-facing API never returns it or its hash; a fourth wrong entry is refused during the lock; a code cannot be used twice or after expiry.
- **Cancellation:** cancelling while `Pending` cancels the Fulfillment first and calls `cancelDispatch` afterwards, and a retried cancel job is harmless; cancelling a `Shipped` provider Fulfillment is refused.
- **Late events:** a `Picked up` event for a cancelled Fulfillment is quarantined, alerted and changes nothing.
- **Kill switch:** disabling a zone blocks new dispatches there and leaves in-flight ones running.

---

## Open gates

Closed by section 8: handover-code owner and channel, per-zone configuration location, driver-service contract amendment content, README versus ADR-012, minimum evidence level for reviews, failed-attempt handling and the cancellation sequence.

| Gate | Owner | Blocks |
|---|---|---|
| Geocoding provider and terms for pickup save and on-demand drop resolution (ADR-015 removed geocoding from search; this is a narrow reintroduction for the local hub). The chosen provider's storage terms must allow the coordinate handling in section 8.2 | Engineering / Legal | Local-hub lane |
| Provider availability and commercial terms for any provider beyond `local-hub` (Rapido or other hyperlocal operators; courier aggregators); no public Rapido parcel API was found | Product / Operations | Each added provider |
| Delivering the driver-service amendment (section 8.3) in its own repository | Engineering | Local-hub lane |
| Provider-side retention period (days) for address, phone and coordinates, and whether masked calling is required before widening the pilot | Legal / Engineering | Any provider lane beyond the pilot |
| Pilot zone, pilot sellers and who operates the riders | Operations | Pilot go-live |
| Money, tax and labour questions | See ADR-018 and its [sign-off pack](../governance/ADR-018-SIGNOFF-PACK.md) | Any charge or payout |

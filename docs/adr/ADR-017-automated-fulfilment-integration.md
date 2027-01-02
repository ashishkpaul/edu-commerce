# ADR-017 — Automated Fulfilment Integration (Provider-Agnostic)

**Status:** Accepted (direction): technical rails and the v1 operating profile in section 8; money stays gated by ADR-018  
**Date:** 10 December 2026 (amended 12 December 2026: pickup profile linked to the seller's StockLocation, dispatch failure visibility; DEC-065; clarified 30 December 2026: meaning of `ACCEPTED`, DEC-106)  
**Owners:** Product / Architecture / Engineering / Operations  
**Releases:** 1.1+ (feature-flagged; pilot zone first, see Release plan and section 8)  
**Extends:** [ADR-011](ADR-011-physical-goods.md) §4 (shipping), §5 (stock location and ship-from), §7 (fulfilment); [ADR-013](ADR-013-storefront-deployment-and-channel-resolution.md) §5 (payment boundary); [ADR-016](ADR-016-delivery-promise.md) §8 (later providers)  
**Related:** [ADR-002](ADR-002-free-marketplace.md), [ADR-004](ADR-004-buyer-engagement.md) (what `Delivered` means), [ADR-015](ADR-015-seller-compliance-and-operational-standards.md) (reliability metrics, pin-code areas), [ADR-024](ADR-024-saa9vi-shipping-strategy.md) (Saa9vi Shipping: the local-hub lane here is one channel; courier and aggregator adapters are separate)  
**Defers to:** [ADR-018](ADR-018-platform-delivery-fees-and-settlement.md) for every question about money (delivery fees, rider and partner payouts, tax)

---

## Context

In 1.x a seller creates a Fulfillment with Vendure's `manual-fulfillment` handler and types a courier name and tracking code. That is slow, error-prone and gives no pickup or drop-off evidence. ADR-016 §8 said courier and platform-driver providers need their own ADR. This is that ADR, for the **technical integration only**: how a dispatch request leaves Saa9vi, how status comes back, and how Fulfillment state changes safely.

Commercial questions (who owns a delivery fee, how riders and partners are paid, tax and labour compliance) are deliberately split into ADR-018, because they need Finance and Legal and must not hold up the integration work.

### Reference studied (`ashishkpaul/driver-micro-services`, design reference only)

| Observed | Consequence here |
|---|---|
| Today's contract (its ADR-023) dispatches when the seller Order reaches `PaymentSettled`, i.e. before the goods are packed. Status comes back as a webhook and is recorded as Order custom fields, not as Fulfillment transitions | Saa9vi must change the **trigger** (section 2) and own the **state transitions** (section 4). The driver service's contract needs a matching amendment in its own repo |
| Its ADR-012 forbids driver events from causing Fulfillment transitions; its README describes driver events moving the order to Shipped and Delivered | **Owner direction approved, 25 Dec 2026 (Option A); driver-repository acceptance remains open.** Amend ADR-012 with a Saa9vi integration profile: the driver service reports facts only, never accesses Vendure credentials, APIs or Fulfillment state; Saa9vi independently verifies events and owns its Fulfillment transitions. The profile applies only to Saa9vi-created deliveries and does not change the contract for other consumers. The driver repository must formally accept the amendment before implementation (open gate below; [draft](../implementation/DRIVER-SERVICE-CONTRACT-AMENDMENT.md)). |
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

*Re-checked 25 Dec 2026 against the installed Vendure 3.9.0 source (`default-fulfillment-process`, `fulfillment-handler`, `order.service`): the rows above hold. Two default moves are not in the table and matter for the veto: `Shipped → Cancelled` and `Delivered → Cancelled` are both legal, and cancelling creates Cancellation and Allocation stock movements. The automatic `Created → Pending` runs in the seller's own request context. The hands-on proof is an open gate.*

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

A lane is enabled per **operational service area** (an explicit pincode allowlist or other provider-confirmed coverage) and per **seller opt-in**. ADR-016's `SAME_PINCODE`, `SAME_DISTRICT`, `SAME_STATE` and `OTHER_STATE` values classify delivery estimates only; they do **not** establish provider coverage, rider availability or dispatch eligibility. Which provider serves a shipping method is an argument on that ShippingMethod's handler/calculator configuration. The dispatch eligibility guard must independently verify the provider's operational service area.

### 2. Trigger and handler

**Trigger:** the seller creates a Fulfillment on a paid split seller Order using a provider handler (`dispatch-local-hub`, `dispatch-courier`, ...). No dispatch happens at `PaymentSettled`, so no rider or courier is sent before the goods are packed.

The handler's `createFulfillment`, which must stay fast and side-effect-free apart from writing its own records:

1. **Eligibility guard.** The seller Order's shipping line uses a ShippingMethod mapped to this provider; the seller has opted into the lane; the buyer's pincode is in an enabled zone; the seller's pickup profile is complete (section 3). If any check fails it throws with an actionable message. This guard is mandatory because handlers are global and sellers hold `UpdateOrder`.
2. **Payload validation** (section 3). Incomplete payloads fail here, before any external call.
3. **Record and enqueue.** Create a `DispatchRequest` (idempotency key `fulfillmentId:attempt`, provider, status `QUEUED`) and enqueue a job. Return the Fulfillment data (`method` = provider code; `trackingCode` is filled in later).

The **job** (payload: identifiers only, never addresses or phones, per [ADR-019](ADR-019-production-runtime-infrastructure.md)) calls the provider with the idempotency key, writes the provider reference and tracking code to the Fulfillment, and sets `dispatchStatus` (`QUEUED → ACCEPTED | FAILED`) as a Fulfillment custom field. A failed dispatch after retries raises an operations alert and notifies the seller; fallback is section 6. A retried job never creates a second rider or consignment. **`ACCEPTED` here means the provider has durably accepted the dispatch request** (a verified create response); a driver or rider accepting the assignment is a separate fact (section 4, DEC-106).

### 3. Pickup profile and dispatch payload

**Pickup profile.** A platform-validated entity `SellerPickupProfile` (one per seller location in 1.x, one per Seller), not a set of fields bolted onto `StockLocation`, which stays a stock record. **The seller's shop is the warehouse** (amended 12 Dec 2026, DEC-065): the profile carries a required, unique `stockLocationId` pointing at the seller Channel's provisioned `StockLocation` (ADR-008 §5), so the rider's pickup address is always where the stock is allocated and sold from (`MultiChannelStockLocationStrategy`, ADR-011 §5). With one StockLocation per seller in 1.x the choice is deterministic. A seller with a second shop later needs one profile per location and an explicit rule for which location ships a Fulfillment; that rule is an open gate (how Vendure's `StockLocationStrategy` picks the sale location at fulfilment time must be verified against 3.8.2 first):

| Field | Notes |
|---|---|
| `contactName`, `contactPhone` | For rider or courier arrival; masked in logs and never in Shop API |
| `addressLine1`, `addressLine2?`, `landmark?`, `city`, `district`, `stateCode`, `postalCode` | `postalCode` validated against `PincodeRegion` |
| `latitude?`, `longitude?` | Geocoded **once, on save**, only if a lane needs coordinates (local hub); never used for search (ADR-015 §3) |

**One pincode, not two.** The profile's `postalCode` **is** the ship-from pincode used for delivery zones and service areas (ADR-015 §3, ADR-016 §2). The Seller custom field `shipFromPostalCode` (ADR-011 §5) becomes derived from the profile, so the two can never disagree.

**Readiness.** `SellerReadinessPolicy` (ADR-011 §9) additionally requires a complete pickup profile before any provider lane is enabled.

**Delivery side.** The split seller Order's `shippingAddress` supplies `fullName`, `phoneNumber` (required for physical deliveries; enforced in the ADR-013 §5 guard), street lines, landmark, city, province, `postalCode` (validated against `PincodeRegion`), country. Drop coordinates are the buyer's captured pin if there is one (section 8.4), otherwise **resolved on demand at dispatch creation** (ADR-016 §8); they are sent to the provider. Vendure stores only the purgeable buyer-pin record. The driver service stores them to verify drop-off proximity, so their retention there is an open gate.

**Package metadata:** seller Order code, `fulfillmentId`, line summary, weight and dimensions where a courier needs them, and whether delivery OTP applies.

**Minimisation:** pickup and drop details go only to the assigned provider, at dispatch, over an authenticated channel. They are not in Shop API responses, job logs or error messages.

### 4. Status ingestion and state transitions

1. **Endpoint:** one authenticated inbound endpoint in a Saa9vi plugin. Per-provider secrets; HMAC over the **raw** body; a timestamp window to reject replays.
2. **Inbox:** verified events are stored in an idempotent inbox keyed `(provider, externalEventId)` and acknowledged immediately; processing is a job.
3. **Worker:** rebuilds a system `RequestContext` scoped to the seller's Channel and maps events to Fulfillment moves. An event that is out of order or would regress state is recorded and ignored. An event for an unknown Fulfillment is quarantined and alerted.

| Provider fact | Saa9vi action |
|---|---|
| Rider or courier accepted the assignment | Recorded as assignment evidence; tracking reference and buyer tracking link stored. **`dispatchStatus` does not change here**: it became `ACCEPTED` when the provider's verified create response was received (section 2, DEC-106) |
| Picked up | `Pending → Shipped` |
| Delivered, with evidence | `Shipped → Delivered`, evidence recorded (section 5) |
| Delivery attempt failed | Recorded as a fact; Fulfillment stays `Shipped`; operations queue and seller and buyer notification |
| Returned to seller | Record the verified return as delivery evidence and alert Operations and the seller. **Do not transition the Fulfillment** until ADR-011 §8 defines the return decision, stock restoration and refund handling. |

4. **Manual override is closed on provider lanes.** The handler's `onFulfillmentTransition` rejects `Shipped` and `Delivered` set by a seller or administrator on a provider-dispatched Fulfillment. Only the system actor may set them. A Super Admin override exists for disputes and is audited. Manual-lane Fulfillments are unaffected.

   *Veto rules (proposed 25 Dec 2026; the marker and veto mechanics were proved on a Vendure 3.9.0 scratch server on 26 Dec 2026, see the driver-service amendment draft §4).* (a) Always allow `Created → Pending`, which runs in the seller's request. (b) For a person, veto every other transition on a provider-managed Fulfillment, except `Pending → Cancelled` while the dispatch is `QUEUED`; for `ACCEPTED`, the seller records `CANCEL_REQUESTED` and the worker cancels the Fulfillment only after provider acknowledgement (section 8 item 8). (c) Veto `Shipped → Cancelled` and `Delivered → Cancelled` for everyone except the system worker; the worker must not use `Shipped → Cancelled` for a returned parcel until ADR-011 defines the return workflow. Vendure allows both transitions by default. (d) Recognise the system worker by an explicit marker set by our code on its request context, not by the absence of a user. (e) The Super Admin override runs the same worker path.
5. **Order state, notifications, reliability and review eligibility** follow from `FulfillmentStateTransitionEvent` exactly as in ADR-011 §7, now with evidence.

### 5. Delivery evidence

`Delivered` stays a workflow state (ADR-004). Each `Delivered` Fulfillment gets a custom field `deliveryEvidence` = `{ level, source, reference, at }`:

| Level | Meaning | Typical source |
|---|---|---|
| `SELLER_REPORTED` | Seller recorded it | `manual` lane (1.x) |
| `CARRIER_REPORTED` | Courier's signed status says delivered | `courier-api` |
| `VERIFIED_HANDOVER` | OTP entered by the buyer and/or photo proof, with a proximity check | `local-hub` |
| `ADMIN_OVERRIDE` | A Super Admin resolved a dispute (audited); not proof of handover and never review-eligible | Super Admin override |

The draft rule "Delivered only with proof of delivery" is workable for the local hub but not for couriers, whose status feeds rarely carry proof. Levels let each lane be honest. **Minimum level for review eligibility (decided, closes the ADR-004 gate):** provider lanes require at least `CARRIER_REPORTED`; the manual lane stays `SELLER_REPORTED` as in 1.x. In v1 the only provider lane is `local-hub`, so a review on it needs `VERIFIED_HANDOVER`. A Super Admin override (section 4, rule 4) records level `ADMIN_OVERRIDE`, which is never review-eligible.

### 6. Failure, fallback and attribution

- **Visibility (amended 12 Dec 2026).** A failed dispatch after retries publishes a `DispatchFailedEvent` (identifiers and reason code only) and adds a **private** note to the seller Order with no personal data; operations monitor the event, not logs. Retry and force re-send are Super Admin actions behind a custom permission. Several parcels for one seller Order are several Fulfillments, each with its own `trackingCode`.
- **Dispatch not accepted within a window** (set per zone): retry, then fail over to a configured alternate provider, then offer the seller **self-delivery** (their consent, ADR-016 zone promise applies), then Super Admin decision to cancel and refund. There is no automatic cancellation or refund in v1 (ADR-015 D3).
- **Attribution.** Lateness before the Fulfillment exists is the seller's (ADR-015 §4). Failures after it, such as no rider, provider outage or failed attempts, are recorded as provider events and **do not** count against the seller's reliability metrics.
- **Promise.** A provider-dispatched shipping method gets its promise from a `DeliveryPromiseProvider` (ADR-016 §8): the local hub supplies a time-window estimate, couriers their transit estimate, and `SELLER_ZONE` remains the default. A promise is an estimate, as in ADR-016.

### 7. Release plan

1. Pickup profile, derived `shipFromPostalCode`, required recipient phone, the `DispatchProvider` interface, handler guard, `DispatchRequest`, inbox and transition worker, with the `manual` provider re-implemented behind the interface and the new lanes disabled.
2. `local-hub` provider behind a flag in one pilot zone. Requires the driver-service amendment (section 8.3), seller GPS capture on the pickup profile and the optional buyer pin on the PWA checkout (section 8.4).
3. `courier-api` provider.
4. Evidence levels in review eligibility, once the ADR-004 gate is decided.
5. Anything that charges for delivery or pays riders waits for ADR-018.

Steps 1 to 2 are what the production pilot needs, built in `FulfilmentDispatchPlugin` (ADR-020); section 8 fixes the defaults they run with.

### 8. Production v1 operating profile

These are the defaults the first live pilot runs with. They are conservative on purpose: one local delivery provider, one small operational service area, prepaid orders, no money flows. The pilot is limited to the explicit pincode allowlist and `local-hub` / `manual`; it is not enabled across every pincode in an ADR-016 estimate zone. Every value that is a number is a **zone setting** in `DispatchZoneConfig` (in this plugin a "zone" means an operational service area, never an ADR-016 estimate zone), so Operations can tune it without a deploy.

| # | Topic | v1 default | Why |
|---|---|---|---|
| 1 | **Scope and pilot service area** | Prepaid orders only. The pilot is restricted to an **explicit pincode allowlist** (from `PincodeRegion`), not a whole district or ADR-016 estimate zone: both the seller's pickup pincode and the buyer's drop pincode must be on it, and straight-line distance must not exceed `maxDistanceKm` (default 7). The initial candidate is **136118** (Kurukshetra district, Thanesar tehsil), chosen because pickup-to-drop trips stay short and Operations can watch them in week 1; Operations confirms the final list against the India Post directory. Providers enabled: `manual` and `local-hub`. `courier-api` and `hyperlocal-partner` exist as interfaces only and stay disabled | `local-hub` is the only provider with a working contract today. A single pincode can be large (136118 alone lists 21 post offices, many of them villages), so the distance cap is what actually keeps trips short |
| 2 | **Who enables what** | A seller opts in; Super Admin enables the zone and lists pilot sellers. Neither alone is enough | Handlers are global (section 2); eligibility is checked by the guard |
| 3 | **Per-zone configuration** | A plugin-owned `DispatchZoneConfig` table, editable by Super Admin and audited: zone, provider, `enabled`, pincode allowlist, `maxDistanceKm`, acceptance window, max delivery attempts, `maxPinAccuracyM`. The distance check runs in the dispatch job (coordinates exist only then); a trip over the cap fails with reason `OUT_OF_RANGE`, alerts operations and offers the seller self-delivery | Per-zone numbers do not fit a single global setting |
| 4 | **Rider acceptance window** | 10 minutes. On expiry: notify seller and operations; the seller may **self-deliver** (the dispatch is cancelled and a `manual` Fulfillment is created, ADR-016 promise applies) or operations cancels and refunds (section 6, no automatic refund) | No alternate provider exists in v1, so failover is the seller or ops |
| 5 | **Handover code** | See 8.1 | |
| 6 | **Proximity check** | Each delivery carries a `coordSource`: `BUYER_PIN` (captured on the buyer's phone, section 8.4) or `GEOCODED`. The 250 m check **blocks** handover only for a `BUYER_PIN` whose reported accuracy is within `maxPinAccuracyM`; until pilot data sets that value, a pin less accurate than the 250 m radius is treated as `GEOCODED`. For `GEOCODED` the distance is recorded and **warn-only**. A blocked handover can be released by operations after confirming with the buyer; the release is audited | A geocoded address can be well over 250 m from the door, and a buyer may have placed the pin from the wrong spot; blocking must never strand a valid delivery |
| 7 | **Failed attempts** | Maximum 2 per delivery (zone setting, range 1 to 3). After that the rider returns the goods; the confirmed return is recorded as evidence and alerted to Operations/seller. **No Fulfillment transition** until ADR-011 §8 defines return, stock restoration and refund handling. | Indian courier networks commonly allow up to 3 attempts, and some return after 1 (Shiprocket support, December 2026); a same-day rider lane gets a tighter default |
| 8 | **Cancellation** | `QUEUED` (not sent): seller cancellation immediately cancels the Fulfillment (`Pending → Cancelled`) and drops the queued job. `ACCEPTED`: record `CANCEL_REQUESTED`; a job requests provider cancellation, and the worker cancels the Fulfillment only after provider acknowledgement. If the provider refuses because pickup has started, reject the seller's cancellation and let delivery continue. Serialize and make the cancellation/pickup race idempotent. After pickup, ordinary seller/buyer cancellation is blocked; a confirmed return is evidence only until ADR-011 defines its workflow. | Avoid cancelling the commercial Fulfillment before knowing whether the rider can be stopped; retries and races must converge on one outcome. |
| 9 | **Late events** | Late pickup/delivery events racing with `CANCEL_REQUESTED` are serialized with the cancellation result. Events inconsistent with the final provider outcome are recorded, quarantined and alerted; they never regress or independently cancel a Fulfillment. | One idempotent state-processing path resolves the race. |
| 10 | **Delivery fee and rider pay** | None in code. The pilot lane charges the buyer nothing and Saa9vi creates no payable. Operations runs the pilot with **2 to 3 platform-contracted local riders**, or one local fleet partner supplying them, and pays any agreed fixed daily or per-drop stipend **outside Saa9vi, in writing** (ADR-018) | Money is gated; this tests dispatch reliability without payment or tax complexity |
| 11 | **Kill switch** | `DispatchZoneConfig.enabled = false` stops new dispatches in that zone immediately. In-flight Fulfillments continue to completion | Safe rollback |
| 12 | **Pilot metrics** | Per zone and per day: dispatches, acceptance rate, time to accept, handover-code failures, failed attempts, returns, quarantined events | Decide whether to widen the zone |

#### 8.1 Handover code (OTP)

The principle: **the code is known only to the buyer and the verifier, never to the rider's app.**

1. **Generation.** Saa9vi generates a 6-digit code with a cryptographically secure generator (`crypto.randomInt(100000, 1000000)`; the upper bound is exclusive) when the Fulfillment becomes `Shipped` (pickup confirmed), not earlier. The driver service today uses `Math.random`, which is not suitable.
2. **Buyer delivery.** Shown on the buyer's Order page and sent by **email**, which avoids an SMS sender registration for the pilot. A buyer-initiated resend is rate-limited. Operations staff cannot read the code.
3. **At rest.** In a plugin-owned `DeliveryHandoverCode` record, encrypted with an application key, with expiry, attempt count and status. It is **not** a Fulfillment custom field, so it cannot leak through an API that exposes custom fields.
4. **To the verifier.** Saa9vi sends the driver service an **HMAC-SHA256** of the code with a per-delivery salt and a server-side secret, never the code. bcrypt adds nothing here: a 6-digit space is exhausted whatever the hash cost. The driver service verifies what the rider enters and **never returns the hash or the code to the rider's app**. Protection comes from the rider's app never holding it, plus the limits below. **Key custody (decided 2 Jan 2027, DEC-117):** Option A. Recomputing the HMAC when the rider enters the code means both sides hold a dedicated 32-byte pepper per environment, separate from the signing keys, in a secret manager. The byte layout, `algorithmLabel` `hmac-sha256-pepper-v1`, lock rule and retention are in the [Security review note](../implementation/DISPATCH-SECURITY-REVIEW-NOTE.md) section 0 (the owner acting as Security reviewer; no external audit). The provisioning procedure for the pepper and Legal sign-off on retention are still open.
5. **Limits.** Single use, expiry, maximum **5** wrong attempts, then a 15-minute lock; lock events are visible to operations.
6. **Result.** A correct entry produces `VERIFIED_HANDOVER` evidence with the code check as the proof and the proximity result (item 6 of the table) as a supplementary signal.
7. **Guest buyers** get the code by email only.
8. **Workflow and failure paths** (verifier sent after pickup, "verifier pending", resend, two sellers means two labelled codes, a `Delivered` event without `handoverVerified` is quarantined, reconciliation for a lost event): see [DRIVER-SERVICE-CONTRACT-AMENDMENT](../implementation/DRIVER-SERVICE-CONTRACT-AMENDMENT.md) section 3.7 *(proposed 25 Dec 2026, inside the DEC-101 direction)*.

#### 8.2 Personal data and retention

| Where | Rule | Status |
|---|---|---|
| Rider's mobile app | The buyer's phone and drop address are visible only while the delivery is between `ACCEPTED` and a terminal status, and hidden **at once on `DELIVERED` or `RETURNED`, and in any case within 15 minutes of handover**. Never in logs or error messages. Masked calling needs a telephony provider and is a later step | Decided |
| Driver service database | Raw drop coordinates, street address and buyer phone are purged or anonymised **30 days** after the delivery reaches a terminal status: long enough for disputes and failed-attempt audits, short enough to limit exposure. A scheduled task does it | Decided; Legal confirms the number (see below) |
| Saa9vi (Vendure) | Order and invoice records are kept for the statutory tax and accounting period (expected to be 6 to 8 years; Finance confirms). Coordinates are **not** part of those records: the buyer pin lives in its own purgeable record (section 8.4) and the pickup coordinates in `SellerPickupProfile` | Finance confirms the period |

Two points for Legal, not decided here: (a) the Digital Personal Data Protection Act's erase-when-purpose-is-served rule (section 8(7)) is reported to apply from 13 May 2027 ([Taxmann analysis](https://www.taxmann.com/post/blog/data-retention-erasure-dpdp-act); secondary source), and the Rules also describe a **minimum of one year's retention of processing logs**, so Legal should say whether the 30-day purge of the data fields is compatible with that for access logs; (b) the Rules' three-year inactivity retention class covers only very large e-commerce entities (2 crore users) and is not expected to apply.

#### 8.3 Driver-service contract amendment (work in its own repository)

Saa9vi cannot make these changes. They are the checklist the pilot depends on, kept deliberately small:

1. **Service-to-service dispatch API (owner direction approved, Option C, 25 Dec 2026).** Provide a dedicated route for dispatch creation and cancellation, authenticated with scoped service credentials and signed requests with timestamps. It must not require a human JWT and must never give the driver service Vendure credentials. Require `dispatchRequestId` as the idempotency key and return a durable dispatch reference. The route must call the same internal delivery-creation service as other entry points; it must not duplicate dispatch logic. Final request/response schema, credential rotation/revocation and signature replay policy remain engineering contract work. The request body is the strict v1 candidate in [the alignment page](../implementation/DISPATCH-DRIVER-CONTRACT-ALIGNMENT.md) and `CONTRACT-v1-CANDIDATE.md` section 3 of the Driver Platform *(candidate, not frozen; this paragraph replaces the earlier field list, which is retired)*: unknown fields are rejected (`.strict()`, including inside `pickup`, `drop` and `location`); `schemaVersion: 1`; `dispatchRequestId` (the idempotency key: an opaque `dr_<uuid>` generated by Saa9vi and stored, not `fulfillmentId:attempt`); prefixed opaque `saa9viFulfillmentRef` (`ful_<id>`) and `channelId` (`ch_<token>`); `saa9viZoneId` (the Saa9vi zone code, equal to the Driver Platform zone's `saa9viDispatchZoneRef`); `pincode`, `distanceKm`; for `pickup` and `drop`: `label`, E.164 `phone` (DEC-114 conversion on the Saa9vi side), a single flat `addressLine` of at most 240 characters (Saa9vi joins the address lines with `", "` and refuses a longer result with `PAYLOAD_INVALID`, never truncating), `pincode`, `location` as `{lat, lng, accuracyM?}` or `null`, and `coordSource` (`BUYER_PIN`, `GEOCODED` or `MISSING`); optional `maxDeliveryAttempts` (1 to 5; effective limit is the lower of the request and the zone), `acceptanceWindowMinutes`, `constraintsNote`, `correlationId`; and a reserved `quoteRef` (null in v1, DEC-108). **Not sent:** `orderId`, `itemCount`, `requestedAt`, `providerLane` (DEC-107). Landmark and city travel inside `addressLine`; a separate `coordAccuracyM` is not in v1 (the optional `accuracyM` inside `location` stays empty until the coordinate source is approved under the Legal gate). Coordinates stay **required** in v1 (resolved by section 8.4 or by geocoding): riders navigate by them and the proximity check needs them; if neither exists the dispatch fails in Saa9vi before any call.
2. **Trigger.** The driver service does not itself listen for `PaymentSettled`; that dispatch comes from a Vendure-side webhook mapping described in its ADR-008. Saa9vi does **not** wire that mapping. Dispatch happens only when Saa9vi creates the delivery at Fulfillment creation.
3. **Handover code.** Accept the HMAC from Saa9vi and stop generating or storing a plaintext code for Saa9vi-created deliveries; raise the attempt limit to 5; use a secure generator for any code it still creates itself; never return code or hash to the rider app.
4. **Proximity.** Apply the rule in item 6 of the table using `coordSource` and `coordAccuracyM`. Remove the `BYPASS_GEO` path rather than gating it on `NODE_ENV`, because an environment check can be mis-set.
5. **Outbound webhooks.** Use one canonical, versioned event contract across driver code, driver ADR-009 and Saa9vi. Sign each event with HMAC-SHA256 (headers `X-Key-Id`, `X-Timestamp`, `X-Signature`). The earlier signing string `timestamp + "." + raw body` is **superseded by the five-segment string** `<keyId>.<timestamp>.<method>.<path-with-canonical-query>.<sha256-hex-of-exact-raw-body>`, sent as `X-Signature: v1=<64 lowercase hex>`, **signed off by the owner acting as Security reviewer on 2 Jan 2027 (DEC-117)**; the full rules (two key pairs, rotation, scopes, replay store) are in the [Security review note](../implementation/DISPATCH-SECURITY-REVIEW-NOTE.md) section 0. The contract itself is not frozen until the remaining Stage 0 items close. Include a unique `externalEventId`, and require signatures/timestamps with no environment opt-out. The service never logs a submitted secret. Canonical names and the complete envelope remain an open contract gate; the proposed names and mappings are in [the amendment draft](../implementation/DRIVER-SERVICE-CONTRACT-AMENDMENT.md#34-event-contract).
6. **Facts only.** The driver service never accesses Vendure credentials, APIs or Fulfillment state. It reports signed delivery facts; Saa9vi verifies those facts and owns all Fulfillment transitions. This profile applies only to Saa9vi-created deliveries and requires formal acceptance as an amendment to the driver repository's ADR-012.
7. **Retention.** The 30-day purge and the 15-minute rider-app masking from section 8.2.

#### 8.4 Location capture

**Seller pickup point.** Captured in the **seller's own app or dashboard**, on the `SellerPickupProfile` screen, by an explicit "I am at my pickup point" action that reads the device's GPS (browser geolocation on the web dashboard until the mobile app exists). Stored on the profile with `source = SELLER_GPS`, reported accuracy and capture time. If the address changes the point must be captured again. If a captured point is far from where the pincode or address would place it, the profile is flagged for operations, not rejected. A video or physical **KYC check is not the capture point**: it happens once, may not be at the pickup address, and the pickup point can move. Operations may compare the point during onboarding as an extra check. **Platform view (22 Dec 2026, DEC-097):** portal operators holding `ManageSellerVerification` may inspect any provisioned Seller's pickup profile **read-only** from the Default Channel in the Dashboard (the existing `sellerPickupProfile(sellerId)` query). Operators cannot edit addresses, contact details or pickup coordinates for a seller; the point stays seller-captured. Reads are not separately audited in the first implementation; changes and coordinate capture keep their existing audit rows (field names only, never values). Geocoding the pickup address remains only as a fallback.

**Buyer drop point.** On the storefront PWA at checkout, **after an explicit tap** (never on page load, over HTTPS), with the instruction "Stand at the place where you want your order delivered, then tap". The buyer sees the point on a map and can retake it. It is optional: without it the delivery uses geocoding and the proximity check is warn-only. The point is **a convenience signal, not proof**: browser location can be wrong or spoofed, and a buyer may place it away from the delivery spot, which is why a block can be released (item 6) and why the handover code, not the pin, is the evidence.

**Storage.** `Order.shippingAddress` has no coordinate or custom-field slot (Vendure's `OrderAddress` has name, street lines, city, province, postal code, country and phone only), so the pin is stored in a plugin-owned `DeliveryDropPin` record (coordinates, `coordSource = BUYER_PIN`, accuracy, capture time), keyed by the checkout Order and carried to each split seller Order. It is purged with the other personal data (section 8.2) and is never in Shop API responses except to the buyer who owns it. This **amends** section 3, which said Vendure stores no drop coordinates: the only exception is this short-lived record.

**Consent.** A purpose notice is shown at each capture point (what is collected, why, how long); the wording is Legal's, and withdrawing consent means the buyer falls back to geocoding.

---

## Alternatives considered

- **Dispatch at `PaymentSettled`, as the driver service does today:** rejected; riders would arrive before goods are packed.
- **A new Fulfillment state "ReadyForPickup":** rejected; creating a `Pending` Fulfillment is the act, and a custom state adds a `FulfillmentProcess` to maintain for no gain.
- **Calling the provider API inside `createFulfillment`:** rejected; it blocks the seller's action and leaves a half-finished state on failure.
- **The driver service calling Vendure to transition Fulfillments:** rejected; it contradicts the driver service's own ADR-012. A Saa9vi consumer owns transitions.
- **Pickup address and phone as fields on `StockLocation`:** rejected for v1; a separate validated profile keeps `StockLocation` a stock record, holds contact data in one governed place, and removes the duplicate pincode.
- **Requiring proof of delivery for every provider:** rejected; evidence levels instead.
- **Making platform-dispatched delivery mandatory:** rejected (ADR-002).
- **Storing buyer drop coordinates on the Order:** rejected; a separate purgeable `DeliveryDropPin` record holds a buyer pin, otherwise coordinates are resolved at dispatch.
- **Capturing the seller's pickup point during the KYC check:** rejected; one-off, possibly not at the pickup address, and it goes stale. The seller captures it in their app or dashboard.
- **Sending the rider app a hash of the code, or letting the rider app see the code:** rejected; a 6-digit space is trivially guessable offline (section 8.1).
- **Blocking handover on a 250 m proximity check for geocoded addresses:** rejected; warn-only unless the coordinates came from a buyer pin.
- **Launching with couriers or a hyperlocal partner as well:** rejected for v1; no contract or API access is confirmed.

---

## Consequences

- New plugin-owned data: `SellerPickupProfile` (in `SellerMarketplacePlugin`), and `DispatchRequest`, an inbound event inbox and the Fulfillment custom fields `dispatchStatus` and `deliveryEvidence` (in the new `FulfilmentDispatchPlugin`; see [ADR-020](ADR-020-fulfilment-dispatch-plugin.md)).
- `shipFromPostalCode` changes from an entered value to a derived one (amends ADR-011 §5).
- Checkout must require a recipient phone for physical deliveries.
- The driver service contract must change (trigger, payload, and who owns state); that work is tracked in its repository.
- Plugin-owned `DeliveryHandoverCode`, `DeliveryDropPin` and `DispatchZoneConfig` records (section 8); `SellerPickupProfile` gains `source`, accuracy and capture time for its coordinates.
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
- **Handover code:** it is generated only when the Fulfillment is `Shipped`; the rider-facing API never returns it or its hash; a sixth wrong entry is refused during the lock; a code cannot be used twice or after expiry.
- **Location:** a geocoded drop never blocks a handover; a buyer pin with poor accuracy never blocks; a block can be released only by an audited operations action; a trip beyond `maxDistanceKm` fails as `OUT_OF_RANGE` without sending a rider.
- **Cancellation:** `QUEUED` seller cancellation is immediate; `ACCEPTED` becomes `CANCEL_REQUESTED` and the Fulfillment is cancelled only after provider acknowledgement. Provider refusal after pickup rejects seller cancellation. Pickup/cancel races converge through one serialized, idempotent path. A returned parcel remains evidence only until ADR-011 defines return and stock restoration.
- **Late events:** a `Picked up` event for a cancelled Fulfillment is quarantined, alerted and changes nothing.
- **Kill switch:** disabling a zone blocks new dispatches there and leaves in-flight ones running.

---

## Open gates

Closed by section 8 and the owner direction recorded 25 Dec 2026: handover-code owner, channel and limits, per-zone configuration location, minimum evidence level for reviews, failed-attempt handling and the `CANCEL_REQUESTED` cancellation sequence. The scratch-server veto proof passed on 26 Dec 2026. Still gated: formal driver-repository amendment acceptance, final API/event contract, return workflow, Legal retention confirmation, and pilot operations decisions.

| Gate | Owner | Blocks |
|---|---|---|
| **Driver Platform acceptance of *its own* ADR-001 (`saa9vi-driver-platform/docs/adr/ADR-001-boundary.md`, the facts-only boundary; not this repository's ADR-001, which is seller and Channel tenancy) and the cross-repository integration contract** in `ashishkpaul/saa9vi-driver-platform`. This supersedes the earlier ADR-012 amendment gate: `driver-micro-services` was used as read-only reference and as the target of a proposed ADR-012 profile (driver PR #1, open, never accepted); the active driver-platform repository is `saa9vi-driver-platform`. Saa9vi owner direction (Option A, 25 Dec 2026) stands: the driver platform reports facts only and never touches Vendure, and the Driver Platform's ADR-001 decision item 3 states the same boundary. The Saa9vi owner must separately confirm whether the Driver Platform's ADR-001 acceptance closes the Option A direction. This Saa9vi documentation decision does not alter the external repository. Draft: [DRIVER-SERVICE-CONTRACT-AMENDMENT](../implementation/DRIVER-SERVICE-CONTRACT-AMENDMENT.md) | Driver-repository owner / Architecture | Any code that consumes delivery events; local-hub lane |
| Finalize and implement the dedicated service-to-service dispatch API contract: scoped credentials, signed timestamped requests, create/cancel scopes, `dispatchRequestId` idempotency and durable dispatch reference | Engineering | Dispatch job |
| Agree and publish one canonical, versioned event envelope and event-name mapping across driver code, its ADR-009 and Saa9vi | Driver / Saa9vi Engineering | Inbox mapping |
| ~~Veto spike on a scratch server with the installed Vendure~~ **Done 26 Dec 2026**: the rules under section 4 item 4 held on 3.9.0, including that `Created → Pending` is allowed and both `Cancelled` moves are refused for people (results: amendment draft §4) | Engineering | Closed |
| Geocoding provider and terms. Now a fallback (no buyer pin, no seller GPS) rather than the main source; the provider's storage terms must allow the handling in section 8.2 | Engineering / Legal | Local-hub lane for buyers without a pin |
| Delivering the driver-service amendment (section 8.3) in its own repository | Engineering | Local-hub lane |
| Define the return workflow in ADR-011 §8, including decision authority, stock restoration and refund handling; until then `RETURNED` is evidence only | Product / Operations / Finance | Any automated return transition |
| Legal confirmation of: the 30-day purge, its interplay with the one-year processing-log minimum, the location-capture consent wording (section 8.4), and Finance's statutory retention period for order records | Legal / Finance | Pilot go-live |
| Final pilot pincode allowlist (candidate 136118), pilot sellers, and which riders or fleet partner | Operations | Pilot go-live |
| Provider availability and commercial terms for any provider beyond `local-hub` (Rapido or other hyperlocal operators; courier aggregators); no public Rapido parcel API was found | Product / Operations | Each added provider |
| Whether masked calling is required before widening the pilot | Legal / Engineering | Widening beyond the pilot |
| Money, tax and labour questions | See ADR-018 and its [sign-off pack](../governance/ADR-018-SIGNOFF-PACK.md) | Any charge or payout |

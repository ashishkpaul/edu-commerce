# ADR-024 — Saa9vi Shipping Strategy and Provider Boundaries

**Status:** Accepted as a strategy direction; provider selection, commercial terms and implementation remain gated  
**Date:** 25 December 2026  
**Owners:** Product / Architecture / Operations  
**Releases:** Phased; local delivery pilot first  
**Amended:** 31 December 2026 (DEC-107, lane versus partner); 1 January 2027 (DEC-113, delivery workflows and automated dispatch; proposed until the owner merges it)  
**Amends:** ADR-016 §2, §8 and Consequences (provider serviceability and courier promise boundary)  
**Related:** ADR-002 (zero commission), ADR-011 (physical goods), ADR-017 (dispatch integration), ADR-018 (delivery fees and settlement), ADR-020 (Vendure plugin ownership)

---

## 1. Context

Saa9vi needs a shipping capability for marketplace sellers across local, nearby, inter-city, national and eventually international destinations. A single delivery operating model is not suitable for all distances or service areas.

The existing local-hub dispatch work is designed for a tightly controlled local pilot, not a national courier strategy. ADR-016's pincode zones estimate delivery windows; they do not prove that a rider, fleet partner or carrier serves a destination.

The long-term product direction is **Saa9vi Shipping**: an orchestration capability that makes suitable delivery options available to Saa9vi sellers while preserving the marketplace's zero-commission model. It coordinates different providers without requiring Saa9vi to operate every vehicle or employ every rider.

## 2. Decision

Adopt a phased, multi-provider strategy with three delivery channels:

1. **Saa9vi Direct Delivery Network — local and nearby.** Saa9vi may operate or directly contract local riders for selected service areas. The first local-hub pilot belongs to this channel.
2. **Local Fleet Partners — local and nearby.** Saa9vi may onboard local fleet operators where direct capacity is insufficient or a partner is operationally better suited. Partner coverage must be explicitly configured and verified.
3. **Courier Provider Integrations — inter-city, national and international.** Saa9vi may contract directly with courier companies for India-wide/inter-city services and integrate shipping aggregators to access multiple carriers. International access is initially expected through aggregators or suitable provider contracts; international direct contracts are deferred.

*(Amended 1 Jan 2027, DEC-113.)* Channels 1 and 2 share one operating model. Both run through the Driver Platform as the **local lane**: the riders belong to a fleet partner, which is either a Saa9vi-owned fleet company (DEC-107) or an external fleet partner. The two differ in who the partner is, not in how Saa9vi sends work. Channel 3 is a separate lane reached through courier adapters (section 3.3).

These channels are coordinated under **Saa9vi Shipping**. This is not a commitment to launch every channel at once, nor approval of any provider, rate card, contract, fee or payout.

## 3. System responsibilities

| System | Owns | Does not own |
|---|---|---|
| **Vendure / Saa9vi commerce** | Seller and Channel context; checkout shipping methods; orders, payments, refunds, commercial Fulfillments and commercial reporting | Rider dispatch execution, carrier fleet operations or provider-owned delivery records |
| **Saa9vi Shipping orchestration** | Provider/service-area configuration; serviceability checks; rate and promise lookup; provider selection; shipment booking requests; tracking aggregation; reconciliation and operational visibility | Marketplace order/payment ownership or independent authority to change Vendure Fulfillment state |
| **Independent Driver Platform** | Local driver and fleet operations; driver identity/approval; availability and location; local dispatch; delivery lifecycle and evidence; local operational history | Vendure credentials/API access, seller commercial state, payment/refund decisions or Fulfillment transitions |
| **Courier providers / aggregators** | Their carrier network, shipment execution, carrier tracking events, carrier serviceability and provider-specific commercial terms | Saa9vi seller/order ownership or Saa9vi Fulfillment state |

### 3.1 Vendure remains the commercial source of truth

Vendure remains authoritative for Orders, Sellers/Channels, payments, refunds, shipping policy, Fulfillment state and commercial reporting.

A provider booking or tracking status is an operational fact. Saa9vi validates that fact and decides whether and how it maps to a Vendure Fulfillment transition under ADR-017. No external provider or Driver Platform may write directly to Vendure's database or independently transition a Fulfillment.

### 3.2 Driver Platform boundary

The Driver Platform is an independent, multi-marketplace local delivery-operations platform. For Saa9vi it serves the local-hub/direct-network and, where agreed, local fleet-partner lanes. It is not the national courier integration layer.

*(Amended 31 Dec 2026, DEC-107, documentation only: Saa9vi Shipping picks the **lane or provider type** and sends one request per delivery; within the local lane the Driver Platform picks the fleet partner and driver. Drivers Saa9vi itself hires belong to a Saa9vi-owned fleet partner. See [the contract alignment](../implementation/DISPATCH-DRIVER-CONTRACT-ALIGNMENT.md).)*

The Driver Platform reports authenticated, versioned delivery facts. Saa9vi independently verifies those events and owns all Vendure Fulfillment transitions. Driver identity and operational data remain within the Driver Platform's access and marketplace-isolation rules.

### 3.3 Courier adapter boundary

National/inter-city and international carrier integrations use provider-specific adapters behind Saa9vi Shipping. An adapter may connect directly to a contracted courier or through an aggregator. Carrier booking, labels, tracking, cancellation and serviceability differences are normalized at the Saa9vi integration boundary.

These adapters do not turn the Driver Platform into a courier aggregator and do not give a carrier authority over Vendure Fulfillment state.

### 3.4 Delivery workflows (DEC-113)

A **lane** says who carries the parcel. A **workflow** says what physical journey the parcel takes. Every workflow is a separate design; a pincode boundary is not a reason to route a parcel through a hub.

| Workflow | Journey | Owner | Status |
|---|---|---|---|
| **Direct local delivery** | Seller, then one rider, then buyer (single leg, within the 7 km cap) | Saa9vi Shipping sends the request; the Driver Platform runs it | **v1, the only workflow in scope.** The provider code is `local-hub`; that code is historical and means this direct lane |
| **Two-leg local hub** | Seller, pickup rider, fleet hub (check-in, check-out), delivery rider, buyer | Driver Platform, with a multi-leg custody model it does not have today | Future. Needs its own ADR and a new lane code. Not designed here |
| **National and courier shipping** | Seller, courier pickup, carrier sorting network, destination network, buyer | Saa9vi Shipping through courier adapters (section 3.3) | Future, gated by ADR-024 phase 3 |

### 3.5 Direct local delivery, end to end (v1)

| Step | What happens | Who | If it goes wrong |
|---|---|---|---|
| 1. Fulfil | The seller creates a Fulfillment on the paid seller Order with the `local-hub` handler. The guard allows it only if dispatch is switched on, the Order was placed with a ShippingMethod mapped to `local-hub`, the seller opted in and the operator approved, the zone is enabled, the pickup point and the buyer's pincode and coordinates are known, and the distance is within the cap (7 km and the zone limit). This is when a dispatch request is created, not when the Order is placed | Vendure / Saa9vi Shipping | The guard refuses with a named reason. The seller uses the manual handler instead |
| 2. Queue | The Fulfillment and its dispatch request (`QUEUED`) are created together. The seller can still cancel while the request is `QUEUED` | Saa9vi Shipping | Creation fails as a whole; no Fulfillment exists without its request |
| 3. Hand off | A worker sends one signed request per delivery to the Driver Platform. A durable receipt sets `dispatchStatus = ACCEPTED` (DEC-106). The buyer pays nothing in the pilot | Saa9vi Shipping | Retries up to the approved limit, then `FAILED` and the seller is told; the seller falls back to the manual handler |
| 4. Select | The Driver Platform's dispatch process offers the delivery to eligible drivers of eligible fleet partners, and one driver accepts. A fleet partner manages its drivers, service areas, capacity and exceptions in its dashboard; it does not assign deliveries one by one | Driver Platform | Nobody accepts in time or no eligible rider exists: the Driver Platform reports failure and Saa9vi records `FAILED` (ADR-017 section 6). It does not count against the seller |
| 5. Deliver | The rider collects the parcel, proves pickup and handover, and delivers. The Driver Platform sends signed, versioned events | Driver Platform | Failed attempts follow the limit in DEC-110; a refused cancel after pickup lets delivery continue (ADR-017 section 8 item 8) |
| 6. Confirm | Saa9vi verifies each event and decides the Vendure Fulfillment transition. No provider event changes a Fulfillment by itself | Saa9vi Shipping | Uncertain or conflicting events are quarantined and reconciled, never assumed |

### 3.6 Automated dispatch: target state and the gap today (DEC-113)

Step 4 must be automatic to work in practice. Required behaviour:

1. Offers start by themselves when a delivery is received; no operator clicks.
2. The Driver Platform selects among eligible partners and drivers by an approved policy, and reassigns when an offer expires.
3. Driver availability comes from one shared presence source that treats an unknown driver as unavailable and excludes a busy one.
4. When nobody accepts, the Driver Platform fails the delivery visibly and raises it to Operations.

Where `saa9vi-driver-platform` stands (read at `99681ef`, 1 Jan 2027): creating a delivery leaves it `QUEUED`; offers start only when an operations administrator triggers them; the offer goes to every eligible driver with no ranking and no use of a partner's `dailyCapacity`; offers expire after a fixed ten minutes; and when no rider is eligible the delivery fails with `NO_ELIGIBLE_RIDER` and a failure event. That may support a supervised single-partner pilot, where Operations starts each offer, but it is not the target state. Until the four behaviours above exist, the pilot is run in that supervised mode and the mode is named in the pilot approval.

A large fleet partner that needs its own API or app instead of the rider application would be served by an adapter inside the Driver Platform. That is not designed here and changes nothing for Saa9vi, which still sends one request per delivery.

## 4. Serviceability and delivery promises

Serviceability is provider-specific and must be checked independently of the delivery estimate.

- ADR-016's SAME_PINCODE, SAME_DISTRICT, SAME_STATE and OTHER_STATE values are **delivery-estimation categories**, not provider coverage zones.
- The local-hub pilot remains restricted to its explicit operational pincode allowlist, distance cap, seller opt-in and Operations enablement under ADR-017.
- A local fleet partner or courier provider must supply or confirm its own service area and serviceability rules before being offered at checkout.
- A delivery promise may use seller-configured estimates or a provider's estimate, but it must be labelled estimated and must not imply guaranteed coverage or availability.
- If serviceability cannot be confirmed, that provider option must not be offered as available.

ADR-016 remains the owner of the delivery-promise calculation and stored promise. This ADR defines the provider landscape, not a replacement promise algorithm.

## 5. Commercial and marketplace boundaries

This strategy does not change Saa9vi's zero-commission marketplace decision in ADR-002.

This ADR does **not** decide:
- whether a buyer pays a delivery fee, or who receives it;
- whether Saa9vi absorbs, passes through or separately charges carrier fees;
- seller netting, invoicing, GST treatment or seller-of-record;
- rider/fleet-partner payouts or employment/contractor classification;
- insurance, KYC, TDS, refunds, claims or commercial liability;
- courier/aggregator pricing, minimum volumes, credit terms or reconciliation terms.

ADR-018 remains the authority for platform delivery fees and rider/partner settlement and remains Proposed pending Finance/Legal approval. Provider contracts and rate cards require their own Product, Operations, Finance and Legal review. No delivery fee, payable, commission or settlement behavior may be implemented solely on the basis of this strategy ADR.

## 6. Architecture and implementation approach

Start with a modular orchestration capability in the existing Saa9vi application and its FulfilmentDispatchPlugin boundary. Do not create a separate Saa9vi Shipping microservice merely to establish the strategy.

- Keep the provider interface and common booking/tracking workflow in the Saa9vi dispatch integration boundary.
- Keep the independent Driver Platform integration as one local-delivery adapter.
- Add courier/aggregator adapters independently as provider contracts become available.
- Keep provider credentials scoped, separately managed and auditable.
- Normalize provider events into a versioned inbox; validate signatures, timestamps, idempotency and delivery references before processing.
- Keep provider-specific payloads and secrets out of storefront APIs and ordinary logs.
- Keep dispatch jobs durable and retryable; reconcile uncertain bookings and cancellation outcomes instead of assuming a timeout means failure.
- Keep Vendure Fulfillment transitions in the Saa9vi worker path defined by ADR-017.

A separate orchestration service may be considered later only if measured deployment, scaling, security or team-ownership needs justify that boundary.

## 7. Rollout

| Phase | Scope | Gate to proceed |
|---|---|---|
| 1. Local pilot | Direct local delivery (section 3.4) using the local-hub lane, one named fleet partner; optional manual fallback; explicit pincode allowlist. Supervised offers are acceptable only if the pilot approval says so (section 3.6) | ADR-017 gates, Driver Platform contract acceptance, scratch-server transition proof, Legal/Operations pilot approval |
| 2. Local capacity expansion | Add selected local fleet partners and additional service areas | Automated dispatch (section 3.6) with an approved partner selection policy (ranking and capacity), partner due diligence, service-area verification, operational SLA, insurance and commercial/legal approval |
| 3. India national/inter-city | Add negotiated direct courier contracts and/or aggregator adapters | Provider API and serviceability validation, commercial terms, rate/reconciliation model, Finance/Legal approval |
| 4. International | Add aggregator or suitable carrier access for selected international lanes | Country-specific serviceability, customs/tax, prohibited-goods, returns, insurance and legal/commercial review |

Phases may overlap in discovery, but implementation and seller-facing availability require their own gates. No phase is automatically authorized by completion of the previous phase.

## 8. Consequences

- Saa9vi can select the delivery model appropriate to each shipment rather than forcing all shipments through a local fleet.
- The first operational scope remains small and measurable; national and international delivery do not block the local pilot.
- Driver Platform and courier integrations have clear, separate responsibilities.
- Saa9vi Shipping can evolve as an orchestration capability without prematurely creating a separate microservice.
- Provider coverage, delivery estimates, provider booking status and Vendure Fulfillment state remain distinct concepts.
- Commercial delivery charges and payouts remain blocked until ADR-018 and the relevant contracts are approved.

## 9. Open gates

| Gate | Owner |
|---|---|
| Select initial direct-delivery operating model, local riders and pilot service area | Product / Operations |
| Decide which local fleet partners to onboard and their operating/insurance requirements | Operations / Legal |
| Confirm driver-platform ADR-001 (`saa9vi-driver-platform`, the active driver-platform repository; this replaces the earlier ADR-012 profile gate raised against the reference repository `driver-micro-services`) and complete the cross-repository API/event contract | Engineering / Driver Platform owner |
| Finalize provider serviceability, booking, cancellation, tracking and reconciliation contracts | Engineering / Operations |
| Build automated dispatch in the Driver Platform (auto-start offers, selection policy, reassignment, shared presence, escalation) before scaling past one supervised partner | Engineering / Driver Platform owner |
| Approve a partner selection policy (ranking and capacity) before a second partner serves the same pincode | Product / Operations |
| Decide whether the pilot runs with supervised offers, and name that mode in the pilot approval | Operations |
| Design the two-leg local hub workflow in its own ADR, with a lane code that is not `local-hub`, if it is ever needed | Product / Architecture |
| Select national courier providers or aggregator(s), after commercial/API evaluation | Product / Operations |
| Define delivery-fee, seller invoicing, GST, rider/partner payout and liability rules | Finance / Legal (ADR-018) |
| Define international launch countries, customs, returns and restricted-goods rules | Product / Legal / Operations |

---

## Validation

- ADR-016 is explicit that estimate zones are not operational service coverage.
- ADR-017's local-hub pilot remains limited to its explicit pincode allowlist and local-hub/manual.
- The Driver Platform has no Vendure credentials, direct database access or Fulfillment-transition authority.
- Courier/aggregator adapters are separate from the Driver Platform.
- ADR-018 remains the authority for delivery fees and settlement; this ADR does not approve commercial changes.
- No provider is treated as available until its API, coverage and commercial terms are verified.
- Direct single-leg delivery is the only local workflow in scope; two-leg hub and courier workflows are separate, gated designs (DEC-113).

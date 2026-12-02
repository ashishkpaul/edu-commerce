# Saa9vi Education System — Unified Architecture Baseline

**Version:** 1.0  
**Date:** 2 December 2026  
**Status:** Accepted architecture direction; implementation and release gates remain tracked separately.  
**Supersedes:** None by itself. Historical ADR supersession is governed by `../governance/DECISION-REGISTER.md`.

## 1. Purpose and product boundary

Saa9vi is a multi-seller education services marketplace with live-learning capabilities. Vendure provides commerce, native seller/channel identity, administrators, roles, orders, payments, fulfillment, GraphQL APIs, events and background processing. Saa9vi extensions support seller onboarding and verification, prepaid/postpaid service workflows, buyer engagement, Razorpay integrations and BigBlueButton operations.

Saa9vi is **not an LMS**. It does not provide course authoring, lesson sequencing, quizzes, assignments, gradebooks or learner progress tracking. A Vendure Product represents a seller's education service or downloadable digital resource. A live meeting is delivered by BigBlueButton (BBB), not by an LMS course subsystem.

### Commercial principles

1. Seller registration is free.
2. Marketplace participation and listing are free.
3. Saa9vi takes zero commission on seller-to-buyer transactions.
4. Prepaid buyer-to-seller payments go to the seller's Razorpay merchant account.
5. Postpaid buyer-seller payment is agreed and settled outside Saa9vi.
6. Saa9vi may sell its own optional BBB infrastructure capacity (for example, fixed-term room grants) to sellers using Saa9vi's own merchant account.
7. There is no mandatory recurring Channel subscription or TenantSubscription domain in this baseline.

## 2. Core invariants

| ID | Invariant |
|---|---|
| ARCH-001 | One native Vendure Seller maps to one seller Channel for the initial Saa9vi marketplace model. |
| ARCH-002 | The seller Channel is the authoritative seller boundary. Do not add a parallel Tenant entity, TenantPlugin, `tenantId` or tenant-membership directory. |
| ARCH-003 | Native Vendure Administrator and Channel-scoped Role primitives govern seller administrators and moderator access where Admin API access is appropriate. |
| ARCH-004 | `ChannelAware` integration alone is not authorization or complete isolation. Every seller-owned query/mutation must enforce an authoritative Channel ownership relation and explicit permission checks. |
| ARCH-005 | Seller and platform Razorpay merchant credentials are strictly separated. |
| ARCH-006 | Prepaid commerce uses Vendure Order/Payment and the seller's Razorpay merchant. |
| ARCH-007 | A postpaid enquiry does not create a Vendure Order, Payment or Fulfillment merely because the buyer is interested. |
| ARCH-008 | Checkout is single-seller per Order in the initial release. Mixed-seller carts are rejected. |
| ARCH-009 | `ServiceEnquiry` is the single canonical postpaid enquiry entity. |
| ARCH-010 | Meeting terminology distinguishes Moderator/Trainer from Attendee in API, UI, storage and reports. |
| ARCH-011 | Trainer preview is moderator-only and does not consume free 1:1 allowance. |
| ARCH-012 | Each seller Channel receives a shared 180-minute free 1:1 allowance per calendar month (`Asia/Kolkata` boundary; timestamps stored UTC). |
| ARCH-013 | Free 1:1 allowance is consumed only while an attendee is connected, subject to documented sampling precision and bounded enforcement tolerance. |
| ARCH-014 | Usage facts and attendance observations are append-only; corrections are separate audited adjustments. |
| ARCH-015 | Persistent group-room capacity is represented by explicit `BbbRoomGrant` entitlements, not a recurring tenant subscription. |
| ARCH-016 | A BBB meeting is pinned to the BBB server on which it was created; active meetings are not transparently migrated between servers. |
| ARCH-017 | Recording is disabled for a meeting if a minor or recording-ineligible/unknown-age attendee participates. |
| ARCH-018 | No recording is exposed through an unrestricted public BBB URL; playback must be protected by Saa9vi authorization. |
| ARCH-019 | No private BBB entities, meeting tokens, server secrets or raw join URLs are exposed through broad public Shop API responses. |
| ARCH-020 | Release completion requires test, migration, security and operational evidence, not merely code or PR completion. |

## 3. Vendure tenancy and Channel isolation

### 3.1 Native model

- `Seller` represents the seller/business.
- `Channel` is the seller's Saa9vi commerce and operational boundary.
- `Administrator` represents a person with Admin API access.
- `Role` defines permissions and is scoped to one or more Channels.
- `Customer` represents a marketplace buyer where a customer account is appropriate.
- Attendee access may be guest/invitation-based; it does not require a paid Saa9vi account or Admin API identity.

A one-Seller/one-Channel relationship is a Saa9vi project invariant. It is not a new Tenant abstraction.

### 3.2 Qualified ChannelAware rule

Vendure's `ChannelAware` is a data association mechanism, not a complete security boundary. The Default Channel is a privileged marketplace context and can span entities associated with multiple seller Channels. Therefore every seller-owned custom entity must satisfy all applicable controls:

1. Implement `ChannelAware` where required for Vendure integration.
2. Maintain an authoritative owner Channel relationship directly or through an immutable parent relation.
3. Derive the active Channel from `RequestContext` for seller-facing operations.
4. Filter reads, nested relations, updates, deletes, exports and background operations against the authoritative owner Channel.
5. Enforce custom `@Allow()` permissions in every Admin API resolver/service boundary.
6. Do not trust a client-supplied Channel ID as proof of ownership.
7. Test access from the Default Channel context and across two or more seller Channels.
8. Keep private BBB entities out of public Shop API unless a specific public projection is explicitly designed.

Do not blindly call `ChannelService.assignToCurrentChannel()` and assume that the resulting channel relation makes the record private. Verify the Channel relation behavior and query paths for the exact Vendure version in the lockfile. Customer-to-Channel assignment is a separate policy: a `CustomerChannelAssignmentStrategy` that returns `false` controls automatic membership assignment only; it does not deny API access or replace resolver-level buyer-field privacy. Keep marketplace buyer identity and seller-specific data visibility separately tested.

### 3.3 Seller provisioning

Public self-registration, if enabled, must provision native Vendure entities transactionally:

1. Seller.
2. Unique seller Channel associated with that Seller.
3. Channel-scoped seller-owner Role containing only approved seller permissions.
4. First Administrator assigned to that Role.
5. Seller lifecycle/verification state and audit record.

Adapt the Vendure multi-vendor registration example, but omit physical `ShippingMethod` and `StockLocation` creation unless a service workflow demonstrably requires them. A separate TenantPlugin is not required. A focused provisioning workflow is still required if sellers self-register; native entities do not create themselves.

Verify the exact behavior of `ChannelService.create()` for the pinned version, including automatic assignment of built-in roles, before adding any manual duplicate assignments.

### 3.4 Seller lifecycle

Suggested lifecycle:

`PENDING_CONTACT_VERIFICATION -> CONTACT_VERIFIED -> PENDING_REVIEW (when required) -> ACTIVE`

Additional states: `SUSPENDED`, `REJECTED`.

Separate seller approval from payment capability readiness:

- `testIntegrationVerified`: seller Razorpay Test integration passed.
- `liveCredentialsConfigured`: Live credentials are configured.
- `livePaymentsEnabled`: seller is approved and capable of accepting Live payments after required checks.

A test-mode webhook does not prove KYC or live payment settlement readiness. Seller status is checked server-side in listing publication, prepaid payment eligibility, enquiry submission and BBB operations. Do not implement verification by mutating broad Role permission arrays; use stable Roles plus policy checks and audited lifecycle transitions.

## 4. Four-plugin architecture

```text
Vendure Core
 Seller · Channel · Administrator · Role · Customer · Product
 Order · Payment · Fulfillment · EventBus · JobQueue · Scheduler
        │
        ├── SellerMarketplacePlugin
        │     seller provisioning/verification
        │     listings, single-seller checkout validation
        │     ServiceEnquiry and completion-report workflow
        │
        ├── RazorpayCommercePlugin
        │     seller Razorpay PaymentMethodHandler
        │     platform Razorpay PaymentMethodHandler
        │     secret configuration, webhook inbox, reconciliation
        │
        ├── BuyerEngagementPlugin
        │     private favorites
        │     prepaid-completion reviews
        │     postpaid buyer-confirmed reviews and moderation
        │
        └── BigBlueButtonPlugin
              preview and free 1:1
              persistent rooms, grants, room types
              sessions, meetings, moderators, attendees
              servers/pools, attendance, recordings, room assets
              operations APIs and reconciliation
```

### 4.1 Ownership and dependency rules

| Plugin | Owns | Does not own |
|---|---|---|
| `SellerMarketplacePlugin` | Seller provisioning/verification workflow, service listings, single-seller cart validation, `ServiceEnquiry` and completion reporting | Tenant entity, payment secrets, review tables, BBB meeting lifecycle |
| `RazorpayCommercePlugin` | Seller/platform payment handlers, encrypted credential handling, webhook inbox, payment reconciliation, platform infrastructure Order initiation | Seller identity, review eligibility or direct table writes to BBB |
| `BuyerEngagementPlugin` | Favorites, review eligibility, review moderation and buyer-facing review state | Seller enquiry source of truth or payment verification for external postpaid settlement |
| `BigBlueButtonPlugin` | BBB resources, server pool, rooms, grants, meetings, attendance, recordings, assets, operational APIs | Tenant identity, seller customer payments, recurring seller subscription |

Dependencies are acyclic. Plugins communicate through explicit DTOs/domain events and public application services. A plugin must not directly write another plugin's tables.

Suggested contracts:

- `SellerMarketplacePlugin -> BuyerEngagementPlugin`: `ServiceEnquiryCreatedEvent`, `ServiceEnquiryCompletionReportedEvent`, `ServiceEnquiryBuyerConfirmedEvent`, `ServiceEnquiryBuyerDisputedEvent`.
- `RazorpayCommercePlugin -> BigBlueButtonPlugin`: verified platform payment/grant events, consumed idempotently by the grant provisioner.
- `BigBlueButtonPlugin -> other consumers`: meeting completion and permitted usage/attendance events with stable IDs and schema versions.

## 5. Service commerce model

### 5.1 Listing classifications

- `PREPAID_SERVICE`: real Vendure checkout before delivery.
- `POSTPAID_SERVICE`: enquiry first; direct settlement between seller and buyer outside Saa9vi.
- `DIGITAL_DOWNLOAD`: downloadable resource delivered through a digital fulfillment flow.
- `LIVE_SESSION`: delivery method; can be prepaid or postpaid and is not itself a payment model.

Digital downloads are distinct from live meetings. Neither requires Saa9vi to implement an LMS.

### 5.2 Prepaid flow

1. Buyer discovers a listing in the marketplace/default Channel.
2. Buyer starts a fresh cart/Order in the seller's Channel context.
3. The Order contains products from only one seller Channel.
4. A seller-Channel PaymentMethod uses `RazorpaySellerPaymentHandler`.
5. The handler resolves seller credentials from the trusted Order Channel/PaymentMethod, never browser input.
6. Razorpay payment is verified; webhook events are persisted and processed idempotently.
7. Vendure Payment is settled according to the supported handler lifecycle.
8. Service fulfillment/booking is created after successful payment; actual service completion is recorded separately from meeting scheduling/meeting end.
9. Saa9vi commission is 0%.

### 5.3 Single-seller checkout

Mixed-seller Orders are rejected in the initial release. Use `OrderInterceptor` to validate add/adjust/remove order-line operations, and add order-process/payment-boundary validation because the interceptor is not a universal Order lifecycle guard. E2E tests must cover all relevant Shop API and service mutation paths.

Do not adopt the Vendure example's aggregate multi-vendor order split/connected-payment flow for initial Saa9vi checkout. It does not solve independent seller merchant payments, partial payment failures or multiple settlement reconciliation.

### 5.4 Postpaid flow

A buyer submits a `ServiceEnquiry`, which is persisted before notification. The server derives seller Channel from the Product/listing; the browser cannot select notification recipient or seller Channel.

Canonical entity: `ServiceEnquiry`.

Suggested states:

`NEW -> ACKNOWLEDGED -> CONTACTED -> CONVERTED | CLOSED`

For Release 1.1 buyer-confirmed completion extension:

`CONTACTED -> COMPLETION_REPORTED -> BUYER_CONFIRMED | BUYER_DISPUTED -> REVIEW_ELIGIBLE | UNDER_REVIEW -> REVIEW_SUBMITTED`

`CONVERTED` and buyer confirmation do not mean Saa9vi verified external payment. Postpaid enquiry creates no Order, Payment or Fulfillment.

Postpaid listing pricing modes: `FROM`, `INDICATIVE`, `ON_REQUEST`. Display an explicit notice that seller and buyer agree and settle payment outside Saa9vi; Saa9vi does not collect or verify that payment.

## 6. Razorpay and platform infrastructure purchases

### 6.1 Merchant separation

| Flow | Merchant | Vendure representation |
|---|---|---|
| Buyer prepays seller for service | Seller's Razorpay account | Seller Channel Order and Payment |
| Buyer enquires about postpaid service | No Saa9vi merchant transaction | `ServiceEnquiry` only |
| Seller buys optional BBB room capacity | Saa9vi Razorpay account | Platform-owned Channel Order and Payment, then `BbbRoomGrant` |

### 6.2 Seller credentials and webhooks

- Prefer `secret: true` configurable-operation arguments for per-Channel PaymentMethod configuration where the pinned Vendure version and permissions support the required seller write-only experience.
- Otherwise use private Channel custom fields protected by a dedicated permission and password-style input; prove encryption, redaction, audit and Shop API non-exposure.
- Test `ReadSecret` behavior and encrypted key backup/restore. Do not assume encryption keys are portable; plan key restore and rotation limits explicitly.
- Route seller webhook candidate selection using an opaque Channel token; token is a selector, never authentication.
- Verify Razorpay signature against raw request body using the Channel's configured webhook secret.
- Persist inbox events before asynchronous processing. Handle duplicates, retries, out-of-order events and provider reconciliation.

### 6.3 Platform room-grant purchase — Option B

Selected design, conditional on technical spike:

1. Channel Administrator invokes a custom Admin API purchase initiation.
2. Backend derives the seller Channel from `RequestContext`.
3. Backend maps that Channel to a platform billing Customer, via a narrow `SellerBillingProfile` mapping if required.
4. Platform Channel Order and PaymentMethod execute under platform Channel context.
5. Saa9vi Razorpay merchant collects payment.
6. Verified payment event triggers idempotent `BbbRoomGrant` provisioning.

The spike must prove platform Customer association, Order/PaymentMethod Channel context, no Channel spoofing, no cross-seller billing data exposure, and duplicate/replay safety. Do not build the purchase UI until it passes.

## 7. Buyer engagement

- Favorites are private buyer bookmarks; favoriting does not notify a seller or create an enquiry.
- Prepaid reviews are available only after verifiable completed service/fulfillment.
- Postpaid review eligibility requires seller-reported completion and buyer confirmation through a single-use, expiring token sent to the original enquiry contact.
- A postpaid review must be labelled **“Buyer-confirmed service completion — payment not verified by Saa9vi”**. Never label it Verified Purchase or verified payment.
- Disputes remain in portal review and do not create review eligibility until resolved.
- One enquiry creates at most one review eligibility; token and review actions are idempotent and audited.

## 8. BBB access, room and meeting model

### 8.1 Vocabulary

- **Moderator/Trainer:** conducts and controls a meeting.
- **Attendee:** joins a meeting to participate/observe.

Use these terms explicitly in API contracts, database enums, Dashboard labels, logs and reports. Do not use a generic meeting participant label where it obscures role.

### 8.2 Release 1.0 access

**Trainer Preview:** free, moderator-only, no attendees, proposed 30-minute wall-clock limit, one running per Channel, `record=false`, separate from free allowance.

**Free One-to-One:** 180 attendee-connected minutes per calendar month per seller Channel, shared across all moderators; one moderator + one attendee; initially one running free 1:1 per Channel; unused minutes do not roll over; monthly boundary uses `Asia/Kolkata`; timestamps UTC.

The allowance meter begins only while an attendee is connected. Polling `getMeetingInfo` observes snapshots, not a perfect event stream; use documented sampling precision, conservative rounding and bounded enforcement tolerance. A short transaction creates a durable active reservation; never hold a database row lock for the full meeting lifetime. BBB `create.duration` begins at meeting creation, so safety duration must include remaining attendee allowance + join grace + poll interval + termination buffer. End must be confirmed, not inferred from an accepted request.

### 8.3 Release 1.1 rooms/grants

- Persistent `BbbRoom` is a reusable logical classroom; `BbbScheduledSession` is a planned occurrence; `BbbMeeting` is one BBB runtime execution.
- One active `BbbRoomGrant` allocates one persistent room slot; fixed-term and prepaid, non-auto-renewing. Proposed term: 30 days from successful payment settlement, subject to product/finance/legal approval.
- Five active persistent rooms per Channel is the initial ceiling, not a lifetime grant purchase limit. Temporary preview/free 1:1 instances do not count as persistent rooms.
- Room state: `DRAFT -> ACTIVE -> SUSPENDED -> ACTIVE` or `ARCHIVED`; expiry blocks new meetings but does not silently delete room history.
- Group capacity proposal: <=100 attendees and <=5 moderators per meeting, total BBB `maxParticipants=105` as backstop. Load testing and deployed BBB role-count behavior must approve the production cap.
- A meeting is pinned to one server; no live migration.

### 8.4 Server pools

`BbbServerPool`, `BbbServer` and `BbbServerPoolMember` support health-aware capacity selection, drain and maintenance states, per-server capacity, placement reasons and meeting affinity. Existing meetings remain on their original server. An ambiguous create timeout must query the original server before any retry elsewhere; never create duplicate meetings.

### 8.5 Recordings

- Recording is opt-in and policy-controlled.
- If a minor or recording-ineligible/unknown-age attendee participates, the whole meeting must have `record=false`; do not merely exclude that attendee from recording.
- Consent evidence is captured before meeting creation; BBB notifications do not replace Saa9vi consent evidence.
- Recording-ready callback JWT must be verified with HS256 using the shared secret for the server that created the meeting, then confirmed through `getRecordings`.
- Published BBB recordings are not assumed private. Protected playback authorization is required; never expose raw public BBB links.
- Proposed retention: 30 days, subject to legal/product approval; unpublish then delete and verify.

### 8.6 Release 1.2 administration and assets

- Private `BbbRoomAsset` storage, PDF-first allowlist, MIME/size checks, malware scan, hash, short-lived BBB fetch URLs and optional attendee download authorization.
- Portal manages servers, pools, room types, global settings, running meetings, callback/reconciliation/recording incidents and audit.
- Seller Channel Administrator manages own rooms, moderators/members, files, sessions, attendance and permitted recording views.
- Restricted Trainer sees assigned rooms/sessions and teaching actions only.
- Attendee sees a join-only experience.

## 9. Roles and permissions

| Role | Scope |
|---|---|
| `SuperAdmin` | Break-glass platform authority only; not routine portal operations/support. |
| Portal Operations Administrator | Platform-wide BBB operations via explicit custom permissions. |
| Portal Support | Read-only/authorized diagnostic access, audited. |
| Seller Channel Administrator | Own seller Channel only. |
| Restricted Trainer | Assigned rooms/sessions, narrow Channel-scoped capabilities. |
| Attendee | Single meeting admission token; no Admin API privileges. |

Vendure unions permissions from all Roles assigned to an Administrator. Tests must assert the effective unioned set, not just the intended trainer Role. A trainer's room membership/assignment is an additional resource-level restriction; a Role alone does not grant access to every room.

Every Admin API resolver/service validates explicit permission and resource Channel ownership. Dashboard visibility is only UX; it is not authorization.

## 10. Vendure React Dashboard

Use the current React Dashboard extension API via `defineDashboardExtension()`. Do not use legacy Angular `AdminUiExtension` patterns.

| Capability | Extension API property |
|---|---|
| Sidebar sections | `navSections` |
| Routes/menu items | `routes`, `navMenuItem` |
| Page/detail/list blocks | `pageBlocks` |
| Contextual actions | `actionBarItems` |
| Alerts/KPIs | `alerts`, `widgets` |
| Data tables/forms | `dataTables`, `detailForms`, `customFormComponents` |

Workspaces: Portal Operations Console, Seller Channel Administration, Restricted Trainer Workspace. Exact extension APIs must be checked against the installed Vendure version. Every resolver independently enforces permissions and Channel scope.

Visual identity proposals are non-binding and must align with the installed Vendure Dashboard theme tokens.

## 11. Events, jobs and operational reliability

- Persist provider callbacks in an inbox before asynchronous processing.
- Use EventBus for domain contracts; use the durable Job Queue for retriable work.
- Use a transactional outbox or equivalent persisted handoff where DB commit and queue dispatch must not be lost between process steps.
- All event handlers and jobs must be idempotent.
- Use Scheduler for recurring reconciliation, stale meeting, grant expiry, recording retention and health sampling tasks; request-time access checks remain authoritative.
- Store usage source observations immutably; use append-only adjustments for corrections.
- Monitor BBB health, worker heartbeat, queue lag, webhook/callback backlog, meeting-state mismatch, recording processing/deletion and backup status.

## 12. Security, privacy and operations

- Strict CORS allow-list, TLS, appropriate CSRF controls, GraphQL query hardening and separate rate limits for registration, OTP, enquiry, room/meeting start and join-token issuance.
- Seller Razorpay, Saa9vi Razorpay and BBB secrets are separate, server-side and encrypted/secret-managed.
- No secret, join token, raw signed URL or sensitive callback payload in ordinary logs, API fields or exports.
- Attendee contact/profile data is minimized; seller sees only what is needed to deliver the service.
- Guardian/minor consent, seller/Saa9vi Data Fiduciary roles, notices and retention require Indian legal review before launch. Do not assume educational-institution exemptions automatically apply to Saa9vi or every seller.
- Recording involving a minor or unknown recording eligibility is disabled for the whole meeting.
- PostgreSQL backup/restore and Vendure encryption-key restore must be exercised.
- Production must not silently fall back to in-memory queue, ephemeral database or development secrets.

## 13. Release baseline

| Release | Scope | Explicit exclusions |
|---|---|---|
| 1.0 | Seller provisioning/verification; marketplace listings; single-seller prepaid checkout; postpaid `ServiceEnquiry`; favorites; prepaid-completion reviews; trainer preview; free 1:1 allowance; single BBB server; usage ledger/callback/reconciliation. | Persistent group rooms, grants, server pools, recordings, paid room add-ons, postpaid reviews. |
| 1.1 | Persistent group rooms; fixed-term prepaid `BbbRoomGrant`; room types; scheduled sessions; group meetings; attendee/moderator seat enforcement; server pools and affinity; consent-controlled recordings/protected playback/retention; buyer-confirmed postpaid reviews. | Mandatory Channel subscription, recurring room renewal, LMS, commission, live meeting migration. |
| 1.2 | React Dashboard operations UX; portal server/pool/room-type operations; seller room/member/settings/file UX; restricted trainer workspace; history/attendance/export; alerts, diagnostics, accessibility and operational SLOs. | Streaming/RTMP, native mobile apps, public room directory, calendar provider sync, separate IAM, LMS. |

Release status must be tracked as `Planned -> Implemented -> Tested -> Production`. This baseline does not claim any PR or release is already completed.

## 14. Open release gates

| Gate | Required decision/evidence | Release |
|---|---|---|
| Preview duration and daily start caps | Confirm preview duration and load/abuse-tested caps | 1.0 |
| Free 1:1 polling, join grace, end buffer | Confirm by integration/load test and document precision/tolerance | 1.0 |
| Global free usage/concurrency caps | Numeric caps from cost/load testing; fail closed for new starts on cap/health failure | 1.0 |
| Seller verification and manual review | Approve contact and business review policy | 1.0 |
| Minor/guardian and DPDP responsibilities | Indian counsel sign-off on guardian verification, roles, notices and retention | 1.0 |
| Option B platform purchase identity | Spike passes all identity, Channel, payment, privacy and idempotency checks | 1.1 |
| Room term, price, GST/SAC, refund | Finance/legal/product approval; proposed 30-day fixed-term non-renewing grant | 1.1 |
| 5-room and 100+5 caps | Production-equivalent load testing and BBB role-count verification | 1.1 |
| Recording consent, playback, retention | Consent workflow, protected playback and deletion verified; legal approval | 1.1 |
| Room file limits/retention | Set quotas and file policy from storage/security testing | 1.2 |
| Dashboard SLO and metric retention | Baseline actual traffic, define targets and monitoring | 1.2 |

## 15. Final architecture clarifications

- **SuperAdmin is break-glass only.** Routine Portal Operations and Support use explicit custom permissions. Vendure permissions are unioned across all Roles assigned to an Administrator; trainer tests must inspect the effective union, not a single Role in isolation.
- **Option B is selected but conditional.** The platform billing Customer/Order identity spike must pass before building the room-grant purchase UI.
- **`ServiceEnquiry` is the only canonical enquiry entity.** The Seller Marketplace plugin owns its lifecycle; Buyer Engagement consumes completion/confirmation events for review eligibility.
- **React Dashboard extension names are version-specific.** Use `defineDashboardExtension()` and the exact APIs supported by the installed version; validate `navSections`, `routes`, `navMenuItem`, `pageBlocks`, `actionBarItems`, `alerts`, `widgets`, `dataTables`, `detailForms` and `customFormComponents` against the lockfile.
- **Digital downloads are not live meetings.** They use a digital fulfillment flow. This distinction does not introduce LMS functionality.
- **Recording eligibility is whole-meeting policy.** If a minor or recording-ineligible/unknown-age attendee participates, recording must be disabled for the whole meeting; an unexpected admission requires immediate stop, quarantine and incident handling.
- **The interactive prototype is non-production.** It is optional, does not prove backend behavior and is not a release dependency.

## 16. Change governance

1. This file is the canonical architecture baseline.
2. ADRs capture decisions; release plans specify implementation details.
3. A new requirement that changes an invariant requires an ADR before implementation.
4. Do not reopen accepted decisions because of implementation convenience; bring evidence and a superseding ADR.
5. Check the repository ADR index before assigning final numbers.
6. The earlier ADR-058 fixed monthly seller subscription conflicts with this baseline. It must be explicitly superseded through the repository decision process; this document does not silently rewrite it.
7. No implementation PR should proceed against a conditional decision until its spike/gate passes.

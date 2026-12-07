# Saa9vi Architecture

**Version:** 1.0 · **Date:** 2 December 2026 · **Status:** Accepted

---

## 1. Product boundary

Saa9vi is a multi-seller education services marketplace with live-learning capabilities, built on Vendure. It is **not an LMS** — no course authoring, quizzes, gradebooks, or learner progress tracking.

### Commercial principles

1. Seller registration is free
2. Marketplace participation is free
3. Zero commission on seller-to-buyer transactions
4. Prepaid payments go to seller's Razorpay account
5. Postpaid payments settled directly between buyer and seller (outside Saa9vi)
6. Saa9vi may sell optional BBB infrastructure (room grants) via its own merchant account
7. No mandatory recurring Channel subscription

---

## 2. Architecture invariants

| ID | Invariant |
|---|---|
| ARCH-001 | A Seller may own multiple Channels; one active seller Channel per seller is an app choice, not a Vendure invariant |
| ARCH-002 | Channel is the seller's commerce boundary — no parallel Tenant entity; Channel association alone is not a complete security boundary |
| ARCH-003 | Native Administrator + Channel-scoped Role governs seller access |
| ARCH-004 | ChannelAware is data association, not complete security boundary |
| ARCH-005 | Every seller-owned entity needs authoritative Channel ownership + permission checks |
| ARCH-006 | Seller and platform Razorpay credentials are strictly separated |
| ARCH-007 | Prepaid uses Vendure Order/Payment with seller's Razorpay merchant |
| ARCH-008 | Postpaid enquiry creates no Order/Payment/Fulfillment |
| ARCH-009 | Checkout is single-seller per Order |
| ARCH-010 | ServiceEnquiry is the canonical postpaid enquiry entity |
| ARCH-011 | Moderator/Trainer and Attendee are distinct roles in all records |
| ARCH-012 | One free room per Channel, created at provisioning (45 min/day default, 1:1 session, recording disabled); daily reset at Asia/Kolkata boundary, timestamps UTC |
| ARCH-013 | All free-tier and room quota numbers are superadmin-configurable dashboard settings (audited); ADRs record semantics, not permanent values |
| ARCH-014 | Usage facts are append-only; corrections are separate audited adjustments |
| ARCH-015 | Persistent rooms use prepaid fixed-term grants, not subscriptions |
| ARCH-016 | BBB meetings are pinned to one server; no live migration |
| ARCH-017 | Recording disabled for whole meeting if minor/ineligible attendee participates |
| ARCH-018 | Recording playback must be protected; no public raw BBB URLs |
| ARCH-019 | No private BBB entities/tokens exposed in public Shop API |
| ARCH-020 | Release completion requires test/migration/security/operational evidence |

---

## 3. Tenancy and Channel isolation

### Native model

- **Seller** = business entity
- **Channel** = seller's commerce/operational boundary
- **Administrator** = person with Admin API access
- **Role** = permissions scoped to one or more Channels
- **Customer** = marketplace buyer (where account appropriate)

Many Channels per Seller. No TenantPlugin, `tenantId`, or parallel tenant directory.

### Seller onboarding: verify-then-provision (ADR-008)

Vendure's customer flow verifies identity **before** the account is usable; sellers follow the same order. No Seller, Channel, Role, Administrator, ShippingMethod or StockLocation exists until the applicant's email is verified:

```
SellerApplication:  PENDING_OTP → PROVISIONING → PROVISIONED
                          │            └──error──► PROVISIONING_FAILED
                          └──ttl/cron──► EXPIRED
```

1. Storefront application form (`/[locale]/become-a-seller` → `startSellerApplication`) collects business name, email, optional phone, and a server-verified reCAPTCHA v3 token (**no password** at step 1), creating or refreshing a `SellerApplication` with an opaque 256-bit `publicToken` (held in an `httpOnly` cookie and stored HMAC-hashed as `publicTokenHash`).
2. 6-digit Email OTP is generated via `crypto.randomInt`, HMAC-SHA256 hashed server-side (`otpHash`, 10-min TTL, max 5 persisted wrong attempts), and carried `AES-256-GCM` encrypted inside `SellerApplicationOtpEvent` until the worker decrypts it.
3. On `/[locale]/verify-otp` (`verifySellerApplicationOtp`), the applicant enters the OTP and sets their dashboard password (validated via `DefaultPasswordValidationStrategy`). Provisioning executes inside ONE `withTransaction(superAdminCtx, ...)`: Seller (`ACTIVE`, `emailVerified: true`, `phoneVerified: false`), Channel, least-privilege channel-scoped seller-owner Role (CRUD on own catalog, products, assets, collections, facets, orders, shipping methods, stock locations, tax categories, zones, countries, and seller enquiries; excludes payment-method CRUD and portal-only permissions such as `SuperAdmin`, channel/administrator/seller CRUD, seller verification management, and postpaid dispute review), Administrator (native password hash), ShippingMethod, StockLocation, LifecycleAudit, and marks `PROVISIONED` (or `PROVISIONING_FAILED` on rollback; free trial BBB room awaits `BigBlueButtonPlugin`).
4. Legacy unverified registration endpoints (`registerMarketplaceSeller`, `verifySellerEmailToken`) are disabled by default (`enableLegacySellerRegistration: false`).
5. Phone number is stored for contact only (`requirePhoneVerification: false` by default). Post-provision lifecycle: `ACTIVE / SUSPENDED / REJECTED`, managed from the superadmin dashboard with audit trail.

### ChannelAware security rule

ChannelAware is a data association mechanism, not a security boundary. Every seller-owned entity must:

1. Implement ChannelAware where required
2. Maintain authoritative owner Channel relationship
3. Derive active Channel from RequestContext (never trust client-supplied Channel ID)
4. Filter all operations against owner Channel
5. Enforce custom `@Allow()` permissions at resolver/service boundary
6. Test from Default Channel context and across seller Channels

---

## 4. Plugin architecture

```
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
             free room (1:1)
             persistent rooms, grants, room types
             sessions, meetings, moderators, attendees
             servers/pools, attendance, recordings, room assets
```

**Ownership rules:**
- Plugins communicate via DTOs/domain events
- No plugin directly writes another plugin's tables
- Dependencies are acyclic

---

## 5. Service commerce model

### Listing classifications

- **PREPAID_SERVICE**: checkout before delivery
- **POSTPAID_SERVICE**: enquiry first; external settlement
- **DIGITAL_DOWNLOAD**: downloadable resource via digital fulfillment
- **LIVE_SESSION**: delivery mode (prepaid or postpaid), not a payment model

### Prepaid flow

1. Buyer discovers listing in marketplace/default Channel
2. Buyer starts Order in seller Channel context
3. Order contains products from one seller Channel only
4. PaymentMethod uses `RazorpaySellerPaymentHandler`
5. Credentials resolved from trusted Order Channel/PaymentMethod
6. Webhook verified, persisted, processed idempotently
7. Payment settled → fulfillment/booking created
8. Commission: 0%

### Postpaid flow

1. Buyer submits `ServiceEnquiry` (persisted before notification)
2. Server derives seller Channel from Product/listing
3. States: `NEW → ACKNOWLEDGED → CONTACTED → CONVERTED | CLOSED`
4. Creates no Order/Payment/Fulfillment
5. Display notice: payment agreed/settled outside Saa9vi

### Single-seller checkout

Mixed-seller Orders rejected via `OrderInterceptor` + payment-boundary validation.

---

## 6. Razorpay merchant separation

| Flow | Merchant | Vendure representation |
|---|---|---|
| Buyer prepays seller | Seller's Razorpay account | Seller Channel Order/Payment |
| Postpaid enquiry | No Saa9vi transaction | ServiceEnquiry only |
| Seller buys BBB room capacity | Saa9vi Razorpay account | Platform Channel Order → BbbRoomGrant |

### Seller credentials

- Use `secret: true` configurable-operation args where supported
- Verify webhook signature against raw body with seller's webhook secret
- Route webhook candidate selection via opaque Channel token (selector, not auth)
- Persist events before async processing; handle duplicates/retries

### Platform room-grant purchase (Option B)

Conditional on technical spike:
1. Admin API purchase initiation
2. Backend derives seller Channel from RequestContext
3. Maps to platform billing Customer
4. Platform Channel Order/PaymentMethod executes
5. Saa9vi merchant collects payment
6. Verified payment provisions `BbbRoomGrant` idempotently

**Spike must prove:** Customer mapping, Channel context, no spoofing, privacy isolation, idempotency.

---

## 7. Buyer engagement

### Favorites
- Private buyer bookmarks
- No seller notification

### Reviews
- **Prepaid**: eligibility after verifiable fulfillment/completion
- **Postpaid**: eligibility after seller-reported completion + buyer confirmation via single-use expiring token
- Postpaid review label: "Buyer-confirmed service completion — payment not verified by Saa9vi"

---

## 8. BBB access model

### Release 1.0

**Free room (ADR-005, amended 2026-12-05 — single free mechanic)**
- One free room per Channel, created at provisioning
- 45 minutes per day (dashboard-configurable), `record=false`
- 1:1 session — one moderator (the seller) + one attendee; the attendee admission credential is issued to exactly one person
- Daily reset at Asia/Kolkata boundary; timestamps UTC; no rollover
- Monthly budget and max-rooms-per-account are superadmin dashboard settings (audited changes, launch values set in the UI)
- Exhaustion → deny (fail closed), never silent conversion to paid

**Reservation/metering**
- Short DB transaction for reservation
- Poll `getMeetingInfo` for room state
- Document polling granularity and tolerance
- Global caps from load/cost testing; fail closed

### Release 1.1

**Room grants**
- `BbbRoomGrant`: prepaid, fixed-term, non-auto-renewing
- Proposed 30-day term (pricing/tax pending approval)
- Five active persistent rooms per Channel ceiling
- Grant expiry blocks new meetings; preserves history

**Capacity**
- Proposed: ≤100 attendees + ≤5 moderators
- BBB `maxParticipants=105` as backstop
- Load testing required for production caps

**Server pools**
- Health-aware placement
- Meeting affinity immutable (no live migration)
- On ambiguous create timeout: query original server before retry

**Recordings**
- Opt-in, consent-gated
- Minor/ineligible attendee → `record=false` for whole meeting
- Consent stored in Saa9vi before meeting creation
- Protected playback mandatory; no public BBB URLs
- Proposed 30-day retention

---

## 9. Roles and permissions

| Role | Scope |
|---|---|
| SuperAdmin | Break-glass only; not routine operations |
| Portal Operations | Platform-wide BBB via custom permissions |
| Portal Support | Read-only diagnostic access (audited) |
| Seller Channel Admin | Own Channel only |
| Restricted Trainer | Assigned rooms/sessions only |
| Attendee | Join token only; no Admin API access |

Vendure unions permissions across all Roles. Tests must verify effective union, not individual Roles.

---

## 10. Dashboard

Use React Dashboard extension API (`defineDashboardExtension()`), not legacy Angular extensions.

**Workspaces:**
- Portal Operations Console
- Seller Channel Administration
- Restricted Trainer Workspace

Extension points: `navSections`, `routes`, `navMenuItem`, `pageBlocks`, `actionBarItems`, `alerts`, `widgets`, `dataTables`, `detailForms`, `customFormComponents`.

Verify API signatures against installed Vendure version.

---

## 11. Release baseline

| Release | Scope | Exclusions |
|---|---|---|
| **1.0** | Email-verified seller application → auto-provisioned Seller/Channel (ADR-008); admin suspend/delete; listings; single-seller prepaid; ServiceEnquiry; favorites; prepaid reviews; one free room (45 min/day default, 1:1, dashboard-configurable caps); single BBB server; usage ledger | Persistent rooms, grants, pools, recordings, postpaid reviews, phone OTP verification (deferred), onboarding payment (none) |
| **1.1** | Persistent rooms; prepaid grants; room types; group meetings; server pools; consent-controlled recordings; buyer-confirmed postpaid reviews | Mandatory subscription, auto-renewal, LMS, commission, live migration |
| **1.2** | Dashboard operations UX; server/pool admin; seller room UX; trainer workspace; history/attendance; alerts; operational SLOs | Streaming/RTMP, mobile apps, public directory, calendar sync, LMS |

Status: `Planned → Implemented → Tested → Production`

---

## 12. Open release gates

| Gate | Release | Owner |
|---|---|---|
| ~~Seller verification and manual review policy~~ | 1.0 | **Closed 2026-12-04** — email OTP only, auto-provision, admin suspend/delete as abuse control (ADR-008) |
| ~~Preview duration and daily start caps~~ | 1.0 | **Closed 2026-12-05** — merged into the single free room (ADR-005) |
| Free room polling, join grace, end buffer | 1.0 | Engineering/Operations |
| Minor/guardian consent and DPDP responsibilities | 1.0 | Legal |
| Option B platform purchase identity spike | 1.1 | Engineering |
| Room grant term, price, tax, refund policy | 1.1 | Finance/Legal |
| Five-room and 100+5 capacity load testing | 1.1 | Engineering/Operations |
| Recording consent, playback, retention | 1.1 | Security/Legal |
| Room asset limits and retention | 1.2 | Security/Operations |
| Dashboard SLOs and metrics retention | 1.2 | Engineering |

---

## 13. Security and operations

- Strict `CORS_ORIGINS` allow-list, TLS, `csrfPrevention: !IS_DEV`, `httpOnly`/`SameSite=Lax`/`secure: !IS_DEV` session cookies, configurable `trustProxy`
- GraphQL query hardening via `@vendure/harden-plugin` (`maxQueryComplexity: 5000`, `hideFieldSuggestions: !IS_DEV`), `IS_DEV`-gated `GraphiqlPlugin`/`dummyPaymentHandler`, production fail-fast startup env check (`validateRequiredProdEnv()`)
- Endpoint rate limiting (per-IP, per-email, per-token buckets via `MarketplaceRateLimitGuard`) + `LoginAttemptSecuritySubscriber` monitoring `AttemptedLoginEvent`
- Seller/platform/BBB secrets separated and encrypted (`AES-256-GCM` for verification tokens & OTP job payloads; HMAC-SHA256 for stored OTPs and `publicTokenHash`)
- Storefront hardening: Next.js security headers (`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`), `dangerouslyAllowLocalIP` restricted to non-production, client IP forwarding on mutations
- No secrets/tokens in logs or public API fields
- Attendee data minimized
- Guardian/minor consent requires Indian legal review
- PostgreSQL backup/restore and encryption-key restore exercised
- No fallback to in-memory queue, `/mailbox` file transport, or dev secrets in production

---

## 14. Change governance

1. This document is the canonical architecture
2. Material changes require ADR before implementation
3. Do not reopen accepted decisions without superseding ADR
4. ADRs are numbered sequentially from ADR-001 (renumbered 2026-12-04; the old DRAFT set and the external ADR-058 reference were removed)

---

## References

- Vendure: <https://docs.vendure.io>
- Multi-vendor example: <https://github.com/vendurehq/vendure/tree/master/packages/dev-server/example-plugins/multivendor-plugin>
- BBB API: <https://docs.bigbluebutton.org/development/api/>
- PILOS reference: <https://github.com/THM-Health/PILOS>

# Saa9vi Architecture

**Version:** 1.1 · **Date:** 2 December 2026 · **Amended:** 7 December 2026 · **Status:** Accepted (ARCH-021 … ARCH-025 and §5 physical goods / §3 categories are **Proposed** — ADR-011, ADR-012)

---

## 1. Product boundary

Saa9vi is a multi-seller education marketplace — services, live learning and (proposed, ADR-011) shipped physical goods — built on Vendure. It is **not an LMS** — no course authoring, quizzes, gradebooks, or learner progress tracking.

### Commercial principles

1. Seller registration is free
2. Marketplace participation is free
3. Zero commission on seller-to-buyer transactions
4. Prepaid payments (services and, proposed, physical goods) go to seller's Razorpay account
5. Postpaid payments settled directly between buyer and seller (outside Saa9vi)
6. Saa9vi may sell optional BBB infrastructure (room grants) via its own merchant account
7. No mandatory recurring Channel subscription

---

## 2. Architecture invariants

| ID | Invariant |
|---|---|
| ARCH-001 | Vendure allows many Channels per Seller (`Channel.seller` is `ManyToOne`). **Project policy:** exactly one *primary* seller Channel per Seller in 1.x, recorded in `Seller.customFields.primaryChannelId` and created only by the provisioning service. The policy is enforced by the application, not the database (see §3 Channel policy) |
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
| ARCH-021 | *(Proposed, ADR-011)* Physical goods are prepaid-only shipped listings (`PHYSICAL_GOODS`); `serviceClassification` is the single source of truth for listing kind; classification fails closed |
| ARCH-022 | *(Proposed, ADR-011, ADR-013)* Prepaid Orders (services and goods) are created, shipped and paid in the **seller Channel** context, determined by the storefront **host** (ARCH-026); a Channel token is a *selector*, never authorization. Current storefront gap documented in §5 |
| ARCH-023 | The single-seller payment boundary is `singleSellerOrderProcess` (an `OrderProcess` guard on `ArrangingPayment`, `PaymentAuthorized`, `PaymentSettled`). `SingleSellerOrderInterceptor` (an `OrderInterceptor`) covers cart line add/adjust/remove **only** — it is not the payment control |
| ARCH-024 | *(Proposed, ADR-012)* Seller category is chosen at registration, validated server-side, and drives assignment of platform-owned Collections and Facets to the seller Channel inside the provisioning transaction |
| ARCH-025 | *(Proposed, ADR-012)* The Facet/Collection taxonomy is platform-owned: assigned master entities are shared rows, so seller Roles hold no Facet/Collection/Catalog write permission |
| ARCH-026 | *(Proposed, ADR-013)* Two storefront deployments of one codebase: the **marketplace storefront** is fixed to the Default Channel (discovery only); the **shared seller storefront** resolves each request host through a trusted server-side allow-list to a seller Channel and uses the mapped token. Unknown or unmapped hosts fail closed with no request to Vendure. The browser never selects the Channel |
| ARCH-027 | *(Proposed, ADR-013)* A shared deployment never shares cache entries across hosts: every cached read, cache tag and revalidation carries the Channel; sessions and cookies are host-only. Release gate **G-STORE** (hostname mapping, cache isolation, cart/session) must pass before any seller host serves buyers |

---

## 3. Tenancy and Channel isolation

### Native model

- **Seller** = business entity
- **Channel** = seller's commerce/operational boundary
- **Administrator** = person with Admin API access
- **Role** = permissions scoped to one or more Channels
- **Customer** = marketplace buyer (where account appropriate)

No TenantPlugin, `tenantId`, or parallel tenant directory.

### Vendure standard vs Saa9vi project policy

Keeping these separate prevents policy being mistaken for platform behaviour (and vice versa).

| Statement | Kind |
|---|---|
| `Channel.seller` is `ManyToOne`; many Channels per Seller are possible | Vendure standard |
| A Channel token selects the active Channel for a request; it is **not** authorization | Vendure standard |
| `ChannelAware` is a data association; effective permissions are evaluated against the target Channel | Vendure standard |
| The default Channel holds everything assigned to any Channel and items cannot be removed from it | Vendure standard |
| Permissions union across all of an Administrator's Roles | Vendure standard |
| One primary Channel per Seller; `primaryChannelId` custom field | **Saa9vi policy** |
| `Seller.customFields.status` (`ACTIVE` / `SUSPENDED` / `REJECTED` …) — a **custom** lifecycle field, not a native Vendure state | **Saa9vi custom state** |
| `SellerApplication` state machine and verify-then-provision | **Saa9vi custom** (modelled on Vendure's customer-verification pattern) |
| Single-seller Orders; no order splitting | **Saa9vi policy** (Vendure supports splitting via `OrderSellerStrategy`; not adopted — ADR-003) |
| Four-plugin ownership boundaries | **Saa9vi policy** (ADR-001 §9) |

### Channel policy (concrete)

- **1.x rule:** a Seller has exactly one primary Channel. `SellerProvisioningService` is the only supported creator of seller Channels and writes `primaryChannelId`.
- Code that resolves "the seller's Channel" (`findSellerChannel`, the readiness policy, the payment-boundary guard) relies on this rule.
- The rule is **not** enforced by a database constraint. Creating an extra Channel for a Seller through the stock Vendure Dashboard is possible and must not be done; the RUNBOOK lists this as an operator rule, and a reconcile check that reports Sellers with more than one Channel is a pending item.
- Supporting several Channels per Seller later requires a superseding ADR (Role-per-Channel, per-Channel payment configuration, readiness per Channel).
- **A Channel token is a selector.** Tokens are generated at provisioning (`<code>-<hex>`), may be exposed to the storefront, and must be paired with a permission check on every Admin mutation and an ownership check on every Shop read of seller data.

### Seller onboarding: verify-then-provision (ADR-008)

Vendure's customer flow verifies identity **before** the account is usable; sellers follow the same order. No Seller, Channel, Role, Administrator, ShippingMethod or StockLocation exists until the applicant's email is verified:

```
SellerApplication:  PENDING_OTP → PROVISIONING → PROVISIONED
                          │            └──error──► PROVISIONING_FAILED
                          └──ttl/cron──► EXPIRED
```

1. Storefront application form (`/[locale]/become-a-seller` → `startSellerApplication`) collects business name, email, optional phone, and a server-verified reCAPTCHA v3 token (**no password** at step 1), creating or refreshing a `SellerApplication` with an opaque 256-bit `publicToken` (held in an `httpOnly` cookie and stored HMAC-hashed as `publicTokenHash`).
2. 6-digit Email OTP is generated via `crypto.randomInt`, HMAC-SHA256 hashed server-side (`otpHash`, 10-min TTL, max 5 persisted wrong attempts), and carried `AES-256-GCM` encrypted inside `SellerApplicationOtpEvent` until the worker decrypts it.
3. On `/[locale]/verify-otp` (`verifySellerApplicationOtp`), the applicant enters the OTP and sets their dashboard password (validated via `DefaultPasswordValidationStrategy`). Provisioning executes inside ONE `withTransaction(superAdminCtx, ...)`: Seller (`ACTIVE`, `emailVerified: true`, `phoneVerified: false`), Channel, least-privilege channel-scoped seller-owner Role (CRUD on own products, assets, orders, shipping methods and seller enquiries; read access to collections, facets, stock locations, payment methods, tax categories, zones and countries; excludes payment-method CRUD and portal-only permissions such as `SuperAdmin`, channel/administrator/seller CRUD, seller verification management, and postpaid dispute review), Administrator (native password hash), ShippingMethod, StockLocation, *(proposed, ADR-012)* assignment of the chosen categories' Facets and Collections to the Channel, LifecycleAudit, and marks `PROVISIONED` (or `PROVISIONING_FAILED` on rollback; free trial BBB room awaits `BigBlueButtonPlugin`).
4. Legacy unverified registration endpoints (`registerMarketplaceSeller`, `verifySellerEmailToken`) are disabled by default (`enableLegacySellerRegistration: false`).
5. Phone number is stored for contact only (`requirePhoneVerification: false` by default). Post-provision lifecycle: `Seller.customFields.status` = `ACTIVE / SUSPENDED / REJECTED` (a custom field, not a Vendure state), managed from the superadmin dashboard with audit trail. Suspension must also revoke sessions and Role access (ADR-001 §2).
6. *(Proposed, ADR-012)* `startSellerApplication` carries `categoryCodes`; provisioning assigns the matching platform Collections and Facets to the new Channel, ancestors first, inside the same transaction. The default Channel keeps every entity; the seller Channel receives only its categories' set.

> **Current-code note (7 Dec 2026):** the seller-owner Role as provisioned today still contains `CreateCatalog`/`UpdateCatalog`/`DeleteCatalog` and Facet/Collection write permissions. These must be removed **before** any master Facet or Collection is assigned to a seller Channel (ADR-012 §6). Seller deletion (`deleteSeller` + cascade) is **not implemented** (ADR-008 §4).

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

**Implementation status of the target layout (7 Dec 2026):** only `SellerMarketplacePlugin` exists in full. `RazorpayCommercePlugin`, `BuyerEngagementPlugin` and `BigBlueButtonPlugin` are planned. Two further plugins live in the repository and are not part of the four-plugin target: `CustomerAvatarPlugin` (registered; also contains a same-named `MarketplaceChannelAssignmentStrategy` class that the plugin itself does not wire — a duplicate of the one in `seller-marketplace/checkout/`, to be removed or reconciled) and `MixedFulfillmentPlugin` (**not registered**; see ADR-011 §7).

**Ownership rules:**
- Plugins communicate via DTOs/domain events
- No plugin directly writes another plugin's tables
- Dependencies are acyclic

---

## 5. Service commerce model

### Listing classifications

- **PREPAID_SERVICE**: checkout before delivery
- **POSTPAID_SERVICE**: enquiry first; external settlement
- **DIGITAL_DOWNLOAD**: downloadable resource via digital fulfillment (rejected in 1.0 until secure delivery exists)
- **PHYSICAL_GOODS** *(Proposed, ADR-011)*: shipped goods, prepaid only, stock tracked, shipping line required
- **LIVE_SESSION**: delivery mode (prepaid or postpaid), not a payment model

The `serviceClassification` Product custom field is the single source of truth. Allowed delivery mode per classification is in ADR-011 §1; the allowed set per seller is further limited by the seller's categories (ADR-012 §8). Today the code treats an unset classification as `PREPAID_SERVICE`; ADR-011 requires failing closed for new listings.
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

### Physical goods flow *(Proposed, ADR-011)*

1. Seller is `canListPhysicalGoods` (payments ready, stock location, ship-from postal code, shipping explicitly configured, category allows goods)
2. Variant has `trackInventory = TRUE`; stock sits in the seller's StockLocation (`MultiChannelStockLocationStrategy`)
3. Buyer's cart is in the seller Channel; shipping methods are limited to that seller's (checker `seller-scoped-shipping-eligibility`)
4. `singleSellerOrderProcess` requires a shipping line before payment when any `PHYSICAL_GOODS` line exists
5. Payment via seller Razorpay → stock allocated → seller creates a Fulfillment with `trackingCode` (native `manual-fulfillment`) → `Shipped` → `Delivered`
6. Review eligibility after `Delivered`; returns/refunds seller-managed in 1.x

### Single-seller checkout

Two distinct controls, both in `SellerMarketplacePlugin/checkout/`:

| Control | Vendure hook | Scope | Role |
|---|---|---|---|
| `SingleSellerOrderInterceptor` | `OrderInterceptor` | Add / adjust / remove order line only | Early, user-friendly rejection of mixed-seller carts |
| `singleSellerOrderProcess` | `OrderProcess.onTransitionStart` | Entry to `ArrangingPayment`, `PaymentAuthorized`, `PaymentSettled` | **Payment boundary.** Rejects empty orders, any `POSTPAID_SERVICE` line, lines without exactly one seller Channel, sellers not `canAcceptPrepaidPayments`, and multi-seller Orders |

`OrderSellerStrategy` / `OrderLine.sellerChannelId` are **not** relied on: the default strategy does not split Orders, and Saa9vi defers multi-vendor splitting (ADR-003). If splitting is ever adopted, the payment boundary must be re-derived from `sellerChannelId`.

> **Known gap (verified 7–8 Dec 2026):** this section and ADR-003 require prepaid Orders in the *seller Channel* context, but the storefront sends one process-wide token (default `__default_channel__`) for every call (`apps/storefront/src/platform/vendure/api.ts`; the `channelToken` override exists but no caller uses it, and it falls back to the default token with `||`). Seller Razorpay PaymentMethods and seller ShippingMethods are assigned to the seller Channel, so checkout cannot resolve them until the storefront maps the request host to the seller Channel (ARCH-026, ADR-013). This is the main prerequisite of ADR-011 and affects service checkout too.

### Storefront topology *(Proposed, ADR-013)*

| | Marketplace storefront | Shared seller storefront |
|---|---|---|
| Channel | Default Channel (fixed) | Per request host, from a server-side allow-list |
| Scope | Discovery (home, search, collections, read-only seller/product pages, seller application) | Seller catalogue, account, cart, checkout, orders, reviews |
| Cart | None — "Buy" hands off to the seller host | Seller Channel |
| Routing | Nginx → marketplace deployment | Nginx → one shared deployment for all seller hosts |

Unknown host → 404, no Vendure call. Browser-supplied Channel tokens (header or `?vendure-token=`) are stripped; Vendure itself reads the query parameter before the header and treats an empty token as the Default Channel, so the guard must live in the storefront. Raw `/shop-api`, `/admin-api`, `/dashboard`, `/mailbox` and `/graphiql` pass-through does not exist on seller hosts. A Channel token selects request context; it does not authorize access.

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
- **Prepaid** (services): eligibility after verifiable fulfillment/completion
- **Prepaid** (physical goods, ADR-011): eligibility after a Fulfillment reaches `Delivered`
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
| Seller Channel Admin | Own Channel only; own products/assets/orders/shipping; **read-only** taxonomy (ADR-012) |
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
| **1.0** | Email-verified seller application → auto-provisioned Seller/Channel (ADR-008); seller category selection and Collection/Facet assignment (ADR-012, proposed); marketplace + shared seller storefront with host→Channel mapping and release gate G-STORE (ADR-013, proposed); admin suspend/delete; listings; single-seller prepaid; ServiceEnquiry; favorites; prepaid reviews; one free room (45 min/day default, 1:1, dashboard-configurable caps); single BBB server; usage ledger | Persistent rooms, grants, pools, recordings, postpaid reviews, phone OTP verification (deferred), onboarding payment (none) |
| **1.1** | Physical goods (ADR-011, proposed; requires seller-Channel checkout); persistent rooms; prepaid grants; room types; group meetings; server pools; consent-controlled recordings; buyer-confirmed postpaid reviews | Mandatory subscription, auto-renewal, LMS, commission, live migration |
| **1.2** | Dashboard operations UX; server/pool admin; seller room UX; trainer workspace; history/attendance; alerts; operational SLOs | Streaming/RTMP, mobile apps, public directory, calendar sync, LMS |

Status: `Planned → Implemented → Tested → Production`

---

## 12. Open release gates

| Gate | Release | Owner |
|---|---|---|
| ~~Seller verification and manual review policy~~ | 1.0 | **Closed 2026-12-04** — email OTP only, auto-provision, admin suspend/delete as abuse control (ADR-008) |
| ~~Preview duration and daily start caps~~ | 1.0 | **Closed 2026-12-05** — merged into the single free room (ADR-005) |
| Free room polling, join grace, end buffer | 1.0 | Engineering/Operations |
| Seller category list, maximum per seller | 1.0 | Product |
| Seller-host → Channel storefront (ADR-013) and release gate G-STORE (prerequisite for all prepaid sales) | 1.0 | Engineering |
| Custom-domain onboarding (DNS verification, TLS), host naming, cross-host SSO, canonical host | 1.0–1.1 | Operations/Product |
| COD, GST invoicing/GSTIN, e-commerce consumer-rule display, returns/refunds, courier integration | 1.1 | Product/Legal/Finance |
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
4. ADRs are numbered sequentially from ADR-001 (renumbered 2026-12-04; the old DRAFT set and the external ADR-058 reference were removed). Next available: ADR-014
5. `ARCH-xxx` identifiers are invariants **inside this document**, not separate files. ADR text cites them; they are not independently versioned

---

## References

- Vendure: <https://docs.vendure.io> · LLM index: <https://docs.vendure.io/llms.txt>
- Vendure source: <https://github.com/vendurehq/vendure>
- Multi-vendor example: <https://github.com/vendurehq/vendure/tree/master/packages/dev-server/example-plugins/multivendor-plugin>
- BBB API: <https://docs.bigbluebutton.org/development/api/>
- PILOS reference: <https://github.com/THM-Health/PILOS>

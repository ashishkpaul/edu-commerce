# Saa9vi Architecture

**Version:** 1.2 · **Date:** 2 December 2026 · **Amended:** 8 December 2026 · **Status:** Accepted (ARCH-021 … ARCH-025 are **Proposed** — ADR-011, ADR-012; ARCH-026/027 amended — ADR-013 accepted)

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
| ARCH-009 | Checkout is single-seller per **split seller Order**. The Default Channel aggregate Order may contain lines from multiple sellers; the payment boundary is checked per seller group on the aggregate **before** payment, and core's `OrderSplitter` creates the seller Orders after payment |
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
| ARCH-022 | Prepaid Orders (services and goods) are created and paid in the **seller Channel** context. For marketplace checkout this is achieved via `OrderSellerStrategy` splitting: the aggregate stays in the Default Channel, and each resulting seller Order is in its seller Channel. For optional seller storefront checkout, the host resolves the seller Channel directly (ARCH-026). A Channel token is a *selector*, never authorization |
| ARCH-023 | The single-seller payment boundary is `singleSellerOrderProcess` (an `OrderProcess` guard on `ArrangingPayment`, `PaymentAuthorized`, `PaymentSettled`). It applies to **split seller Channel Orders**, not to the Default Channel aggregate. `SingleSellerOrderInterceptor` (an `OrderInterceptor`) covers cart line add/adjust/remove on **seller Channel Orders only** (optional seller storefronts); it must not block mixed-seller adds in the Default Channel marketplace cart |
| ARCH-024 | *(Proposed, ADR-012)* Seller category is chosen at registration, validated server-side, and drives assignment of platform-owned Collections and Facets to the seller Channel inside the provisioning transaction |
| ARCH-025 | *(Proposed, ADR-012)* The Facet/Collection taxonomy is platform-owned: assigned master entities are shared rows, so seller Roles hold no Facet/Collection/Catalog write permission |
| ARCH-026 | Two storefront deployments of one codebase: the **marketplace storefront** uses the Default Channel for discovery, cart, and checkout; the **shared seller storefront** (optional) resolves each request host through a trusted server-side allow-list to a seller Channel and uses the mapped token. Unknown or unmapped hosts fail closed with no request to Vendure. The browser never selects the Channel |
| ARCH-027 | A shared seller storefront deployment never shares cache entries across hosts: every cached read, cache tag and revalidation carries the Channel code; sessions and cookies are host-only. Release gate **G-STORE** must pass before any seller host serves buyers. Marketplace checkout release gate **M-CHECKOUT** must pass before the marketplace cart is live |
| ARCH-028 | The **Default Channel is the platform-wide administrative context**, not an ordinary seller Channel (DEC-097). It holds every *channel-aware* entity assigned to any Channel, which is what lets a portal operator see across sellers; it does **not** make custom, non-channel-aware entities (for example `SellerPickupProfile`) visible or editable by anyone. Access to those comes only from an explicit permission checked in the resolver. Seller-facing operations derive the Seller from the active Channel and never from client input; platform operations take a `sellerId` but are gated by a portal-only permission. Platform-wide **visibility** never implies platform-wide **mutation** |
| ARCH-029 | **Custom list queries follow Vendure's list convention** (DEC-098). A query that returns pages of records returns a `…List` type that `implements PaginatedList`; Vendure then generates `options` (`skip`, `take`, `sort`, `filter`, `filterOperator`) from the GraphQL type, and the resolver hands `options` to `ListQueryBuilder` so sorting, filtering and paging run in the database. Channel scope and ownership belong to the builder call, never to a client-supplied filter. A list type that implements `PaginatedList` must honour `options`. Detail queries and small fixed sets are exempt. See §10 |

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
| Plugin ownership boundaries | **Saa9vi policy:** four plugins per ADR-001 §9, extended to five with `PortalServicesPlugin` (ADR-014 D5) and six with `FulfilmentDispatchPlugin` (ADR-020); seven including `AdminSocialAuthPlugin` (PLUGIN-ROADMAP §1) |

### Channel policy (concrete)

- **1.x rule:** a Seller has exactly one primary Channel. `SellerProvisioningService` is the only supported creator of seller Channels and writes `primaryChannelId`.
- Code that resolves "the seller's Channel" (`findSellerChannel`, the readiness policy, the payment-boundary guard) relies on this rule.
- The rule is **not** enforced by a database constraint. Creating an extra Channel for a Seller through the stock Vendure Dashboard is possible and must not be done; the RUNBOOK lists this as an operator rule, and a reconcile check that reports Sellers with more than one Channel is a pending item.
- Supporting several Channels per Seller later requires a superseding ADR (Role-per-Channel, per-Channel payment configuration, readiness per Channel).
- **A Channel token is a selector.** Tokens are generated at provisioning (`<code>-<hex>`), may be exposed to the storefront, and must be paired with a permission check on every Admin mutation and an ownership check on every Shop read of seller data.

### Default Channel: the platform-wide administrative context (DEC-097)

The Default Channel is not "one more seller Channel". It is where the marketplace itself operates: the aggregate cart and checkout (ARCH-026), platform administration and portal operations across every provisioned Seller. A seller Channel is one Seller's operating context. Vendure assigns a "Default Seller" to the Default Channel; that Seller is **not** a marketplace seller's shop, and code must never treat it as one (the pickup profile guard and the verification queue both exclude it).

| | Default Channel | Seller Channel |
|---|---|---|
| Purpose | Platform administration and marketplace-wide operations | One Seller's own operations |
| Who | Portal operators holding portal-only permissions (`PORTAL_ONLY_PERMISSIONS`); SuperAdmin as break-glass | The Seller's Administrators, through their channel-scoped Role |
| Which Seller | The operation names the Seller (`sellerId`), after a portal-only permission check | Derived from the active Channel (`ctx.channel.sellerId`); a client-supplied Seller id is never trusted |
| Seller-facing resolver called here | Refused with a clear message (the Default Seller is not a shop) | Allowed |

Rules for plugin code, resolvers and Dashboard pages:

1. **Two shapes of operation, kept separate.** Seller self-service operations (`mySellerPickupProfile`, `upsertMySellerPickupProfile`) take no Seller id and resolve the Seller from the active Channel. Platform operations (`sellerPickupProfile(sellerId)`, `sellerVerificationQueue`) take a Seller id and are protected by a portal-only permission that seller Roles can never hold. Do not make one operation serve both by loosening the self-service guard.
2. **The Default Channel does not grant access to custom entities.** Vendure's Default Channel holds everything *channel-aware*. A custom entity that is not channel-aware (it carries its own `sellerId` and `channelId` columns) is not exposed by being in the Default Channel; its resolver must enforce its own permission. Check each new entity and say which kind it is.
3. **Visibility is not mutation.** Platform-wide read access does not authorise platform-wide writes. A platform operator editing data on behalf of a Seller needs its own permission, audit policy and decision. Until then the platform view is read-only.
4. **Sensitive reads.** Seller addresses, phone numbers and pickup coordinates are never exposed on the Shop API (ADR-017 §3) and are never logged. Operator reads of such data rely on the portal-only permission; per-read audit records are not required for the first implementation (DEC-097) and can be added if an operational or regulatory need appears.
5. **Dashboard pages that serve both contexts** render under `ActiveChannelBound` (DEC-092), show the platform view on the Default Channel and the seller view on a seller Channel, and ignore a late reply for a Seller or Channel that is no longer selected.
6. **No Tenant model.** This clarifies how the Default Channel is used; it adds no `tenantId`, no Tenant entity and no change to Channel = the Seller's commerce boundary (ARCH-002).

### Seller onboarding: verify-then-provision (ADR-008)

Vendure's customer flow verifies identity **before** the account is usable; sellers follow the same order. No Seller, Channel, Role, Administrator, ShippingMethod or StockLocation exists until the applicant's email is verified:

```
SellerApplication:  PENDING_OTP → PROVISIONING → PROVISIONED
                          │            └──error──► PROVISIONING_FAILED
                          └──ttl/cron──► EXPIRED
```

1. Storefront application form (`/[locale]/become-a-seller` → `startSellerApplication`) collects business name, email, optional phone, and a server-verified reCAPTCHA v3 token (**no password** at step 1), creating or refreshing a `SellerApplication` with an opaque 256-bit `publicToken` (held in an `httpOnly` cookie and stored HMAC-hashed as `publicTokenHash`).
2. 6-digit Email OTP is generated via `crypto.randomInt`, HMAC-SHA256 hashed server-side (`otpHash`, 10-min TTL, max 5 persisted wrong attempts), and carried `AES-256-GCM` encrypted inside `SellerApplicationOtpEvent` until the worker decrypts it.
3. On `/[locale]/verify-otp` (`verifySellerApplicationOtp`), the applicant enters the OTP and sets their dashboard password (validated via `DefaultPasswordValidationStrategy`). Provisioning executes inside ONE `withTransaction(superAdminCtx, ...)`: Seller (`ACTIVE`, `emailVerified: true`, `phoneVerified: false`), Channel, least-privilege channel-scoped seller-owner Role (CRUD on own products, assets, orders, shipping methods and seller enquiries; read access to collections, facets, stock locations, payment methods, tax categories, zones and countries; excludes payment-method CRUD and portal-only permissions such as `SuperAdmin`, channel/administrator/seller CRUD, seller verification management, and postpaid dispute review), Administrator (native password hash), ShippingMethod, StockLocation, *(proposed, ADR-012)* assignment of the chosen categories' Facets and Collections to the Channel, LifecycleAudit, and marks `PROVISIONED` (or `PROVISIONING_FAILED` on rollback; the free room is created by `BigBlueButtonPlugin` after the commit, on `SellerProvisionedEvent`, with a scheduled backfill, DEC-078).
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
       ├── FavoritesPlugin            (apps/server/src/plugins/buyer-engagement/favorites)
       │     private favorites (the wishlist)
       │
       ├── ReviewsPlugin              (apps/server/src/plugins/buyer-engagement/reviews)
       │     prepaid-completion reviews
       │     postpaid buyer-confirmed reviews and moderation
       │
       ├── BigBlueButtonPlugin
             free room (1:1)
             persistent rooms, grants, room types
             sessions, meetings, moderators, attendees
             servers/pools, attendance, recordings, room assets
       │
       ├── FulfilmentDispatchPlugin   (accepted direction, ADR-017, ADR-020)
       │     provider handlers, DispatchRequest, signed inbox, transition worker
       │     handover code, drop pin, per-zone settings, reconciliation
       │
       └── PortalServicesPlugin   (accepted direction, ADR-014)
             rate card, per-seller overrides, append-only ledger, invoices
             entitlements for BBB capacity, reach/ads, hosting plans
```

Also planned: `AdminSocialAuthPlugin` (ADR-010, Task 2.9). The full plugin list, order of work and blockers are in [PLUGIN-ROADMAP.md](../implementation/PLUGIN-ROADMAP.md).

**Implementation status of the target layout (16 Dec 2026):** five plugins exist. `SellerMarketplacePlugin` holds onboarding, applications, enquiries, categories (partly), the pickup profile and the marketplace checkout pieces (`MvOrderSellerStrategy`, seller-scoped shipping eligibility and line assignment, stock allocation, the `marketplaceOrderProcess` guard). `RazorpayCommercePlugin` (DEC-069) has the checkout, webhook inbox, recovery task and fee ledger; Route transfers and automatic refunds are built behind flags that default off. `FavoritesPlugin` (DEC-071) and `ReviewsPlugin` (DEC-072, DEC-075, DEC-076) are built in `buyer-engagement/`. `BigBlueButtonPlugin` is started (DEC-077): servers with an encrypted secret, rooms and meetings as state machines; the BBB client, the free room, the derived allowance with its ledger and the queued meeting creation followed on 17 Dec (DEC-078); the portal Dashboard pages (Free rooms, Meetings, Servers) followed the same day (DEC-079); join, the webhook, completion and the seller "my room" page are still to come. Not built: host-to-Channel resolution and the storefront work of ADR-013 Phase 6, the physical-goods, compliance and delivery-promise work of ADR-011, ADR-015 and ADR-016, and `AdminSocialAuthPlugin`, `FulfilmentDispatchPlugin` and `PortalServicesPlugin`, which are planned. One further plugin lives in the repository outside the seven-plugin target: `CustomerAvatarPlugin` (registered; a Customer `avatar` Asset-relation custom field and an authenticated `setCustomerAvatar` upload mutation; its dead duplicate channel-assignment class was removed on 12 Dec 2026). `MixedFulfillmentPlugin` was deleted the same day (DEC-064).

**Seller compliance and standards (accepted direction, ADR-015):** a platform-verified seller tax profile that gates what a seller may list, serviceable pin codes (a `PincodeRegion` reference table and per-seller service areas) as the local-reach model, and measured seller reliability (reason-coded cancellations, dispatch metrics). These live in `SellerMarketplacePlugin`; paid reach is sold through `PortalServicesPlugin` (ADR-014).

**Automated fulfilment (accepted direction, ADR-017):** a seller creates the Fulfillment with a provider handler, which validates and enqueues a dispatch job; a signed, idempotent inbound inbox feeds a Saa9vi worker that alone transitions Fulfillments; delivery evidence levels qualify `Delivered`. Providers (local hub, courier, hyperlocal partner) sit behind one interface; seller-fulfilled delivery stays the default. Its code lives in `FulfilmentDispatchPlugin`, while the seller's pickup profile stays in `SellerMarketplacePlugin` (ADR-020). The first pilot (ADR-017 section 8) is prepaid orders in one small zone through the local hub, with a buyer handover code the rider app never sees. Delivery fees and rider or partner payouts are deferred to ADR-018 and its sign-off pack.

**Delivery promise (accepted direction, ADR-016):** an estimated delivery date range from pin-code zones, computed by one function and configured as arguments on each seller's shipping method (`seller-delivery-estimate-calculator`) within Super Admin bounds. The binding promise is stored at `ArrangingPayment` and copied to seller Orders; it feeds the late-dispatch metric in ADR-015. Courier and platform-driver ETAs plug in later through a provider interface.

**Optional portal revenue (accepted direction, ADR-014):** BBB monthly capacity, a seller-borne per-order marketplace fee, paid reach and sponsored placements, and hosting plans for branded storefronts. All are off by default, charged to sellers only, recorded in one append-only ledger, and administered from a Super Admin Dashboard section. `PortalServicesPlugin` and `FulfilmentDispatchPlugin` extend the original four-plugin target (ADR-014, ADR-020).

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
### Prepaid flow — marketplace

1. Buyer discovers listings in the marketplace (Default Channel)
2. Buyer adds items from one or more sellers to a Default Channel aggregate Order
3. `MvOrderSellerStrategy.setOrderLineSellerChannel` tags each line with its seller Channel
4. Buyer selects per-seller shipping methods; `SellerShippingLineAssignmentStrategy` maps each to the correct lines
5. The aggregate-level payment boundary checks every seller group; the buyer then pays once through the marketplace `PaymentMethod` (Default Channel)
6. After payment, core's `OrderSplitter` creates one seller Channel Order per seller from `MvOrderSellerStrategy.splitOrder`; `afterSellerOrdersCreated` routes payment to each seller
7. Each seller Order: exactly one seller Channel, seller's Razorpay credentials, `RazorpayCommercePlugin` routes and reconciles payment
8. Webhook verified, persisted, processed idempotently per seller Order
9. Payment confirmed → fulfillment/booking created per seller Order
10. Commission: 0%

### Prepaid flow — optional seller storefront

When a buyer is on a seller's own branded storefront (resolved via host→Channel mapping, ARCH-026, ADR-013 §6):

1. Session is in the seller Channel from the first request
2. Order contains only that seller's products (`SingleSellerOrderInterceptor` applies)
3. Seller's own `RazorpaySellerPaymentHandler` is used directly
4. `singleSellerOrderProcess` enforces the payment boundary
5. Webhook and fulfillment as above; Commission: 0%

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
5. Payment via seller Razorpay → stock allocated → seller creates a Fulfillment with `trackingCode` (native `manual-fulfillment`) → `Shipped` → `Delivered` (seller-reported; `FulfillmentStateTransitionEvent` triggers review eligibility check in `ReviewsPlugin`)
6. Review eligibility: payment settled, line not cancelled, and full purchased quantity covered by FulfillmentLines in `Delivered`. Evaluated per OrderLine and quantity on the split seller Order, not the aggregate Order state. Partial fulfillment → eligible only for the delivered portion
7. Returns/refunds seller-managed in 1.x

### Single-seller checkout

Two distinct controls in `SellerMarketplacePlugin/checkout/`, each with a changed scope:

| Control | Vendure hook | Applies to | Role |
|---|---|---|---|
| `SingleSellerOrderInterceptor` | `OrderInterceptor` | **Seller Channel Orders only** (optional seller storefronts). Must **not** apply to Default Channel aggregate Orders | Early rejection of mixed-seller carts on seller storefronts |
| `singleSellerOrderProcess` | `OrderProcess.onTransitionStart` | Entry to `ArrangingPayment`, `PaymentAuthorized`, `PaymentSettled` on each **split seller Channel Order** | **Payment boundary.** Rejects empty orders, any `POSTPAID_SERVICE` line, lines without exactly one seller Channel, sellers not `canAcceptPrepaidPayments` |

Mixed-seller aggregate Default Channel Orders are expected and correct; the payment boundary runs on the aggregate per seller group before payment, and the split into seller Orders happens after payment.

> **Known gap (verified 7–8 Dec 2026):** `SingleSellerOrderInterceptor` currently rejects mixed-seller adds unconditionally. It must be relaxed or scoped to seller Channel Orders. `singleSellerOrderProcess` currently requires exactly one seller on the Order; it must become a per-seller-group check on the aggregate (the split happens only after payment), keeping the single-seller form for seller-Channel Orders.

### Storefront topology (ADR-013)

| | Marketplace storefront | Shared seller storefront (optional) |
|---|---|---|
| Channel | Default Channel (fixed) | Per request host, from a server-side allow-list |
| Scope | Discovery, cart, **full checkout** | Seller-branded catalogue, account, cart, checkout, orders, reviews |
| Cart | **Yes — Default Channel aggregate Order** | Seller Channel Order |
| Routing | Nginx → marketplace deployment | Nginx → one shared deployment for all seller hosts |
| Payment | Marketplace `PaymentMethod`; `RazorpayCommercePlugin` routes per split seller Order | Seller's own `RazorpaySellerPaymentHandler` |

Unknown seller host → 404, no Vendure call. Browser-supplied Channel tokens (header or `?vendure-token=`) are stripped. Raw `/shop-api`, `/admin-api`, `/dashboard`, `/mailbox` and `/graphiql` pass-through is not active on seller hosts. Release gate **M-CHECKOUT** must pass before the marketplace cart is live; release gate **G-STORE** must pass before any seller host serves buyers.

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
- Private buyer bookmarks (the storefront may call it Wishlist)
- No seller notification
- One row per Customer and Product, logged-in Customers only, Shop API only, not Channel-aware, no counts exposed (ADR-004, amended 14 Dec 2026)

### Reviews
- **Who may review**: only logged-in storefront customers, for products and services; reading approved reviews is public (ADR-004, amended 11 Dec 2026; DEC-060)
- **Prepaid services**: eligibility after service-specific completion evidence; completion workflow (seller-reported + buyer confirm/dispute) is an open gate (ADR-004)
- **Prepaid physical goods (ADR-011)**: eligibility when payment is settled, line is not cancelled, and the full purchased quantity of the OrderLine is covered by FulfillmentLines in `Delivered`. Evaluated per line and quantity, not per aggregate Order state; for multi-seller checkout, evaluated on the split seller Order. In 1.x, `Delivered` represents seller-reported delivery via `manual-fulfillment`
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
- Persistent rooms per Channel: the plan grant's `roomSlots`, bounded by the `maxBbbRoomsPerSeller` safety ceiling (replaces the former fixed five-room ceiling; ADR-006 amendment, DEC-088)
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

### Custom list queries and list pages (DEC-098)

Checked against the installed Vendure 3.9.0 (`generate-list-options.js`, `list-query-builder.js`, the Dashboard's `paginated-list-data-table.tsx`). This applies to every custom plugin (seller marketplace, BigBlueButton, reviews, favorites, and any later one), in the Admin and Shop APIs.

**Backend**

1. **Declare only the list type.** A query returning a page of records returns `type XList { items: [X!]!  totalItems: Int! }` with `implements PaginatedList`, and declares no `skip` or `take` of its own. Vendure adds `options: XListOptions` (`skip`, `take`, `sort`, `filter`, `filterOperator`) and generates `XSortParameter` and `XFilterParameter` from the scalar fields of the GraphQL type `X`. Do not declare these inputs by hand.
2. **Pass `options` through.** The resolver takes `options` and calls `ListQueryBuilder.build(Entity, options, { ctx, where: { … } })`. Sorting, filtering and paging then run in the database, and `totalItems` counts all matches before paging.
3. **The type is the allowlist.** A field can be sorted and filtered if and only if it is a field of the GraphQL type. Adding a field to the type therefore also makes it searchable, so do not add a field the caller should not see. Do not use `customPropertyMap` or `orderBy` extensions without a review.
4. **Scope is not the client's.** Channel scope, ownership and permission checks go in the `where` (or `channelId`) of the `build` call. Vendure combines client filters with that condition by AND, so an `_or` filter cannot widen it (checked on a scratch server for `serviceEnquiries`: an `_or` over names in two seller Channels returned only the active Channel's rows). Test this for each new list.
5. **Honour what you advertise.** A type that implements `PaginatedList` gets `options` whether or not the resolver reads it, so the resolver must read it. A list that cannot support sort and filter does not implement `PaginatedList`; it keeps its own small options input.
6. **Limits.** Core rejects a `take` above `adminListQueryLimit` (core default 1000) or `shopListQueryLimit` (core default 100) with a `UserInputError`; we set neither. Dashboard lists ask for at most 100. Keep a smaller cap where a list is expensive.
7. **Compatibility.** Existing operations with `skip` and `take` arguments keep them for existing callers while they also honour `options`; `options` wins when both are sent. `serviceEnquiries` and `disputedPostpaidEnquiries` were changed this way (DEC-098). `myServiceEnquiries` (Shop API) has the same gap and is changed separately.
8. **Not covered.** Detail queries and small fixed sets (a taxonomy, a short settings list) need no paging. Lists that already hand-roll their options (BigBlueButton, reviews, favorites) stay as they are until a page needs sort or filter; migrate the list then, in its own change.

**Dashboard**

1. A page that lists a `PaginatedList` uses `PaginatedListDataTable`, with the page's own state for page, page size, sorting and filters. The component sends `options` itself, debounces its search box by 500 ms, and fetches only the visible columns. A search term only filters if the page maps it to a filter in `onSearchTermChange`; the input alone does nothing.
2. The component needs a typed document: build the query with `graphql()` from `@/gql`, not a string passed to `api.query`. Pages that still use string queries stay until they are migrated. `graphql-env.d.ts` comes from the Dashboard build; commit its diff only when the Admin API schema changed.
3. The page owns the page number, so it resets to the first page when sorting, filters or the search term change. Check this in a browser, with search, sort and paging used together.
4. Keep the table's page-size options; do not override them. The Dashboard offers 10, 20, 30, 40 and 50.
5. List pages render under `ActiveChannelBound` (DEC-092) as before. A list that is not paged on the server (for example `sellerVerificationQueue`, which returns an array) is acceptable only while the set is small and bounded, and the page says it filters in the browser.
6. Changing a list to this standard does not change permissions or business rules.

---

## 11. Release baseline

| Release | Scope | Exclusions |
|---|---|---|
| **1.0** | Email-verified seller application → auto-provisioned Seller/Channel (ADR-008); seller category selection and Collection/Facet assignment (ADR-012, proposed); marketplace storefront with Default Channel cart and checkout, `MvOrderSellerStrategy`, per-seller shipping, marketplace `PaymentMethod`, release gate M-CHECKOUT (ADR-013); optional shared seller storefront with host→Channel mapping, release gate G-STORE (ADR-013); admin suspend/delete; listings; ServiceEnquiry; favorites; prepaid reviews; one free room (45 min/day default, 1:1, dashboard-configurable caps); single BBB server; usage ledger | Persistent rooms, grants, pools, recordings, postpaid reviews, phone OTP verification (deferred), onboarding payment (none), seller storefront is optional |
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
| Marketplace aggregate checkout gate M-CHECKOUT (`MvOrderSellerStrategy`, per-seller shipping, marketplace `PaymentMethod`, split Order payment routing — ADR-013) | 1.0 | Engineering / Finance |
| Marketplace payment design: routing to seller Razorpay, settlement, partial failures, refunds, webhook reconciliation, zero commission | 1.0 | Product / Finance / Engineering |
| Optional seller storefront host→Channel mapping and release gate G-STORE | 1.0 | Engineering |
| Custom-domain onboarding (DNS verification, TLS), host naming, cross-host SSO, canonical host | 1.0–1.1 | Operations/Product |
| COD, GST invoicing/GSTIN, e-commerce consumer-rule display, returns/refunds, courier integration | 1.1 | Product/Legal/Finance |
| Minor/guardian consent and DPDP responsibilities | 1.0 | Legal |
| Option B platform purchase identity spike | 1.1 | Engineering |
| Room grant term, price, tax, refund policy | 1.1 | Finance/Legal |
| BBB capacity load tests: one meeting, one Channel's meetings together, several Channels (100+5 is an untested future ceiling; ADR-006, DEC-088) | 1.1 | Engineering/Operations |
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
- Production background jobs run on a Redis-backed BullMQ queue with `noeviction` and AOF, in a worker process separate from the server; job payloads carry identifiers only; Redis is never the system of record (ADR-019)
- Production assets live in S3-compatible object storage, with startup failing if it is not configured; public and private files use separate buckets (ADR-019)
- Before a second server instance runs: shared Redis cache, Redis-backed rate-limit counters, and the Channel-cache delay are handled (ADR-019 §3)

---

## 14. Change governance

1. This document is the canonical architecture
2. Material changes require ADR before implementation
3. Do not reopen accepted decisions without superseding ADR
4. ADRs are numbered sequentially from ADR-001 (renumbered 2026-12-04; the old DRAFT set and the external ADR-058 reference were removed). Next available: ADR-021
5. `ARCH-xxx` identifiers are invariants **inside this document**, not separate files. ADR text cites them; they are not independently versioned

---

## References

- Vendure: <https://docs.vendure.io> · LLM index: <https://docs.vendure.io/llms.txt>
- Vendure source: <https://github.com/vendurehq/vendure>
- Multi-vendor example: <https://github.com/vendurehq/vendure/tree/master/packages/dev-server/example-plugins/multivendor-plugin>
- BBB API: <https://docs.bigbluebutton.org/development/api/>
- PILOS reference: <https://github.com/THM-Health/PILOS>

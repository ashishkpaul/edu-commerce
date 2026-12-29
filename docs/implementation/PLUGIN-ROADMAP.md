# Plugin Roadmap — What Must Exist for Production

**Date:** 11 December 2026  
**Basis:** the docs on `main` after PR #22, checked against `apps/server/src/plugins` and `vendure-config.ts` on the same day  
**Governing docs:** [ARCHITECTURE.md](../architecture/ARCHITECTURE.md) §4, §11, §12; [AI-GUIDE.md](AI-GUIDE.md); [DECISION-REGISTER.md](../governance/DECISION-REGISTER.md); [ADR-020](../adr/ADR-020-fulfilment-dispatch-plugin.md)

This page answers one question: which Vendure plugins does the project still need, in what order, and what blocks each. It does not decide anything; each plugin's behaviour is decided in its ADR. Update it when a plugin ships or an ADR changes.

---

## 1. At a glance

| # | Plugin | In code today | ADRs | Depends on | Release | Blocked by |
|---|---|---|---|---|---|---|
| 1 | `SellerMarketplacePlugin` | **Partly built** (about 7.1 k lines of TypeScript, 53 files) | 001–004, 008, 009, 011–013, 015, 016 | Vendure core | 1.0 → 1.1 | See §3 |
| 2 | `RazorpayCommercePlugin` | **Partly built** (Tasks 12.1 to 12.4 and inbox recovery implemented and tested; 12.5 and 12.6 held behind flags, DEC-069) | 003, 013 §2 and §5, 014 | 1 | 1.0 (payments) | Marketplace payment design gate |
| 3 | `FavoritesPlugin` and `ReviewsPlugin` (two plugins under `buyer-engagement/`, DEC-075) | **Implemented** (Favorites, Task 13.1, DEC-071; reviews, Tasks 13.2, 13.3, 13.5 and the postpaid read side of 13.4, DEC-072; prepaid service completion and guest-enquiry claim stay gated; reference reviews plugin **not reusable as is**, §3.3) | 004 | 1 | 1.0 | Checkout and fulfilment evidence |
| 4 | `BigBlueButtonPlugin` | **Partly built** (Tasks 14.1 to 14.3 and the portal Dashboard pages; join, webhook, completion and the seller "my room" page are not, §3.4) | 005, 006 | 1, later 2 | 1.0 free room; 1.1 rooms | BBB server, capacity testing |
| 5 | `AdminSocialAuthPlugin` | Not started | 010 | 1 (provisioned sellers) | 1.0 | None; Task 2.9 |
| 6 | `FulfilmentDispatchPlugin` | Not started | 017, 020 | 1, `fulfilment-contracts` | 1.1+ | ADR-017 gates; pilot zone |
| 7 | `PortalServicesPlugin` | Not started | 014 | 1, 2, 4 | After 1.1 | Finance and Legal gates in ADR-014 |
| — | `CustomerAvatarPlugin` | Registered | none | — | — | Kept, see §6 |
| — | `MixedFulfillmentPlugin` | **Deleted 12 Dec 2026** (DEC-064) | ADR-011 §7 | — | — | None |

So the target is **seven custom plugins** (one partly built, six to build), plus the standard Vendure packages in §4.

---

## 2. Dependency rules

```
                       Vendure core
                            │
                 SellerMarketplacePlugin
        ┌───────────┬───────┼──────────┬─────────────┐
        │           │       │          │             │
 RazorpayCommerce  BuyerEng  BBB   AdminSocialAuth  FulfilmentDispatch
        │           ▲       │                          │
        │           └───────┼──── fulfilment-contracts─┘   (events and enums only)
        └──────────┬────────┘
                   ▼
            PortalServicesPlugin   (reads entitlements and payments; writes only its own ledger)
```

- Plugins talk through DTOs and domain events; none writes another's tables; no cycles (ARCHITECTURE §4).
- `fulfilment-contracts` has no imports of any plugin (ADR-020).
- Every custom plugin needs a Vendure-first justification before build: the native capability, configuration or extension point checked, the tier in [VENDURE-ALIGNMENT](../architecture/VENDURE-ALIGNMENT.md), and the gap that remains ([VENDURE-PLUGIN-TESTING](../testing/VENDURE-PLUGIN-TESTING.md) §1, §5). Plugins already built are not re-opened by this rule; it applies to new work and to the next change of an existing plugin.
- Every plugin follows ADR-019: jobs carry identifiers only and are idempotent, and Redis is never the record.

---

## 3. Plugin by plugin

### 3.1 `SellerMarketplacePlugin` — finish and extend

**Done and verified (AI-GUIDE status, 6 Dec):** seller application and OTP, auto-provisioning, `ServiceEnquiry` workflow, hourly application expiry, login-attempt monitoring, hardened startup, 36 unit and security tests. **Added 12 Dec:** the seller pickup profile and nightly category reconcile (DEC-067), plus a catch-up migration for tables and columns that earlier commits added without one.

**Still to do inside it, in dependency order:**

| Work | ADR | AI-GUIDE | Notes |
|---|---|---|---|
| ~~Remove the retired review handler; superadmin `deleteSeller` and quota UI~~ | 009, 008 §4 | 2.6, 2.7 | **Done** (commits `8ec8c18`, `febd752`) |
| Seller categories: ~~role narrowing, `SellerCategory`, provisioning step~~, ~~propagation~~ | 012 | 4.1–4.5 | **Code done** (role narrowing, entity, service, admin API, dashboard, nightly reconcile + on-demand sync). ADR still Proposed; **no categories are seeded** (platform data), `SellerCategoryFacetRule` (§9) not built |
| Marketplace aggregate checkout (`MvOrderSellerStrategy`, per-seller shipping) | 013 §1–5 | 6.0 | Seller strategy, shipping checker/assignment, stock allocation exist; release gate M-CHECKOUT still needs the payment handlers (plugin 2) |
| Physical goods: classification, readiness, shipping eligibility, review eligibility | 011 | 5.2–5.5 | Needs checkout first |
| Pincode reference data, tax profile, service areas, reliability events | 015 | 8.1–8.5 | Enforcement waits for Legal gates |
| Delivery estimate calculator and binding promise | 016 | 9.1–9.2 | After pincode data |
| ~~`SellerPickupProfile` and the seller GPS capture screen~~ | 017 §8.4 | 10.1 | **Done** (DEC-067): entity linked to the seller StockLocation, Admin API, dashboard page, derives `shipFromPostalCode`. Stays here (ADR-020 §2) |

**Watch:** this plugin is the one most likely to become unwieldy. If a module needs splitting later, raise an ADR before moving code.

### 3.2 `RazorpayCommercePlugin` — the critical path to taking money

Scope per ARCHITECTURE §4 and §6 and ADR-013 §2 and §5: platform `MarketplacePaymentHandler` on the Default Channel, seller `PaymentMethodHandler` for the optional seller storefront, secret configuration, webhook inbox, reconciliation, refunds. This is "a substantial new component", not a port of Vendure's multi-vendor example. **Blocker:** the marketplace payment design gate (routing to seller accounts, settlement, partial failures, refunds, zero commission) is still open (ARCHITECTURE §12). AI-GUIDE Phase 12 holds the task prompts as flag-off drafts until the gate closes.

**Logic adopted from the reference plugin** (study only, see §3.8; the code is rewritten here, not copied). Each item is a design rule for Phase 12:

| # | Rule | Why |
|---|---|---|
| P1 | Two handlers, one per money flow: a platform handler for the aggregate Default Channel Order (Flow A) and a per-Channel handler for the seller storefront (Flow B). A `paymentPurpose` custom field on the Order marks which flow may pay it, and each handler rejects the other's orders | Stops an order created for one flow being paid through the other's credentials |
| P2 | Creating a gateway order fails closed. Require an authenticated user; the Order must be in the request Channel, belong to the active user, be in `ArrangingPayment`, and have a total above zero. Decrypt gateway secrets only after that ownership check passes | No secret is touched for an order the caller does not own |
| P3 | Settlement re-reads provider truth, never the browser. Fetch the provider order and payment; require the stored binding (`receipt` or `notes.vendureOrderCode`), an exact amount and currency match, and `captured` status (an `authorized` payment is captured first). The browser's signature is checked as HMAC-SHA256 of `order_id\|payment_id`, constant-time compare | A forged or replayed callback cannot settle an order |
| P4 | A provider payment id may settle exactly one Vendure Payment. Check `transactionId` uniqueness globally, because Vendure's `Payment` entity is not Channel-aware | Cross-Channel replay protection |
| P5 | Credentials are AES-256-GCM encrypted at rest with a `*_PREVIOUS` key for rotation; the account record carries `status`, `isEnabled` and `verified`; secrets never appear in logs, errors or GraphQL | Matches ADR-008 hardening and ADR-015 |
| P6 | Webhooks: Channel-token routes only for seller accounts; verify the HMAC over the raw bytes before parsing; require the provider event id; persist an immutable, Channel-aware inbox row; enqueue only the row id (ADR-019); return a non-2xx when the database write fails so the provider retries | Persist-before-process; no lost or duplicated events |
| P7 | A worker claims pending or lease-expired inbox rows atomically, stops after a maximum attempt count and raises an operations alert, re-reads provider truth, and settles through the same handler path as the browser. Events other than `payment.captured` are stored but never settle or reverse | One settlement path; no second code route to maintain |
| P8 | Create the worker's `RequestContext` with the Channel token string, not an ID | Vendure resolves the Channel from the token; the reference project hit this bug (its DL-029) |

**Not in the reference, and the main new work here:** refunds (`createRefund` per seller Order, reversing the buyer charge and the seller transfer together, ADR-013 §8), Razorpay Route linked accounts and one transfer per split seller Order, partial failure handling (one transfer fails while others succeed), and a reconciliation task that compares provider settlements with ledger rows. The reference handles single-merchant payment only. Its subscription and tenant billing parts are out of scope.

**Vendure contract to follow** ([payment-method-config-options](https://docs.vendure.io/current/core/reference/typescript-api/payment/payment-method-config-options.md), [Payment core concept](https://docs.vendure.io/current/core/core-concepts/payment.md)): `createPayment` and `settlePayment` are required; `cancelPayment` (since 1.7.0), `createRefund` and `onStateTransitionStart` are optional. Return `Settled` for a one-step capture or `Authorized` for the two-step flow. If `createRefund` is omitted an administrator must settle refunds manually, which the zero-commission, per-seller model cannot accept, so it is required here. The payment doc covers webhooks only for hosted pages (validate the callback with a pre-shared secret); everything in P6 and P7 is therefore our policy (tier D), not Vendure behaviour.

### 3.3 `FavoritesPlugin` and `ReviewsPlugin`

Two independent plugins in `apps/server/src/plugins/buyer-engagement/` (`favorites/` and `reviews/`, DEC-075). Private favorites, reviews gated by completion evidence, postpaid buyer-confirmed reviews, moderation (ADR-004). Review eligibility for shipped goods reads the delivery-outcome event from `fulfilment-contracts` and the ADR-017 §5 minimum, not Dispatch's tables. Small compared with plugins 1, 2 and 4. AI-GUIDE Phase 13 holds the task prompts (gated, see below).

**Can the reference reviews plugin be used as it is? No.** It is a general product-review product (about 64 TypeScript files; the reviews code itself is roughly 4,400 lines before its Angular and Dashboard UI). Five conflicts with our decisions:

1. **Eligibility is order-level.** It accepts an Order in `Delivered` or `Shipped`. ADR-004 requires per-OrderLine quantity coverage by FulfillmentLines in `Delivered` with evidence, evaluated on the split seller Order (ADR-013 §8). `Shipped` is never delivery evidence.
2. **No service or postpaid path.** It has no completion record, no single-use buyer-confirmation token and no "payment not verified" label.
3. **Product only.** Services are Products in our catalogue and are the larger half of the marketplace; eligibility differs by classification (ADR-003, ADR-011).
4. **Scope.** It carries rewards and incentives, votes, anti-fraud scoring, email review requests and per-customer deletion hooks into another module of that project. None of those is in an accepted ADR, and rewards for reviews need a Legal decision of their own.
5. **Foreign coupling and age.** It imports that project's own customer-deletion module, targets an older Vendure line (its README says 3.5.x), and ships an Angular `ui/` extension that this project has retired in favour of the React Dashboard.

**Logic adopted** (rewritten, not copied):

| # | Rule |
|---|---|
| R1 | **Logged-in buyers only.** Every review mutation is `@Allow(Permission.Authenticated)` and also checks `ctx.activeUserId` and resolves the Customer from it; a guest or unauthenticated call returns an error and writes nothing. Reading published reviews stays public. This is the rule the user asked for, recorded in ADR-004 (amended 11 Dec 2026) and DEC-060 |
| R2 | One review per eligible OrderLine (or per eligible completed enquiry), enforced by a database unique index, not only by a service check |
| R3 | The review's Channel is derived server-side from the target's seller Channel, never from client input (ADR-004 ServiceEnquiry rule); the entity is Channel-aware and keeps a scalar `channelId` for indexed queries |
| R4 | Moderation states `PENDING → APPROVED \| REJECTED`, plus `REPORTED` for buyer reports; seller Roles can moderate only their own Channel's reviews and may add one public reply; superadmin sees all |
| R5 | Aggregate rating and count are computed from approved reviews and cached with an invalidation on every moderation change; the numbers on a listing never include pending reviews |
| R6 | Eligibility is a small strategy with two implementations (goods, services) behind one interface, so a later provider lane changes one class. The strategy returns a reason code, never only a boolean, so the storefront can say why a review is not available |
| R7 | Emit versioned domain events (`ReviewSubmitted`, `ReviewApproved`) for notifications; no email logic inside the review service |
| R8 | Favorites stay a separate private table with no seller visibility and no effect on eligibility (ADR-004); rules F1 to F9 below |

**Favorites (the wishlist), from the Vendure wishlist example.** Yes, the wishlist belongs in this plugin and is already in scope as Favorites (ADR-004, Task 13.1); it needs no new plugin. The example (`packages/dev-server/example-plugins/wishlist-plugin` in the Vendure repository, about 200 lines, the plugin built in Vendure's "first plugin" tutorial) is **study only**: the structure is adopted, the code is rewritten here, and nine rules differ from it on purpose (DEC-070).

| # | Rule | Example does | Why ours differs |
|---|---|---|---|
| F1 | Save a **Product**, not a variant | Saves a `ProductVariant` | Services are Products too (ADR-003), and the variant is chosen at purchase |
| F2 | Own table with a unique index on Customer and Product | A list relation custom field on `Customer`; the duplicate check is only in service code | Two concurrent adds can both pass a service check; a unique index cannot. A separate table also leaves the `Customer` table alone |
| F3 | Customer comes from `ctx.activeUserId`, never an argument; `@Allow(Permission.Authenticated)` plus the session check | Same session lookup, but `Permission.Owner` | Matches review rule R1 and ADR-004, so one helper serves favorites and reviews |
| F4 | Add and remove are idempotent and safe under concurrency | Idempotent only by a read-then-write check | Conflict-ignoring insert on the unique index; removing a missing row is not an error |
| F5 | Fail closed: only a missing session returns an empty or forbidden result | The list returns `[]` on **any** error | Swallowing errors hides a broken database as "no favorites" |
| F6 | Paged list and a per-Customer cap (default 500, plugin option) | Returns every item, no limit | Bounds the query and the table |
| F7 | Private: not Channel-aware, no Admin API field, no seller permission, no counts, no event for the seller plugin | Not addressed | ADR-004: favorites never reach a seller |
| F8 | Hide a Product that is disabled, deleted or not visible in the active Channel, but keep the row | Returns the variant as stored | The Product reappears if it comes back; the buyer never sees a dead entry |
| F9 | Remove rows on the Customer `deleted` event | Not addressed | Vendure soft-deletes Customers, so a database cascade alone never fires |

Not part of this task and not decided: guest favorites merged on login, and price-drop or back-in-stock notifications. Both would be new scope (the second also needs a notification-consent decision), so each needs its own ADR amendment first.

**Postpaid reviews and "logged in only":** `ServiceEnquiry.buyerCustomerId` is nullable today, so a guest enquiry has no account. The buyer-confirmation token proves the buyer received the completion request; the review itself is still submitted by a logged-in Customer whose id equals `buyerCustomerId`. A guest enquiry is **not** review-eligible until the buyer logs in and claims it by verified email match. That claim step is a new open gate in ADR-004.

**Prepaid service completion is decided (DEC-076):** attending a live session proves it. `BigBlueButtonPlugin` must publish `ServiceSessionAttendedEvent` (ids and seconds only, payload version 1, with a stable `attendanceId` so a repeat is ignored) with the seller Order line id the session was sold under. Nothing else in the review code changes when it arrives.

**Open gates before coding Phase 13:** postpaid token expiry, dispute procedure, and the Phase 6 checkout (seller Order lines must exist first).

### 3.4 `BigBlueButtonPlugin` — the education product, and the largest build

| Release | Scope |
|---|---|
| 1.0 | One free room (1:1, 45 min per day default, caps set in the Dashboard), single BBB server, usage ledger; free-room provisioning inside `provisionFromApplication` |
| 1.1 (scheduled after the 1.0 payments, reviews and free-room scope, DEC-064) | Persistent rooms, prepaid grants, room types, group meetings, server pools, consent-controlled recordings |
| 1.2 | Operations UX, pools, attendance history, alerts |

**Status (16 Dec 2026, DEC-077):** the data model, state machines, server secret encryption and the portal server API are built (AI-GUIDE Task 14.1). The free-room caps were already built in `SellerMarketplacePlugin` as the `marketplaceQuotas.*` settings, so this plugin reads them and defines none. 
**Status (17 Dec 2026, DEC-078):** the BBB client, the free room (created after the provisioning commit by event, with a scheduled backfill), the derived allowance and ledger, and the queued meeting creation are built (AI-GUIDE Tasks 14.2 and 14.3), tested against a fake BBB server only. B2, B7 and B11 are met; B9 (reconciliation) belongs to Task 14.5.
**Status (19 Dec 2026, DEC-085):** B4, B8 and B9 are built (Task 14.5): one completion function, a token-checked end callback saved before it is processed, and a reconciliation job that closes a meeting only when BBB confirms the end. `ServiceSessionAttendedEvent` (DEC-076) is not published by the free room, which has no buyer or order line; the prepaid rooms of release 1.1 publish it from the completion function.
**Status (20 Dec 2026, DEC-089):** the free room has an optional availability window (opening and closing time set by the seller). It gates new starts for the seller and attendees and clamps a new meeting to the closing time; it never starts a meeting and sends no email.

**Architecture accepted (19 Dec 2026, DEC-088, direction only):** paid plans with a seat pool shared by a Channel's rooms (ADR-006 amendment, ADR-014 §2a). Implementation remains gated by the prerequisites in those sections: the three load tests, the moderator-count check, paid server allocation and admission control, safe recovery for failed provisioning, plan-event reconciliation, the billing-Channel spike, the owner's separate approval of `PORTAL_SERVICE`, and Finance approval of prices, GST and cost per seat-hour. Scheduled sessions are unchanged and separate from plans; there is no auto-start.

Open gates: free-room polling and grace values, the three capacity load tests of the plan amendment (100+5 is an untested future ceiling), recording consent and retention, grant term, price and refund policy (ARCHITECTURE §12). Build in release order and keep services modular. AI-GUIDE Phase 14 holds the task prompts, release 1.0 first.

**Reference plugin size and what that means.** The reference BBB plugin is about 126 TypeScript files and 45,000 lines, of which roughly 13,700 are services, 7,500 end-to-end tests and 3,800 API code. Most of that is a different product (organisations and memberships, session templates, scheduled sessions, trials, attendance analytics, metered billing, subscriptions, the learning dashboard). Release 1.0 here needs only a small fraction of it. Do not port the plugin; pick the rules below.

**Logic adopted for release 1.0** (rewritten, not copied):

| # | Rule |
|---|---|
| B1 | A room is a small state machine (`Idle → Provisioning → Active → Failed`) with an optimistic `version` column; a meeting has its own states (`Pending → Provisioning → Active → Completed`, with `Failed → Pending` for retry). Illegal transitions throw |
| B2 | Provisioning runs in a queue worker, started only after the database transaction commits (never from inside it), is idempotent, and re-reads state before calling BBB (ADR-019 job rules) |
| B3 | Reservation is a short transaction. A durable, immutable allowance record (reference name: capacity grant) is created at reservation; usage is an append-only ledger with a unique `(meeting, grant)` key; corrections are `BbbUsageAdjustment` rows (ADR-005) |
| B4 | **One completion path.** Every way a meeting can end (webhook, poll, admin action, reconciliation) calls one idempotent completion function under a pessimistic lock on the meeting row; running it twice changes nothing |
| B5 | Join URLs are derived per request and never stored. Check room liveness with `getMeetingInfo`, not `isMeetingRunning` (ADR-005 already says to confirm end that way) |
| B6 | **Authorization before provisioning.** One room-access policy (pure functions) is used by both the "can I see this room" preview and the join action, so the two cannot drift, and a denied user can never cause a meeting to be created |
| B7 | Daily free allowance has exactly one writer. The day boundary is `Asia/Kolkata` (ADR-005, 45 minutes), values come from the settings store, and an exhausted allowance denies a new meeting (fail closed) |
| B8 | Webhook auth: Bearer or checksum header with a constant-time compare, a configurable checksum algorithm (default SHA-256), no secret ever logged, and `401` on a bad signature so a misconfigured server does not trigger a retry storm. Persist the event before processing it |
| B9 | Reconciliation acts only on a **confirmed** remote end. A BBB outage or an unverifiable checksum means skip and alert, never close. A grace period and a maximum-duration billing ceiling bound the damage of a missed end event |
| B10 | Server choice (needed from 1.1 pools; 1.0 has one server): filter to enabled and healthy servers first, prefer servers under capacity with fresh load data, rank by utilisation, break ties with jitter, and alert when only an over-capacity server is left |
| B11 | Recording flags come from one function. Free-room meetings always send `record=false`; for rooms that may record, the moderator can always stop and restart recording, so auto-start never traps anyone in a recording |
| B12 | Server secrets are encrypted with AES-256-GCM and never returned over GraphQL |

**Deliberately not adopted:** organisation and membership entities (our tenancy is Seller to Channel, ADR-001), metered billing and subscriptions (ADR-014 owns revenue), the learning dashboard, session templates, and the reference project's 60-minute free tier (ours is 45 minutes per day, ADR-005).

### 3.5 `AdminSocialAuthPlugin`

Google login for already-provisioned sellers; email must match exactly one Administrator; never creates accounts; native password kept (ADR-010, DEC-026). AI-GUIDE Task 2.9, "after 2.4 is stable", and 2.4 is done, so it can start any time. Dashboard login hosting needs a spike first (VENDURE-ALIGNMENT).

### 3.6 `FulfilmentDispatchPlugin`

Provider interface, handlers, `DispatchRequest`, signed inbox, transition worker, handover code, drop pin, zone configuration, reconciliation and operations page for the local delivery lane (ADR-017, ADR-020). Pilot scope is fixed in ADR-017 §8: prepaid only, an explicit pincode allowlist (candidate 136118), `local-hub` and `manual`, 2 to 3 riders, free to the buyer. ADR-016 estimate zones do not establish dispatch serviceability. National/inter-city and international courier integrations are separate future provider adapters under the Saa9vi Shipping strategy; they are not part of the Driver Platform. Needs, first: plugin 1's physical goods, pincode data and delivery promise; the driver-service amendment (in its own repository); ADR-019's queue and storage. AI-GUIDE Phase 10.

**Gates before code (owner direction recorded 25 Dec 2026):** (1) Saa9vi approved Option A on 25 Dec 2026: the driver service remains facts-only and never accesses Vendure. The gate is now **Driver Platform acceptance of ADR-001 and the cross-repository integration contract in `saa9vi-driver-platform`**, which supersedes the earlier ADR-012 amendment gate (`driver-micro-services` was used as read-only reference and as the target of a proposed ADR-012 profile, driver PR #1, open and never accepted; see the note at the top of the contract amendment). The Saa9vi owner must separately confirm whether ADR-001 acceptance closes the Option A direction. (2) Saa9vi has approved a dedicated service-to-service dispatch API (create/cancel), scoped credentials, signed timestamped requests, `dispatchRequestId` idempotency and a durable dispatch reference; Engineering must finalize the route/schema/credential lifecycle and the driver repository must implement it. (3) Saa9vi has approved `CANCEL_REQUESTED` for cancellation after `ACCEPTED`; provider acknowledgement precedes Fulfillment cancellation. `RETURNED` is evidence only until ADR-011 defines return and stock restoration. (4) The canonical event envelope/names and handover-code contract must be finalized across both repositories. (5) The worker marker and veto rules in ADR-017 §4 were proved on a Vendure 3.9.0 scratch server on 26 Dec 2026 (amendment draft §4); this gate is closed. (6) The pilot pincode list and Dashboard placement (ADR-020 gates) remain open. Plugin 1 and ADR-019's queue remain prerequisites.

### 3.7 `PortalServicesPlugin`

Rate card, per-seller overrides, append-only ledger, invoices, entitlements for BBB capacity, reach and ads, hosting plans (ADR-014, AI-GUIDE Phase 7). Last, because it sells things plugins 2 and 4 provide, and every price is blank until Finance signs off (DEC-053). `PortalServicesPlugin` owns the commercial records (purchase, payment, entitlement); each capability plugin owns its own operational grant and enforcement state, filled from versioned events and repaired by reconciliation. No plugin reads another plugin's entities or repositories.

### 3.8 Reference plugins (study only)

#### `saa9vi.com`

The owner's earlier project `ashishkpaul/saa9vi.com` has working plugins for payments, reviews and BigBlueButton. They are **study material**: the rules in §3.2 to §3.4 were picked from them and rewritten against our ADRs. No code is copied, the reference project has no licence file, and it targets older Vendure lines (3.5.x for reviews, 3.8.1 for payments), so a copy would also carry version drift.

| Reference plugin | Size | Reuse verdict | Why |
|---|---|---|---|
| `src/plugins/payments` | 26 files, about 4,200 lines | **Logic only** | Strong on gateway safety (P1 to P8) but has no refunds, no split or Route payments and no partial-failure handling, which is most of what ADR-013 needs |
| `src/plugins/reviews` | 64 files, about 24,600 lines including UI | **Not reusable as is; logic only** | Order-level `Shipped`/`Delivered` eligibility, product-only targets, rewards and vote features outside our ADRs, foreign module coupling, Angular UI (§3.3) |
| `src/plugins/bigbluebutton-plugin` | 126 files, about 45,000 lines | **Logic only** | A different product (organisations, billing, learning dashboard). Release 1.0 needs the state machines, one-path completion, webhook and reconciliation rules (B1 to B12) |

Rules for using a reference plugin: read it, write the rule down in the roadmap or an ADR, then implement against the ADR in this repository; every rule must be backed by a test here, not by the fact that the reference works. When a reference rule conflicts with an accepted ADR, the ADR wins and the difference is recorded here.

### Pinelab plugins (study only, MIT-licensed)

Studied on 12 Dec 2026 from `Pinelab-studio/pinelab-vendure-plugins` (`main`, read-only sparse clone): `vendure-plugin-qls-fulfillment` 3.4.0, `vendure-plugin-order-export` 2.1.0, `vendure-plugin-admin-social-auth` 2.4.2, `vendure-plugin-stock-monitoring` 3.1.3, `vendure-plugin-alerting` 1.1.0. All are small, use the React Dashboard and declare Vendure 3.x compatibility; **none was installed or run here**, so behaviour on 3.8.2 is unverified. They are MIT-licensed, so copying would be legal, but the project rule is unchanged (AI-GUIDE rule 8): read, write the rule down, implement here with tests.

| Plugin | Size | Verdict | Where our version lives |
|---|---|---|---|
| `qls-fulfillment` | about 3,500 lines apart from generated types | **Logic only.** A connector to a third-party warehouse that holds the stock, not a dispatcher | `FulfilmentDispatchPlugin` (ADR-017, ADR-020) |
| `order-export` | about 440 lines | **Logic only; dependency is an open owner decision** (below) | Seller Dashboard reports in `SellerMarketplacePlugin` (ADR-007), no new plugin |
| `admin-social-auth` | about 340 lines | **Logic only**; confirms the ADR-010 design and adds three hardening rules | `AdminSocialAuthPlugin` (ADR-010) |
| `stock-monitoring` | about 500 lines | **Logic only** | `SellerMarketplacePlugin` seller Dashboard and notifications (ADR-009, ADR-015 §4) |
| `alerting` | about 580 lines | **Logic only; dependency is an open owner decision** (below) | Operator alert routing in `vendure-config.ts` (ADR-019 §4) |

**QLS fulfilment (Q1 to Q6, W1).** In our case the warehouse is the seller's shop, which is also the seller's `StockLocation`, so Vendure holds the stock and nothing is mirrored from outside.

| # | Rule |
|---|---|
| Q1 | Push to the provider from a queued job with a small retry count; the job carries identifiers and the serialized request context only (ADR-019) |
| Q2 | A lane does nothing unless it is configured for that zone and seller (the reference's `getConfig(ctx)` returns nothing to switch a Channel off). ADR-017 §1 already does this per zone and seller opt-in |
| Q3 | On failure add a **private** order note with no personal data and publish a `DispatchFailedEvent`, so operations can monitor failures without reading logs |
| Q4 | Write the local record first and give the provider an idempotency key. The reference saves its order-to-QLS mapping after the remote create and swallows errors from that save, so a failed save can lead to a second remote order on retry. Ours: `DispatchRequest` exists before the call and the provider deduplicates (driver service `POST /deliveries`) |
| Q5 | Ops-only actions (retry dispatch, force re-send) sit behind a custom permission added through `authOptions.customPermissions` |
| Q6 | Several parcels for one order are several Fulfillments, each with its own `trackingCode`, not list fields on the Order |
| W1 | The pickup origin is the seller's `StockLocation`: `SellerPickupProfile.stockLocationId`, unique (ADR-017 §3) |

Not adopted from QLS: product and stock sync (our StockLocation is the source of truth); its rule that only the default stock location may hold stock (we have one per seller Channel under `MultiChannelStockLocationStrategy`); moving the Order straight to `Delivered` with `checkFulfillmentStates: false` (bypasses Fulfillments, per-line coverage and evidence levels, ADR-004 and ADR-017 §5); the shared secret in the webhook URL query string and synchronous processing without an event id (ADR-017 §4 is stricter).

**Order export, for a seller sales register and inventory movement report (E1 to E5).** The plugin is an admin-only date-range download with a permission and a pluggable strategy.

| # | Rule |
|---|---|
| E1 | A custom `ExportOrders`-style permission; the export runs in the request Channel only and fails if there is none, so a seller exports only their own Channel's orders |
| E2 | One strategy interface (name, content type, file extension, `createExportFile`), so reports are added as strategies and the controller never changes. Two strategies for us: a **sales register** with one row per seller-Order line, and an **inventory movement ledger** built from Vendure's stock movements per variant and StockLocation (movement types to be confirmed against the 3.8.2 stock-control docs) |
| E3 | Filter on `orderPlacedAt` between two dates. Rows come from **seller Orders**, never the aggregate (ADR-013 §8) |
| E4 | Not adopted: the reference builds the whole file inside the request into a local temp file, its sample strategy fails when the result exceeds one page, and it deletes the temp file only on stream `end`. Ours reads in pages, caps the date range, queues large exports as a job writing to the private bucket (ADR-019 §2) with a time-limited link, deletes the file on `close` and `error` too, and writes an audit row per export |
| E5 | Minimise personal data: no buyer phone or full address in a seller export unless a report needs it. Tax columns follow ADR-015 once decided. Money is converted from minor units in one place |

Open owner decision: installing `order-export` as a dependency (with our own strategies) is consistent with "reuse a community package before writing one", but it is a community package whose compatibility with 3.8.2 is unverified and whose controller builds files in-request. Default until decided: study only.

**Admin social auth (A1 to A5).** The reference matches ADR-010 closely, and shows the Dashboard login extension works in practice, which is the spike ADR-010 §5 asks for.

| # | Rule |
|---|---|
| A1 | Verify the Google ID token server-side with an audience check; match exactly one existing Administrator; zero or several is a rejection; never create an account (ADR-010 §3) |
| A2 | **Hardening the reference lacks:** require `email_verified` true in the token (the reference reads only `email`); compare emails case-insensitively; link the first login by email, store Google's stable `sub` as the external identifier, and match on `sub` afterwards so a changed or reassigned email cannot take over a seller account |
| A3 | Check seller status at login (provisioned and Channel `ACTIVE`; ADR-010 §3). The reference does not know about sellers |
| A4 | **Append** the strategy to `adminAuthenticationStrategy`. The reference resets the array to social-only, which would remove password login and breaks DEC-026 |
| A5 | Dashboard UI: `defineDashboardExtension({ login: { afterForm } })` loads the Google Identity Services script, calls the Admin API `authenticate` mutation through the Dashboard's `api.mutate` (which stores the session token) and then reloads to `/dashboard`. A public `GET` endpoint returns only the OAuth client id. Still to prove on 3.8.2, per ADR-010 §5 |

**Stock monitoring (M1 to M5).** A seller needs to know before stock runs out, because stock-outs after payment become seller cancellations (ADR-015 §4).

| # | Rule |
|---|---|
| M1 | **Edge-triggered alert:** publish a low-stock event only when available stock crosses the threshold (it was at or above and is now below), so a seller gets one alert, not one per order |
| M2 | React to stock movements of type allocation and negative adjustment only, through a queued job carrying ids; sales (fulfilments) do not change saleable stock |
| M3 | A per-variant threshold custom field with a fallback default. Ours: the fallback is a per-seller setting (settings store), not a global constant |
| M4 | A Dashboard widget lists variants below threshold, scoped to the Channel, with the id list cached per Channel for about a minute and cleared on every stock movement; variants that do not track inventory are ignored |
| M5 | Deliver the alert to the seller's Administrator by email through an ADR-009-style handler; never in the Shop API |

Cautions for M1 to M5: the reference sums stock over all StockLocations, which is right for one location per seller Channel and wrong if a seller later gets two; it reads `GlobalSettings.trackInventory`, which its own comment calls deprecated in favour of `Channel.trackInventory` (check 3.8.2); and the ADR-013 §8 stock-allocation point (aggregate or seller Order) must be decided first, or alerts fire twice or in the wrong Channel. Automatically pausing a listing at zero stock is not in the reference and is a separate decision.

**Operations alerting (L1 to L7).** The plugin turns Vendure events (and optionally log lines) into notifications: rules declared in `vendure-config.ts`, one queued job per notifier, webhook and email notifiers, deduplication of identical messages. Our ADRs already say "operations alert" in many places and ADR-019 leaves alert routing open; this is the missing delivery mechanism. It is for **operators**, not sellers: seller notices (low stock, new enquiry) stay with the `EmailPlugin` handlers of ADR-009.

| # | Rule |
|---|---|
| L1 | Alert rules live in `vendure-config.ts` and subscribe to **domain events** that each plugin publishes (`DispatchFailedEvent`, a settlement-held event, and so on). Feature plugins never import a notifier, so no plugin depends on another (ARCHITECTURE §4) |
| L2 | **Event alerts only.** No rule on log lines: the reference wraps the global logger, so any `error` log, which may carry an address, phone or token, would leave the system for a third-party webhook, and volume is hard to bound. Alert messages are built from identifiers and reason codes (ADR-017 minimisation, ADR-019) |
| L3 | One queued job per notifier, with the retry count set per queue (ADR-019 Task 11.1); the notify callback runs before enqueue, so it stays light |
| L4 | Deduplicate identical alerts inside a window so one outage is one page. **Defects to avoid in the reference:** the duplicate marker is stored before the send, so a retry of a failed send inside the window is dropped as a duplicate and the alert is lost; the marker is an in-memory map, so with several workers or after a restart it neither dedups nor survives; and its 32-bit hash can in rare cases suppress a different alert. Ours marks only after a successful send, keeps the key in Redis or the database and uses a stronger hash |
| L5 | Webhook notifiers need a request timeout (the reference's `fetch` has none, so a hung endpoint holds a job) and keep the URL, which is a secret, in an environment variable read in `vendure-config.ts` |
| L6 | The alerting plugin must be loaded in the server **and** the worker process, because each process only sees events it publishes itself (ADR-019 runs them separately) |
| L7 | A catalogue of alerts, each with an owner and a runbook line (below), is the contract; an alert nobody acts on is removed |

Alerts the ADRs already require (the catalogue seed; owner is Operations unless noted):

| Source | Trigger |
|---|---|
| ADR-017 §2, §6 | Dispatch failed after retries (`DispatchFailedEvent`) |
| ADR-017 §4, §8 step 9 | Event for an unknown or cancelled Fulfillment quarantined |
| PLUGIN-ROADMAP P7 | Payment inbox row reached its maximum attempts |
| ADR-022 D2 | Settlement invariant failed: aggregate held, no transfer created |
| ADR-023 | Platform Razorpay balance low before transfers start failing |
| PLUGIN-ROADMAP B9 | BBB unreachable or checksum unverifiable, so reconciliation skipped |
| ADR-019 §4 | Queue age, failed-job count, Redis memory and worker liveness: these are **infrastructure metrics** from the monitoring stack, not Vendure events, so this plugin does not cover them |

Open owner decision: installing `vendure-plugin-alerting` (MIT, 582 lines, 1.1.0, declares Vendure `>=3.2.0`, not run here) as a dependency versus writing the small event-to-notifier service ourselves. Because of the L4 defects and the logger wrapping, the default is study-only; if installed, use event alerts only and set the deduplication window to 0, which disables it and so avoids the dropped-retry defect, until a Redis-backed marker exists.


---

## 4. Standard Vendure packages (not custom plugins)

| Package | State | Why |
|---|---|---|
| `HardenPlugin`, `EmailPlugin`, `DashboardPlugin`, `DefaultSchedulerPlugin`, `McpPlugin` | Registered | As configured |
| `AssetServerPlugin` | Registered, local disk | Gains S3-compatible storage in production (ADR-019 §2) |
| `DefaultJobQueuePlugin` | Dev fallback only | `BullMQJobQueuePlugin` on Redis whenever `REDIS_HOST` is set, and required in production (ADR-019 §1, DEC-068) |
| `DefaultSearchPlugin` | Registered | Replaced by the Elasticsearch community plugin when pincode reach is built (ADR-015) |
| `RedisCachePlugin` | Not used | Needed before a second server instance (ADR-019 §3) |
| `GraphiqlPlugin` | Dev only | Disabled in production |

## 5. Not Vendure plugins

The Next.js storefront (`apps/storefront`, Phase 6 tasks); the `driver-micro-services` repository and its rider app; any seller or customer mobile apps (planned, no ADR yet); Cloudflare WAF and edge rate limits (Task 3.3). The Redis and object-storage services themselves are infrastructure (ADR-019).

---

## 6. Open housekeeping

- **`CustomerAvatarPlugin`** is kept (DEC-064). It adds a Customer `avatar` custom field (relation to `Asset`) and the authenticated `setCustomerAvatar` Shop mutation, which a bare custom field cannot replace because it accepts the file upload. Its duplicate `MarketplaceChannelAssignmentStrategy` class was dead code and was removed; the live one is in `seller-marketplace/checkout/`. Known follow-ups, none urgent: the storefront does not call the mutation yet, old avatar Assets are never deleted, and the uploaded Asset is assigned only to Channels that exist at upload time.
- **`MixedFulfillmentPlugin`** was deleted on 12 Dec 2026 (DEC-064): it was never registered and Vendure's native `manual-fulfillment` plus the ADR-017 provider handlers cover its job.
- **`MarketplaceRateLimitGuard`** stays. It limits per email address and per application, which Cloudflare's edge limits (per IP, Task 3.3) cannot express, so the two layers complement each other. It keeps its counters in memory, so move them to Redis before a second server instance (ADR-019 §3).
- **Deferred after the 1.0 payments, reviews and free-room scope (DEC-064):** ADR-006 persistent rooms, grants, pools and recordings; ADR-014 reach, ads and hosting plans together with the Elasticsearch community plugin, whose API is unverified against 3.8.2.
- **AI-GUIDE** has task prompts for plugins 1, 2, 3, 4, 5, 6 and 7. The prompts for plugins 2, 3 and 4 (Phases 12 to 14) are drafts that name their gates; refine them as each gate closes.
- Flag-controlled work is allowed before the legal gates close (shadow mode, read-only, flag-off), but nothing that charges, nets fees or enforces tax rules (ADR-014, ADR-015, ADR-018).

---

## 7. Suggested order

| Step | Work | Why this order |
|---|---|---|
| 1 | Plugin 1: finish 1.0 onboarding (2.6, 2.7); in parallel plugin 5 (2.9) | Small, unblocked |
| 2 | ADR-019 infrastructure (Phase 11): Redis queue, object storage | Required before launch; dispatch needs it |
| 3 | Plugin 1: categories (ADR-012) and marketplace checkout (ADR-013 §1–5) | Everything commercial needs checkout |
| 4 | Plugin 2: Razorpay, once the payment-design gate closes | Money cannot move without it |
| 5 | Plugin 3 and the BBB free room (plugin 4, 1.0) | Completes the 1.0 scope |
| 6 | Plugin 1: physical goods, pincodes, tax profile, delivery promise | 1.1 scope; prerequisite for dispatch |
| 7 | Plugin 6: dispatch pilot (flagged), with the driver-service amendment | After step 6 and step 2 |
| 8 | Plugin 4, 1.1: persistent rooms, grants, pools, recordings | Needs capacity testing |
| 9 | Plugin 7: portal services, after Finance and Legal gates | Sells what steps 4 and 8 provide |

Steps 1 and 2 can run in parallel with the legal work that gates steps 4, 6 and 9.

---

## 8. Sources

- [ARCHITECTURE.md](../architecture/ARCHITECTURE.md) §4 plugin layout and ownership rules, §11 releases, §12 gates
- [AI-GUIDE.md](AI-GUIDE.md) implementation status and phase prompts
- `apps/server/src/vendure-config.ts` and `apps/server/src/plugins/` (state on 11 Dec 2026)
- ADR-001 to ADR-020 as linked in [adr/README.md](../adr/README.md)
- Vendure reference: [PaymentMethodConfigOptions](https://docs.vendure.io/current/core/reference/typescript-api/payment/payment-method-config-options.md), [Payment core concept](https://docs.vendure.io/current/core/core-concepts/payment.md)
- [BigBlueButton FAQ](https://docs.bigbluebutton.org/support/faq/), read 19 Dec 2026: meetings exist only after the API `create` call and BBB is stateless about them (rules B1 and B2); the recording flag is set at create (B11); capacity guidance, the 80% CPU audio warning and the advice to stress test your own server (B10 and the capacity gates). Its statement that presenters have no recording button may predate current versions; B11's moderator stop and start comes from the reference plugin and is checked on our installed version first
- Reference plugins studied on 11 Dec 2026 (read-only): `saa9vi.com` repository, `src/plugins/payments`, `src/plugins/reviews`, `src/plugins/bigbluebutton-plugin`

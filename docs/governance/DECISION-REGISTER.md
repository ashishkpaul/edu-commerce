# Saa9vi Decision Register

**Authority:** [`architecture/ARCHITECTURE.md`](../architecture/ARCHITECTURE.md)

---

## 1. Accepted decisions

| ID | Decision | ADR | Releases |
|---|---|---|---|
| DEC-001 | Native Seller + Channel is seller boundary; no Tenant model | [ADR-001](../adr/ADR-001-seller-channel-tenancy.md) | All |
| DEC-002 | Focused plugins with explicit ownership (four at acceptance; seven in the target, see PLUGIN-ROADMAP §1) | [ADR-001](../adr/ADR-001-seller-channel-tenancy.md) | All |
| DEC-003 | Free registration; zero commission | [ADR-002](../adr/ADR-002-free-marketplace.md) | All |
| DEC-004 | No mandatory recurring Channel subscription | [ADR-002](../adr/ADR-002-free-marketplace.md) | All |
| DEC-005 | Prepaid settles to the seller's Razorpay merchant: directly on seller storefronts; in the marketplace the buyer pays the Default Channel `PaymentMethod` once and Razorpay Route / linked accounts settle each seller's share automatically (0% commission) | [ADR-003](../adr/ADR-003-service-commerce.md), [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md) | 1.0+ |
| DEC-006 | Postpaid = ServiceEnquiry, no Order/Payment | [ADR-003](../adr/ADR-003-service-commerce.md) | 1.0+ |
| DEC-007 | Default Channel aggregate Order may contain multiple sellers; the payment boundary is checked per seller group on the aggregate before payment; seller Orders (one seller each) are created by core's `OrderSplitter` after payment | [ADR-003](../adr/ADR-003-service-commerce.md) | 1.0+ |
| DEC-008 | Favorites private; reviews require completion evidence | [ADR-004](../adr/ADR-004-buyer-engagement.md) | 1.0+ |
| DEC-009 | Moderator and Attendee are distinct roles | [ADR-005](../adr/ADR-005-bbb-free-access.md) | All BBB |
| DEC-010 | One free room per Channel, created at provisioning (45 min/day default, 1:1, recording disabled); all quota numbers are superadmin-configurable dashboard settings set at launch | [ADR-005](../adr/ADR-005-bbb-free-access.md) | 1.0+ |
| DEC-011 | Usage recorded before any billing decision | [ADR-005](../adr/ADR-005-bbb-free-access.md) | All BBB |
| DEC-012 | Persistent rooms use prepaid grants, not subscriptions | [ADR-006](../adr/ADR-006-bbb-rooms-grants.md) | 1.1+ |
| DEC-013 | Meeting-to-server affinity immutable | [ADR-006](../adr/ADR-006-bbb-rooms-grants.md) | 1.1+ |
| DEC-014 | Recording consent-gated; minor/ineligible → whole meeting disabled | [ADR-006](../adr/ADR-006-bbb-rooms-grants.md) | 1.1+ |
| DEC-015 | Protected recording playback mandatory | [ADR-006](../adr/ADR-006-bbb-rooms-grants.md) | 1.1+ |
| DEC-016 | React Dashboard; PILOS as reference only | [ADR-007](../adr/ADR-007-dashboard-operations.md) | 1.2+ |
| DEC-017 | Seller onboarding is verify-then-provision (email OTP before any entity creation) | [ADR-008](../adr/ADR-008-seller-onboarding-auto-provision.md) | 1.0+ |
| DEC-018 | Email OTP is the sole onboarding verification; phone OTP deferred | [ADR-008](../adr/ADR-008-seller-onboarding-auto-provision.md) | 1.0+ |
| DEC-019 | Auto-provision on email verification; no manual review; admin suspend/delete as abuse control | [ADR-008](../adr/ADR-008-seller-onboarding-auto-provision.md) | 1.0+ |
| DEC-020 | No payment in seller onboarding | [ADR-002](../adr/ADR-002-free-marketplace.md) | 1.0+ |
| DEC-021 | ShippingMethod + StockLocation created at provisioning (retained per multi-vendor pattern) | [ADR-008](../adr/ADR-008-seller-onboarding-auto-provision.md) | 1.0+ |
| DEC-022 | Seller-provisioned notification replaces review email; `SELLER_NOTIFICATION_RECIPIENTS` replaces `SELLER_REVIEW_RECIPIENTS` | [ADR-009](../adr/ADR-009-seller-lifecycle-notifications.md) | 1.0+ |
| DEC-023 | Suspend/reactivate lifecycle emails to seller Administrator; delete = audit only | [ADR-009](../adr/ADR-009-seller-lifecycle-notifications.md) | 1.0+ |
| DEC-024 | Disposable-email-domain blocklist at application start; no consumer-provider allowlist (custom business domains allowed) | [ADR-008](../adr/ADR-008-seller-onboarding-auto-provision.md) | 1.0+ |
| DEC-025 | ~~No SSO for seller dashboard login~~ — **superseded 2026-12-05 by DEC-026**: social login accepted as a login method for already-provisioned sellers | [ADR-010](../adr/ADR-010-admin-social-login.md) | Superseded |
| DEC-026 | Google social login on the Admin API for provisioned/ACTIVE sellers; email must match exactly one Administrator; never creates accounts; native password retained | [ADR-010](../adr/ADR-010-admin-social-login.md) | 1.0+ |
| DEC-027 | Google reCAPTCHA v3 required on `startSellerApplication`; verified server-side inside the mutation (token as input field, minimum-score threshold); no standalone public verify mutation | [ADR-008](../adr/ADR-008-seller-onboarding-auto-provision.md) | 1.0+ |
| DEC-028 | Cloudflare WAF + edge rate limiting in front of `core.saa9vi.com` (OWASP ruleset, tight limits on onboarding routes); Oracle Cloud WAF only if Cloudflare is dropped | [ADR-008](../adr/ADR-008-seller-onboarding-auto-provision.md) | 1.0 |
| DEC-029 | One primary seller Channel per Seller in 1.x (`primaryChannelId`); application-enforced, not a DB constraint; supporting several Channels needs a superseding ADR | [ADR-001](../adr/ADR-001-seller-channel-tenancy.md) | 1.0+ |
| DEC-031 | Prepaid Orders (services and goods) are created and paid in the seller Channel context: via `OrderSellerStrategy` splitting for marketplace checkout, and via host-resolved seller Channel for optional seller storefront checkout | [ADR-003](../adr/ADR-003-service-commerce.md), [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md) | 1.0+ |
| DEC-035 | Two storefront deployments: marketplace (Default Channel, full cart and checkout using `OrderSellerStrategy`) and one shared seller storefront (optional, host→Channel mapped); no per-seller deployments in 1.x | [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md) | 1.0 |
| DEC-036 | Seller storefront resolves the request host via a trusted server-side exact-match allow-list to the seller Channel token; unknown/unmapped/disabled/suspended hosts fail closed; browser never selects the Channel; no Default Channel fallback in seller mode | [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md) | 1.0 |
| DEC-037 | Cache partitioning by Channel (explicit argument + Channel-scoped tags and revalidation), host-only hardened auth cookies, no raw gateway rewrites on seller hosts, Channel-aware email links | [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md) | 1.0 |
| DEC-038 | Release gate **G-STORE** (hostname mapping, cache isolation, cart/session) must pass before any seller host serves buyers; release gate **M-CHECKOUT** must pass before the marketplace cart is live | [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md) | 1.0 |
| DEC-039 | `MvOrderSellerStrategy` implements `OrderSellerStrategy`: `setOrderLineSellerChannel` returns each line's seller Channel; `splitOrder` returns the per-seller contents and core's `OrderSplitter` creates one seller Channel Order per seller after the aggregate is paid; each split Order contains only that seller's lines | [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md) | 1.0 |
| DEC-040 | `SingleSellerOrderInterceptor` applies to seller Channel Orders only (optional seller storefronts); it must not block mixed-seller adds in the Default Channel marketplace cart | [ADR-003](../adr/ADR-003-service-commerce.md), [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md) | 1.0 |
| DEC-041 | The payment boundary (`singleSellerOrderProcess` evolved into a per-seller-group check) runs on the Default Channel aggregate before payment, and in its single-seller form on seller-Channel Orders; a marketplace-level `PaymentMethod` is defined in `RazorpayCommercePlugin` for the Default Channel aggregate Order; seller `RazorpaySellerPaymentHandler` entries remain in seller Channels for optional seller storefronts | [ADR-003](../adr/ADR-003-service-commerce.md), [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md) | 1.0 |
| DEC-042 | `SellerScopedShippingEligibilityChecker` and `SellerShippingLineAssignmentStrategy` implement per-seller shipping in the aggregate Order; each seller's methods apply only to their own lines | [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md) | 1.0 |

### 1a. Proposed decisions (awaiting acceptance)

| ID | Decision | ADR | Releases |
|---|---|---|---|
| DEC-030 | `PHYSICAL_GOODS` listings: prepaid only, `SHIPPED` delivery mode, stock tracked, shipping line required; `serviceClassification` is the single source of truth and fails closed | [ADR-011](../adr/ADR-011-physical-goods.md) | 1.1+ |
| DEC-032 | Seller-scoped shipping eligibility checker; physical listings gated by `canListPhysicalGoods` (incl. explicit shipping configuration and ship-from postal code); native `manual-fulfillment`; `MixedFulfillmentPlugin` stays unregistered | [ADR-011](../adr/ADR-011-physical-goods.md) | 1.1+ |
| DEC-033 | Seller category chosen at registration (`categoryCodes`, server-validated); provisioning assigns the category's platform-owned Facets and Collections to the seller Channel inside the provisioning transaction | [ADR-012](../adr/ADR-012-seller-category-taxonomy.md) | 1.0+ |
| DEC-034 | Facet/Collection taxonomy is platform-owned: seller Role drops `*Catalog`, `*Collection` and `*Facet` write permissions; later taxonomy additions propagate via `syncChannel` job + nightly reconcile | [ADR-012](../adr/ADR-012-seller-category-taxonomy.md) | 1.0–1.1 |
| DEC-043 | Optional portal revenue services (BBB monthly capacity, per-order seller fee, paid reach and ads, hosting plans) share one `PortalServicesPlugin` foundation (rate card, per-seller overrides, append-only ledger, invoices, entitlements); every service is flag-controlled and off by default; sellers are charged, buyers never; no stored-value wallet | [ADR-014](../adr/ADR-014-portal-revenue-services.md) | 1.1+ |
| DEC-044 | Per-order marketplace fee: fixed amount per split seller Order, marketplace checkout only, charged to the seller, never the buyer; modes `SHADOW` (ledger only, first), `NETTED` (negative fixed `Surcharge` on the split seller Order in `afterSellerOrdersCreated`, recommended once Finance/Legal approves) and `INVOICED` (monthly invoice, fallback); idempotent ledger entry; per-seller override with history; no `Surcharge` on buyer-paid Orders | [ADR-014](../adr/ADR-014-portal-revenue-services.md) | 1.1+ |
| DEC-045 | Reach: location-bound listings default to the seller's **serviceable pin codes** (ship-from pincode plus a small free allowance); paid extra-pincode packs and district/state/national scopes; online/digital default national (decided 10 Dec 2026); `marketplaceSearch` built on Elasticsearch (community plugin, recommended for the reach phase) or on private `reach` Facet tokens with native search; sellers cannot edit reach data; one `isServiceable` function backs discovery and checkout. **Amended 9 Dec 2026 by DEC-048: replaces the 5 km radius** | [ADR-014](../adr/ADR-014-portal-revenue-services.md), [ADR-015](../adr/ADR-015-seller-compliance-and-operational-standards.md) | 1.2+ |
| DEC-046 | Paid placements (search boost, featured collection, banner) are labelled "Sponsored", sold at fixed prices per time window with fixed capped boost levels; campaign lifecycle `DRAFT → PENDING_PAYMENT → ACTIVE ↔ PAUSED → EXPIRED/CANCELLED`, active only from a settled payment; rank boost requires Elasticsearch (otherwise slots only); no bids, pay-per-click or seller balance in v1 | [ADR-014](../adr/ADR-014-portal-revenue-services.md) | 1.2+ |
| DEC-047 | Hosting plans: free platform subdomain, paid custom domain; DNS TXT ownership proof; derived host map; certificate issuance gated by the allow-list; expiry then grace then fail-closed 404; G-STORE before activation | [ADR-014](../adr/ADR-014-portal-revenue-services.md), [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md) | 1.2+ |
| DEC-048 | Local reach is by **serviceable pin codes**, not a radius: `PincodeRegion` reference table, `SellerServiceArea`, buyer pincode validated and held server-side; no coordinates, geolocation or geocoding in v1; replaces the 5 km default and the ADR-014 geocoding gate | [ADR-015](../adr/ADR-015-seller-compliance-and-operational-standards.md) | 1.1+ |
| DEC-049 | Seller tax profile (`SellerTaxProfile`: `GSTIN`, `ENROLMENT_NUMBER`, `EXEMPT_GOODS_ONLY`, `NONE_DECLARED`) is declared by the seller and verified by the platform; it is a listing-readiness requirement, not an onboarding step (ADR-008 unchanged); PAN/GSTIN encrypted and masked | [ADR-015](../adr/ADR-015-seller-compliance-and-operational-standards.md) | 1.1+ |
| DEC-050 | Tax status limits what may be listed and where: enrolment-number sellers intra-state only and no national reach for goods; exempt-goods-only sellers limited to GST-exempt tax categories; undeclared sellers services/digital only; own-domain storefronts follow the same rule until Legal decides whether the portal is an e-commerce operator there | [ADR-015](../adr/ADR-015-seller-compliance-and-operational-standards.md) | 1.1+ |
| DEC-051 | Seller reliability standards: append-only `SellerOrderEvent`, reason-coded seller cancellations through a plugin mutation, nightly metrics (seller-cancel rate, late-dispatch rate) with minimum volume, shadow mode first, then a consequence ladder limited to marketplace visibility (no fees, no effect on open Orders or own storefront); thresholds are Product settings | [ADR-015](../adr/ADR-015-seller-compliance-and-operational-standards.md) | 1.1+ |
| DEC-052 | Delivery promise: an estimated delivery date range from pin-code zones (same pincode, district, state, other state), configured as arguments on each seller's shipping method (`seller-delivery-estimate-calculator`) within Super Admin bounds, with a seller order cut-off and days off; clamped at computation; binding promise stored at `ArrangingPayment` and copied to seller Orders; late dispatch has consequences, late delivery is informational; platform-driver and courier ETAs later through a provider interface | [ADR-016](../adr/ADR-016-delivery-promise.md) | 1.1+ |
| DEC-053 | ADR-014 gate decisions (10 Dec 2026): Elasticsearch for the reach phase; per-order fee `SHADOW` then `NETTED` (`INVOICED` fallback); fee reversed on pre-fulfilment cancellation; online listings national by default; `PortalServicesPlugin` is a fifth plugin; separate billing flow for portal purchases; free subdomain, paid custom domain, 7-day grace; no refund of unused time; all services off and prices blank until Finance signs off | [ADR-014](../adr/ADR-014-portal-revenue-services.md) | 1.1+ |
| DEC-054 | ADR-015 gate decisions (10 Dec 2026): 10 free extra pin codes; reliability thresholds 2% warn and 5% restrict after a 60-day shadow period; no automatic cancellation or refund on late dispatch in v1; seller cancellations controlled by an `OrderProcess` guard because `cancelOrder` needs `UpdateOrder` | [ADR-015](../adr/ADR-015-seller-compliance-and-operational-standards.md) | 1.1+ |
| DEC-055 | Automated fulfilment is provider-agnostic: a seller creates the Fulfillment with a provider handler (that is the "ready" act; no new state), the handler validates and enqueues, jobs call providers, an authenticated idempotent inbox feeds a Saa9vi worker that alone performs Fulfillment transitions; manual transitions are closed on provider lanes; delivery evidence levels; seller-fulfilled delivery stays the default (accepted as a direction 10 Dec 2026) | [ADR-017](../adr/ADR-017-automated-fulfilment-integration.md) | 1.1+ |
| DEC-056 | *(Proposed, deferred)* Platform delivery fees, rider and partner settlement, and the related tax and labour questions are not decided; no delivery fee or payout is created until [ADR-018](../adr/ADR-018-platform-delivery-fees-and-settlement.md) is accepted. A concrete v1 profile (buyer-paid shipping netted with a negative `Surcharge`, two invoices, four-zone flat rate card left blank, per-delivery rider ledger settled weekly, refund table) is proposed in ADR-018 §1 and put to Finance and Legal as four questions in the [sign-off pack](ADR-018-SIGNOFF-PACK.md) | [ADR-018](../adr/ADR-018-platform-delivery-fees-and-settlement.md) | Not scheduled |
| DEC-057 | Production v1 operating profile for platform-dispatched delivery: prepaid only; one pilot zone (`SAME_PINCODE` and `SAME_DISTRICT`); providers `manual` and `local-hub` only; per-zone settings in `DispatchZoneConfig` (10-minute acceptance window, 2 delivery attempts, kill switch); handover code generated by Saa9vi at `Shipped`, shown to the buyer on the Order page and by email, only a keyed hash sent to the driver service, never exposed to the rider app, 3 attempts then lock; proximity check warn-only for geocoded addresses; cancel the Fulfillment first, then the provider; cancellation blocked once `Shipped`; recipient phone visible to the assigned rider only; seller GPS captured on the pickup profile (app or dashboard, not at KYC) and an optional buyer pin from the storefront PWA, stored in a purgeable plugin record, hard proximity block only for accurate buyer pins; 5 handover-code attempts; rider app hides buyer data at terminal status or within 15 minutes, driver database purges after 30 days (Legal confirms); pilot zone is a pincode allowlist (candidate 136118) with a 7 km cap, 2 to 3 contracted riders or one fleet partner; provider lanes need at least `CARRIER_REPORTED` for review eligibility (`local-hub` therefore `VERIFIED_HANDOVER`); no delivery fee and no Saa9vi-created payable in the pilot | [ADR-017](../adr/ADR-017-automated-fulfilment-integration.md) §8 | 1.1+ |
| DEC-058 | Production runtime: Redis-backed BullMQ replaces the database job queue in production (`noeviction`, AOF, separate server and worker processes, identifier-only job payloads, short job retention, Redis never the record with a reconciliation task for lost queue state); S3-compatible object storage for assets with startup failing when unset and separate public and private buckets; one server instance at launch, with a checklist (Redis cache, Redis rate-limit counters, Channel-cache delay, scheduler confirmation) before scaling out | [ADR-019](../adr/ADR-019-production-runtime-infrastructure.md) | Before first production launch |
| DEC-060 | Reviews on products and services are created only by logged-in storefront customers (authenticated Customer session on every review mutation; no email-token-only or anonymous reviews; reading approved reviews stays public); the reference `saa9vi.com` reviews plugin is not used as is (order-level `Shipped` eligibility, product-only, rewards and votes outside the ADRs); payments, reviews and BBB reference plugins are study-only, with their rules recorded in PLUGIN-ROADMAP §3.2 to §3.4 and implemented here from scratch | [ADR-004](../adr/ADR-004-buyer-engagement.md) (amended), [PLUGIN-ROADMAP](../implementation/PLUGIN-ROADMAP.md) | 1.0 |
| DEC-059 | Automated fulfilment code lives in a new `FulfilmentDispatchPlugin` (provider handlers, `DispatchRequest`, signed inbox, transition worker, handover code, drop pin, zone settings); seller-owned data (`SellerPickupProfile`, pincodes, tax profile, reliability, delivery promise) stays in `SellerMarketplacePlugin`; shared events and enums live in a dependency-free `fulfilment-contracts`; no money code reserved (ADR-018) | [ADR-020](../adr/ADR-020-fulfilment-dispatch-plugin.md) | 1.1+ |
| DEC-061 | Marketplace payment requires an authenticated buyer; browsing, cart and guest enquiries stay open; the guest cart is kept through login by Vendure's default merge; abandonment at the login step is measured | [ADR-021](../adr/ADR-021-guest-checkout-policy.md) | 1.0+ |
| DEC-064 | Vendure-standard cleanup (12 Dec 2026): `MixedFulfillmentPlugin` deleted (never registered; native `manual-fulfillment` plus ADR-017 handlers cover it); the dead duplicate `MarketplaceChannelAssignmentStrategy` removed from `CustomerAvatarPlugin`, which is kept for its `setCustomerAvatar` upload mutation; `MarketplaceRateLimitGuard` kept (per-email and per-application limits that edge limits cannot express) with a Redis-backed store before a second server instance (ADR-019 §3); BBB persistent rooms, grants, pools and recordings (ADR-006) and ADR-014 reach, ads and hosting plans (with the Elasticsearch community plugin) are scheduled after the 1.0 payments, reviews and free-room scope | [PLUGIN-ROADMAP](../implementation/PLUGIN-ROADMAP.md) §6, [ADR-011](../adr/ADR-011-physical-goods.md), [ADR-006](../adr/ADR-006-bbb-rooms-grants.md), [ADR-014](../adr/ADR-014-portal-revenue-services.md) | 1.0 |
| DEC-065 | Pinelab plugin study (12 Dec 2026), logic only: the seller's shop is the warehouse, so `SellerPickupProfile` links one-to-one to the seller's `StockLocation` (ADR-017 §3); dispatch failures publish `DispatchFailedEvent` and a private note, several parcels are several Fulfillments; social login requires `email_verified`, case-insensitive email match and a stable Google `sub` link (ADR-010); seller sales register and inventory export, and edge-triggered low-stock alerts, are seller Dashboard work inside `SellerMarketplacePlugin` (not new plugins); installing `order-export` as a dependency is left to the owner, default study-only | [PLUGIN-ROADMAP §3.8](../implementation/PLUGIN-ROADMAP.md), [ADR-017](../adr/ADR-017-automated-fulfilment-integration.md) §3, [ADR-010](../adr/ADR-010-admin-social-login.md) | 1.0 to 1.1 |
| DEC-066 | Operations alerts for domain events (dispatch failure, payment inbox exhausted, settlement held, low platform Razorpay balance, BBB reconciliation skipped) are routed by rules in `vendure-config.ts` that subscribe to events plugins publish, through a queued job per notifier; event alerts only (no log rules), no personal data in messages, deduplication marked after a successful send and shared across processes; infrastructure metrics stay with the monitoring stack; installing `vendure-plugin-alerting` is left to the owner, default study-only (rules L1 to L7) | [PLUGIN-ROADMAP §3.8](../implementation/PLUGIN-ROADMAP.md), [ADR-019](../adr/ADR-019-production-runtime-infrastructure.md) §4 | Production launch |
| DEC-067 | Seller pickup profile is implemented in `SellerMarketplacePlugin`: one `SellerPickupProfile` per Seller with a required, unique `stockLocationId`; saving it derives `Seller.shipFromPostalCode` and stamps `shippingConfiguredAt` (the readiness inputs nothing wrote before); address changes clear the captured pickup point; Admin API only, audit rows list field names never values; a Channel with zero or several StockLocations is refused rather than guessed. ADR-012 §5 propagation runs as a nightly additive reconcile plus an admin "Sync seller Channels" action | [ADR-017](../adr/ADR-017-automated-fulfilment-integration.md) §3, [ADR-012](../adr/ADR-012-seller-category-taxonomy.md) §5 | 1.0 |
| DEC-068 | Job queue is selected in `infrastructure/job-queue.config.ts`: `BullMQJobQueuePlugin` whenever `REDIS_HOST` is set, the database queue only for `APP_ENV=dev` without Redis, startup refused otherwise. Production requires `REDIS_HOST`, `REDIS_QUEUE_PREFIX` (never `bull`) and a password unless `REDIS_ALLOW_NO_PASSWORD=true`; completed jobs are removed after 24 h and failed jobs after 7 days; webhook, payment and dispatch queues get 8 retries, email 3. Compose Redis runs `noeviction` with AOF `everysec` | [ADR-019](../adr/ADR-019-production-runtime-infrastructure.md) §1, §5 | 1.0 |
| DEC-062 | *(Proposed)* No order-level promotions or coupons on marketplace checkout in 1.0; fail-closed settlement invariant (Σ seller totals + netted fees = aggregate total) before any transfer; transfers derive from seller Order totals | [ADR-022](../adr/ADR-022-promotion-policy-across-split.md) | 1.0+ |
| DEC-063 | *(Proposed)* Platform bears Razorpay gateway and transfer fees during the pilot, with a Finance-set cap and review trigger; the per-order fee is separate; needs Finance/Legal sign-off | [ADR-023](../adr/ADR-023-fee-bearer-decision.md) | 1.0+ |

---

## 2. Conditional decisions

| Decision | Selected direction | Required proof |
|---|---|---|
| Platform room-grant purchase | Option B: Admin API → platform billing Customer → platform Channel Order → Saa9vi merchant | Technical spike for Customer mapping, Channel context, no spoofing, privacy, idempotency |
| Seller secret configuration | Prefer `secret: true` PaymentMethod args | Verify Vendure version, redaction, Admin UI writes, key backup/restore |
| Trainer as Administrator | Restricted Channel-scoped Role + room assignment | Test effective unioned permissions across all Roles |

---

## 3. Open gates

| Gate | Release | Owner |
|---|---|---|
| ~~Seller verification and manual review policy~~ | 1.0 | **Closed 2026-12-04** — DEC-017/018/019 |
| ~~Preview daily caps and global free-tier budgets~~ | 1.0 | **Closed 2026-12-05** — preview merged into the single free room; caps are superadmin dashboard settings set at launch (ADR-005) |
| Free room polling, join grace, end buffer | 1.0 | Engineering |
| Child/guardian consent, DPDP roles | 1.0 | Legal |
| Room grant price, tax, refund | 1.1 | Finance/Legal |
| Five-room and 100+5 capacity | 1.1 | Engineering |
| Recording consent, playback, retention | 1.1 | Security/Legal |
| Room asset limits, storage quota | 1.2 | Security |
| Dashboard SLOs, metrics retention | 1.2 | Engineering |
| Phone OTP reintroduction (optional) | Later | Product |
| Final seller category list; maximum categories per seller | 1.0 | Product |
| ~~Confirm `OrderSellerStrategy` signatures~~ Checked against Vendure `master` on 8 Dec 2026; re-confirm against installed 3.8.2 types when coding | 1.0 | Engineering |
| Seller-Order initial state, stock allocation strategy, aggregate state roll-up, buyer-refund model (ADR-013 §8) | 1.0 | Architecture / Engineering |
| Marketplace payment design: routing aggregate payment to seller Razorpay accounts; settlement flow; partial failures; refunds per seller Order; webhook reconciliation; zero commission | 1.0 | Product / Finance / Engineering |
| Marketplace checkout gate M-CHECKOUT | 1.0 | Engineering |
| `SingleSellerOrderInterceptor` relaxation scope: Default Channel only or retire entirely | 1.0 | Architecture |
| ~~Confirm: marketplace has no cart in 1.x; Buy hands off to seller host (ADR-013)~~ | 1.0 | **Closed 2026-12-08** — ADR-013 accepted with full marketplace cart/checkout |
| Platform seller-host naming and reserved names; custom-domain onboarding (DNS ownership verification, TLS issuance/renewal) | 1.0 | Product/Operations |
| `SellerDomain` entity + storefront lookup (replaces the Stage 0 host-map file); cross-host SSO; canonical host for seller product pages | 1.1 | Architecture/Product |
| COD policy; GST invoice and seller-of-record display; e-commerce consumer-rule display (GSTIN capture model: ADR-015) | 1.1 | Product/Legal/Finance |
| Returns/refund SLA and dispute handling for physical goods | 1.1 | Product/Support |
| Geocoding provider and terms, driver-service amendment delivery, provider-side retention period, pilot zone and operator, commercial terms for any provider beyond `local-hub` (ADR-017); the four Finance/Legal questions in the [ADR-018 sign-off pack](ADR-018-SIGNOFF-PACK.md) (netting and two invoices, rate card and rider pay, rider onboarding and labour, failure refunds) | 1.1+ | Product/Legal/Finance |
| Redis and object-storage hosting, monitoring and alert routing, scheduler and `RedisCachePlugin` confirmation before scale-out (ADR-019) | Launch | Operations/Engineering |
| Release gates for ADR-014, ADR-015 and ADR-016: see each ADR's Open gates; the Legal/Finance items block charging sellers, fee netting and tax-rule enforcement | 1.1 | Legal/Finance |
| Courier integration and weight/dimension rating (pincode serviceability is decided in ADR-015 / DEC-048) | 1.1 | Product/Engineering |
| Suspension must revoke sessions/disable Role (ADR-001 §2); `deleteSeller` cascade | 1.0 | Engineering |
| ~~Retire `MixedFulfillmentPlugin.fulfillmentType` or derive it from `serviceClassification`~~ Closed 12 Dec 2026: plugin deleted (DEC-064) | — | Architecture |

---

## 4. Closed decisions (record)

| Date | Decision | Reference |
|---|---|---|
| 2026-12-04 | Onboarding = email OTP → auto-provision, no manual review, no payment; admin suspend/delete for abuse | ADR-008, DEC-017–020 |
| 2026-12-04 | Phone OTP deferred (code commented out; phone stored for contact only) | ADR-008 §2 |
| 2026-12-04 | ShippingMethod + StockLocation retained at provisioning | ADR-008 §5, DEC-021 |
| 2026-12-04 | ADR set renumbered from 001; old DRAFT set and external ADR-058 references removed | Governance |
| 2026-12-04 | Review email repurposed as seller-provisioned ops notification; env var renamed to `SELLER_NOTIFICATION_RECIPIENTS` | ADR-009, DEC-022/023 |
| 2026-12-04 | Email-provider allowlist and seller SSO rejected; disposable-domain blocklist adopted instead | ADR-008, DEC-024/025 |
| 2026-12-05 | DEC-025 superseded: Google social login accepted as login-only for provisioned/ACTIVE sellers (email-match, no account creation, native login kept) | ADR-010, DEC-026 |
| 2026-12-05 | Layered abuse controls: Cloudflare WAF + edge rate limiting; reCAPTCHA v3 verified server-side inside startSellerApplication | ADR-008, DEC-027/028 |
| 2026-12-05 | Free 1:1 (180 min/month) superseded by one recording-disabled trial room per Channel (45 min/day), created at provisioning; all quota caps are superadmin dashboard settings, not hardcoded | ADR-005, DEC-010 |
| 2026-12-05 | Trainer preview merged into the single free room (45 min/day, 1:1, no recording); preview-cap gate closed; quota launch values set via superadmin UI | ADR-005, DEC-010 |
| 2026-12-05 | ADR-008 SSO bullet updated to implemented (ADR-010); rationale includes missing admin forgot-password recovery | ADR-010 |
| 2026-12-06 | Onboarding hardened: password deferred to OTP verify (validated via `DefaultPasswordValidationStrategy`), opaque `publicToken` + `httpOnly` cookie session, persisted OTP attempt lockout via `rawConnection.transaction`, atomic provisioning rollback (`PROVISIONING_FAILED`), `AES-256-GCM` OTP job encryption, `requirePhoneVerification: false` default, legacy `registerMarketplaceSeller` gated off, least-privilege seller Role (`ReadTaxCategory`/`ReadZone`/`ReadCountry`, no `Create/UpdatePaymentMethod`) | ADR-008, DEC-017–021 |
| 2026-12-06 | Production hardening in `vendure-config.ts` & storefront: `validateRequiredProdEnv()`, `HardenPlugin` (`maxQueryComplexity: 5000`), `IS_DEV`-gated `GraphiqlPlugin`/`dummyPaymentHandler`, hourly application expiry/purge job, security headers, non-prod `dangerouslyAllowLocalIP` | Security baseline |
| 2026-12-07 | Documentation reconciled with code: README/ADR numbering, suspend/delete wording, two named single-seller controls, one-primary-Channel policy, Vendure-standard vs project-policy table (ARCHITECTURE §3) | ARCHITECTURE, ADR-001/003/008, DEC-029 |
| 2026-12-07 | Physical goods and seller-category taxonomy proposed | ADR-011, ADR-012, DEC-030–034 |
| 2026-12-08 | Storefront deployment model accepted: marketplace has full Default Channel cart and checkout via `OrderSellerStrategy`; seller storefronts are optional; `SingleSellerOrderInterceptor` scoped to seller Channel Orders; `singleSellerOrderProcess` applied to split seller Orders; marketplace `PaymentMethod` in Default Channel; DEC-035–042 added; DEC-007 and DEC-031 updated | ADR-013, ADR-003 amended, DEC-035–042 |
| 2026-12-08 | Review amendments: `DIGITAL_DOWNLOAD` clarified as a delivery mode (saleable digital resources are prepaid; 1.0 block is secure delivery only); ADR-012 §9 gains optional `allowedFacetValues` whitelist + moderation flag for irrelevant-but-visible values; ADR-013 §2 documents Razorpay Route automatic split settlement; per-seller checkout (split-before-pay) recorded as rejected-with-fallback; DEC-005 clarified | ADR-003, ADR-011, ADR-012, ADR-013, DEC-005 |
| 2026-12-09 | ADR-014 revised after a study of the BuyLits reference implementation (netting mode, Elasticsearch option, campaign lifecycle, entitlement fulfillment handler); optional portal revenue services proposed; ADR-002 amended (zero percentage commission, optional seller-borne fixed fee); DEC-041 corrected to the aggregate-level payment boundary | ADR-014, ADR-002, DEC-043–047 |
| 2026-12-09 | ADR-015 proposed (seller tax profile, pin-code service areas replacing the radius, reliability standards); ADR-014 §4 amended | ADR-015, ADR-014, DEC-045, DEC-048–051 |
| 2026-12-10 | ADR-016 delivery promise added; ADR-014 and ADR-015 gate decisions recorded and both accepted as directions; remaining Legal/Finance gates listed per ADR | ADR-016, ADR-014, ADR-015, DEC-052–054 |
| 2026-12-12 | `SellerPickupProfile` built and linked to the seller StockLocation; nightly seller-category reconcile; catch-up migration for `seller_category` and the Seller category/ship-from columns; ADR-012 status line corrected to match the code | DEC-067 |
| 2026-12-12 | Pinelab `alerting` plugin studied; operations alert routing rules L1 to L7 and an alert catalogue added; ADR-019 §4 and AI-GUIDE Task 11.5 | DEC-066 |
| 2026-12-12 | Pinelab plugins (QLS fulfilment, order export, admin social auth, stock monitoring) studied; rules recorded in the roadmap; ADR-017 and ADR-010 amended | DEC-065 |
| 2026-12-12 | Vendure-standard cleanup: `MixedFulfillmentPlugin` deleted, avatar plugin duplicate removed, rate-limit guard kept, ADR-006 and ADR-014 reach work scheduled after 1.0 | DEC-064 |
| 2026-12-11 | Reference plugins (payments, reviews, BigBlueButton) studied; logged-in-only review rule added to ADR-004; roadmap §3.2 to §3.4 and AI-GUIDE Phases 12 to 14 written | ADR-004, DEC-060, PLUGIN-ROADMAP |
| 2026-12-11 | ADR-020 fulfilment dispatch plugin ownership and the plugin roadmap added | ADR-020, DEC-059, PLUGIN-ROADMAP |
| 2026-12-11 | ADR-019 production runtime infrastructure added (BullMQ on Redis, S3-compatible asset storage, scale-out prerequisites) | ADR-019, DEC-058 |
| 2026-12-12 | Assessment follow-up: ADR-021 (guest checkout), ADR-022 (promotions and settlement invariant, proposed), ADR-023 (fee bearer, proposed) and the Razorpay Route spike plan added; stale "four plugins" wording corrected; digital-products wording corrected; ADR rows moved out of the decision table into §5 | ADR-021, ADR-022, ADR-023, DEC-061–063, RAZORPAY-ROUTE-SPIKE |
| 2026-12-10 | Production v1 operating profile added to ADR-017 §8 (accepted as a direction; handover-code, proximity, attempts, cancellation, PII, per-zone config, review-evidence gates closed) and a proposed v1 profile for ADR-018 with a four-question Finance/Legal sign-off pack | ADR-017, ADR-018, DEC-055, DEC-056, DEC-057 |
| 2026-12-10 | ADR-017 (automated fulfilment integration) and ADR-018 (platform delivery fees and settlement, deferred) proposed after review of a combined draft; a cross-ADR amendment map added to the ADR index | ADR-017, ADR-018, DEC-055–056 |
| 2026-12-13 | BullMQ job queue wired (Task 11.1): config module, production env validation, hardened compose Redis, unit and Redis integration tests | DEC-068 |

---

## 5. ADR index

| ADR | Title | Status | Implementation |
|---|---|---|---|
| [ADR-001](../adr/ADR-001-seller-channel-tenancy.md) | Seller/Channel tenancy and plugin boundaries | Accepted | Partial (`SellerMarketplacePlugin`) |
| [ADR-002](../adr/ADR-002-free-marketplace.md) | Free marketplace, zero commission, no mandatory subscription | Accepted | Aligned (no onboarding payment) |
| [ADR-003](../adr/ADR-003-service-commerce.md) | Prepaid/postpaid service commerce; marketplace aggregate checkout | Accepted (amended 8 Dec 2026) | Partial (classification, enquiries, single-seller order guards; `MvOrderSellerStrategy` pending) |
| [ADR-004](../adr/ADR-004-buyer-engagement.md) | ServiceEnquiry, favorites, reviews (logged-in reviewers only, amended 11 Dec 2026) | Accepted | Partial (`ServiceEnquiry` + postpaid completion/dispute workflow) |
| [ADR-005](../adr/ADR-005-bbb-free-access.md) | Free room and usage accounting | Accepted | Planned |
| [ADR-006](../adr/ADR-006-bbb-rooms-grants.md) | Rooms, grants, pools, recordings | Accepted | Planned |
| [ADR-007](../adr/ADR-007-dashboard-operations.md) | Dashboard operations and PILOS reference | Accepted | Partial (verification/enquiries/disputes dashboard pages) |
| [ADR-008](../adr/ADR-008-seller-onboarding-auto-provision.md) | Seller onboarding: verify-then-provision, email OTP, auto-provision | Accepted | **Implemented & hardened** (seller/channel/role/admin/shipping/stock + OTP + expiry job; BBB trial room pending ADR-005) |
| [ADR-009](../adr/ADR-009-seller-lifecycle-notifications.md) | Seller lifecycle notifications (ops visibility) | Accepted | **Implemented** (`SellerProvisionedHandler` active; `SellerReviewRequiredHandler` still registered pending final cleanup) |
| [ADR-010](../adr/ADR-010-admin-social-login.md) | Admin social login for sellers (post-provision only) | Accepted | Planned (after BBB/core stabilization) |
| [ADR-011](../adr/ADR-011-physical-goods.md) | Physical goods: prepaid shipped listings | **Proposed** | Not started (code today: no `PHYSICAL_GOODS`; storefront checks out in default Channel) |
| [ADR-012](../adr/ADR-012-seller-category-taxonomy.md) | Seller category taxonomy: Collections and Facets assigned at provisioning | **Proposed** | **Partly implemented in code** (role narrowing, `SellerCategory` entity/service/admin API/dashboard, `categoryCodes`, provisioning assignment, nightly reconcile). Open: acceptance, seed categories, §9 `SellerCategoryFacetRule` |
| [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md) | Storefront deployment model: marketplace Default Channel cart/checkout, `OrderSellerStrategy`, optional shared seller storefront, host→Channel resolution, release gates G-STORE + M-CHECKOUT | **Accepted** | Not started (`MvOrderSellerStrategy`, shipping strategies, marketplace `PaymentMethod`, guard adaptations, host mapping) |
| [ADR-014](../adr/ADR-014-portal-revenue-services.md) | Optional portal revenue services: BBB monthly, per-order seller fee, reach and ads, hosting plans | Accepted (direction) | Not started |
| [ADR-015](../adr/ADR-015-seller-compliance-and-operational-standards.md) | Seller compliance and operational standards: tax profile, pin-code service areas, reliability metrics | Accepted (direction) | Planned |
| [ADR-016](../adr/ADR-016-delivery-promise.md) | Delivery promise: estimated delivery date from pin-code zones | Accepted (direction) | Planned |
| [ADR-017](../adr/ADR-017-automated-fulfilment-integration.md) | Automated fulfilment integration: provider handlers, inbound status inbox, delivery evidence | Accepted (direction) | Planned (pilot first) |
| [ADR-018](../adr/ADR-018-platform-delivery-fees-and-settlement.md) | Platform delivery fees and rider/partner settlement (deferred; ready for sign-off) | Proposed | Not scheduled |
| [ADR-019](../adr/ADR-019-production-runtime-infrastructure.md) | Production runtime infrastructure: Redis job queue, object storage, scale-out prerequisites | Accepted (direction) | Before first production launch |
| [ADR-020](../adr/ADR-020-fulfilment-dispatch-plugin.md) | Plugin ownership for automated fulfilment: `FulfilmentDispatchPlugin` and `fulfilment-contracts` | Accepted (direction) | 1.1+ |
| [ADR-021](../adr/ADR-021-guest-checkout-policy.md) | Guest checkout policy: authenticated buyer required to pay at marketplace checkout; guest enquiries remain available | Accepted | Not started (guard and E2E test gate M-CHECKOUT) |
| [ADR-022](../adr/ADR-022-promotion-policy-across-split.md) | Promotion policy across the Order split: no marketplace promotions in 1.0, fail-closed settlement invariant | **Proposed** | Not started |
| [ADR-023](../adr/ADR-023-fee-bearer-decision.md) | Gateway and transfer fee-bearer decision: platform bears both Razorpay fees during the pilot, capped | **Proposed** | Not started (needs Finance/Legal) |

---

## 6. Governance rules

1. Implementation PRs reference accepted ADR
2. Conditional decisions block dependent code until proof attached
3. Release status: `Planned → Implemented → Tested → Production`
4. Do not reopen accepted decisions without superseding ADR
5. ADRs numbered sequentially; next available: ADR-024
6. A `Proposed` ADR does not authorise implementation PRs; accept it (or amend it) first

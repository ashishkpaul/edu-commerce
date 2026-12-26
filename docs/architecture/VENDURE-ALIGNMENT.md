# Vendure alignment map

**Date:** 9 December 2026 · **Checked against:** Vendure `master` source (`packages/core`, `dashboard`, `email-plugin`, multivendor example plugin) and docs.vendure.io. Re-confirm against the installed 3.9.0 types when coding.

Purpose: say, for each part of Saa9vi, how it lands on Vendure at ground level, so nobody mistakes project policy or custom code for Vendure standard.

**Vendure-first rule.** Before a custom plugin or entity is proposed, check the installed 3.9.0 source and docs for a native capability, configuration or documented extension point, prove behaviour that matters by an automated test, and record the tier and the gap here. Procedure and test layers: [VENDURE-PLUGIN-TESTING](../testing/VENDURE-PLUGIN-TESTING.md). A tier below is a reading unless §4 or a test says otherwise; the full native capability inventory and the native-versus-custom matrix per planned plugin are not yet written and are not yet verified by an automated run.

## 1. The four ground-level tiers

| Tier | Meaning | Rule |
|---|---|---|
| **A. Vendure native** | Used as Vendure ships it (Seller, Channel, Role, Administrator, `assignFacetsToChannel`, `manual-fulfillment`, fulfillment states, `OrderSellerStrategy` + core `OrderSplitter`) | Cite Vendure behaviour; do not re-describe it as ours |
| **B. Vendure extension point** | Our code plugged into a documented strategy, process, event or Dashboard API (`OrderProcess`, `ShippingEligibilityChecker`, `StockAllocationStrategy`, `AuthenticationStrategy`, `settingsStoreFields`, `defineDashboardExtension`, job queue, scheduled tasks) | Must match the extension signature; verify against installed types |
| **C. Custom domain** | New entities, services, GraphQL in our plugins (SellerApplication, SellerCategory, listing-facet rules, BBB grants, reviews, `ServiceListingPolicy`) | Vendure has no opinion; ADRs are the only authority; migrations via `npx vendure migrate` |
| **D. Project policy / outside Vendure** | Decisions Vendure neither provides nor enforces (one primary Channel per Seller, `Seller.customFields.status` lifecycle, single-seller orders on seller storefronts, verify-then-provision, HMAC/AES hardening, host→Channel allow-list, Razorpay Route settlement) | Label as policy; enforce in code and tests |

## 2. Document by document

| Doc | Mostly | Vendure-standard? | Notes |
|---|---|---|---|
| ADR-001 Seller/Channel tenancy | A + D | Yes for Seller/Channel/Role mechanics (`ChannelService.create` assigns the new Channel to the Super Admin and Customer Roles; verified). One Channel per Seller is policy (D) | |
| ADR-002 Free marketplace | D | n/a (business model) | Payment line aligned with ADR-013/DEC-005 |
| ADR-003 Service commerce | B + C | Yes for `OrderSellerStrategy` usage after corrections (split is by core's `OrderSplitter`, after payment) | Several Vendure payment claims corrected |
| ADR-004 Buyer engagement | C + B | Vendure has no reviews. Uses Fulfillment states and `FulfillmentStateTransitionEvent` (A/B); `Delivered` is a workflow record. Logged-in-only mutations use the standard `@Allow(Permission.Authenticated)` plus an active-user check (B) | Per-line coverage is custom, `order-utils.ts` is order-level. The `saa9vi.com` reviews plugin is study only (order-level `Shipped` eligibility) |
| ADR-005 BBB free access | C + B | Settings via `settingsStoreFields` (B); worker and webhook inbox follow ADR-019 job rules | Scope and permissions must keep sellers from writing caps. Rules picked from the `saa9vi.com` BBB plugin are in PLUGIN-ROADMAP §3.4 |
| ADR-006 BBB rooms/grants | C | Custom domain | |
| ADR-007 Dashboard operations | B | Yes, React Dashboard `defineDashboardExtension`; no Angular Admin UI | Extension list corrected |
| ADR-008 Seller onboarding | D + B | **Verify-then-provision is policy**, not Vendure's multi-vendor default | Token hashing and AES payload encryption are our hardening; Vendure stores `verificationToken` plain |
| ADR-009 Lifecycle notifications | B | Email plugin handlers and job queue | |
| ADR-010 Admin social login | B | `AuthenticationStrategy` is standard; Dashboard login hosting needs a spike | Linking an existing Administrator is manual |
| ADR-011 Physical goods | A + B + C | Native `manual-fulfillment`, stock, shipping checker (B). Classification matrix and readiness are ours | |
| ADR-012 Seller categories | A + C | Native Facet/Collection channel assignment; taxonomy, rules and enforcement are ours | Rules are per category, enforced server-side |
| ADR-013 Storefront/checkout | A + B + D | Marketplace checkout follows Vendure's multi-vendor pattern; host allow-list and fail-closed rules are policy. `PaymentMethodHandler`: `createPayment` and `settlePayment` required, `cancelPayment`, `createRefund`, `onStateTransitionStart` optional (verified in Vendure docs 11 Dec 2026); webhook handling is not in Vendure's payment doc, so the inbox and worker are our policy (D) | Payment design and §8 open; gateway-safety rules P1 to P8 in PLUGIN-ROADMAP §3.2 |
| ADR-014 Portal revenue services (accepted direction) | B + C + D | Seller-Order `Surcharge` netting, `OrderInterceptor`/`OrderProcess`, `FulfillmentHandler`, private Facets, community Elasticsearch plugin are Vendure mechanisms (B). Rate card, ledger, reach policy, campaigns, hosting plans are ours | Elasticsearch plugin API and netting acceptance are open gates; BuyLits is a study reference only |
| ADR-015 Seller compliance and standards (accepted direction) | B + C + D | Custom fields on Seller/TaxCategory, `OrderProcess`, `OrderInterceptor`, `ScheduledTask` are Vendure mechanisms (B). Vendure records only a free-text cancel reason and has no state-level GST zones (verified). Tax profile, pin-code service areas and reliability metrics are ours | Tax, e-commerce-operator duties and thresholds are Legal/Finance gates; Amazon figures were not copied |
| ADR-016 Delivery promise (accepted direction) | B + C | `ShippingCalculator` args per Channel-aware `ShippingMethod`, `ShippingCalculationResult.metadata` documented for estimated delivery times and returned in `ShippingMethodQuote.metadata` (verified in core source). Zone model, clamping, calendar and stored promise are ours | Seller-fulfilled only; courier and driver ETAs are later providers; pin-code dataset gate shared with ADR-015 |
| ADR-017 Automated fulfilment (accepted direction) | B + C + D | `FulfillmentHandler` (global, `UpdateOrder`-gated), `onFulfillmentTransition`, `transitionFulfillmentToState`, `FulfillmentStateTransitionEvent`, Fulfillment custom fields, job queue are Vendure mechanisms (verified in core source). Provider interface, pickup profile, inbox, evidence levels are ours | Provider availability beyond the local hub (no public Rapido parcel API found), delivery of the driver-service amendment, geocoding terms and the provider-side retention period are open gates; the handover code is plugin-owned (not a custom field) so it cannot leak through custom-field APIs |
| ADR-019 Production runtime infrastructure (accepted direction) | B | `BullMQJobQueuePlugin` (Vendure package) replacing `DefaultJobQueuePlugin`, `configureS3AssetStorage` via `AssetServerPlugin`'s `storageStrategyFactory`, `RedisCachePlugin`: all documented Vendure mechanisms; Redis `noeviction` and AOF come from BullMQ's guidance | Scheduler behaviour with several workers and `RedisCachePlugin` options still to be confirmed |
| ADR-018 Platform delivery fees and settlement (proposed, deferred) | D | Reuses the ADR-014 negative-`Surcharge` netting idea; everything else is policy awaiting Finance/Legal | No implementation until accepted |
| ARCHITECTURE, flows, RUNBOOK, ROUTES, AI-GUIDE, testing | derived | Only as accurate as the ADRs above | RUNBOOK `DashboardPlugin` proxy detail not checked here |

## 3. Claims corrected in this audit

| Was stated | Source says |
|---|---|
| Vendure hashes verification tokens; job payloads are AES-256-GCM encrypted (ADR-008, onboarding flow) | `verificationToken` is stored as generated; `EncryptionStrategy` covers `secret` custom fields and config args only. The hardening is ours |
| A Vendure Order resolves a single `PaymentMethod` (ADR-003, ADR-013) | Orders can hold several Payments (`amountToPay = total − covered`); the real constraint is separate gateway journeys and the Default Channel not resolving seller `PaymentMethod`s |
| Split moves to `ArrangingPayment` as a fallback (ADR-013) | Default `OrderPlacedStrategy` places and splits only after `PaymentAuthorized`/`PaymentSettled`; the fallback needs a spike |
| `navMenuItem` is a top-level Dashboard option (ADR-007) | It belongs to a route definition |
| Seller ShippingMethod "appears in that channel only" (code comment) | Created in the Default Channel context, then assigned: it is in both (ADR-008 is right, the comment is stale) |
| ADR-021 draft: "no mechanism to convert a guest cart; re-add items after login" | On login `SessionService` calls `OrderService.mergeOrders`; the default `MergeOrdersStrategy` adopts or merges the guest cart (v3.8.2) |
| ADR-021 draft: guest payment excluded because "Razorpay requires an authenticated user" | That is Saa9vi rule P2 (PLUGIN-ROADMAP §3.2), not a Razorpay or Vendure limitation; Vendure supports guest checkout natively |
| ADR-022 draft: aggregate and seller totals may diverge and the platform absorbs it | The splitter reprices seller Orders in the seller Channel and does not carry aggregate-Channel discounts over; divergence is a settlement risk and is guarded by an invariant (ADR-022) |
| ADR-011: "official Vendure digital-downloads plugin" | Vendure publishes a how-to guide and an example plugin (`dev-server/example-plugins/digital-products`), not an installable package |
| ADR-002 "payments go directly to the seller" | True only on seller storefronts; marketplace uses Default Channel `PaymentMethod` plus split settlement |

## 4. Not verified here (treat as assumptions)

- Razorpay Route / linked-account behaviour, terms and regulatory fit (Finance/Legal gate).
- Splitter behaviour in ADR-021/022 was read against Vendure v3.8.2 source on 12 Dec 2026; re-check on every Vendure upgrade (ADR-022 gate). Gate re-run for 3.8.3 on 15 Dec 2026: `order-splitter.js`, `default-order-seller-strategy.js`, `default-stock-allocation-strategy.js`, `order-state-machine.js`, `order-calculator.js` byte-identical to 3.8.2; `OrderService.mergeOrders`, `setShippingMethod` unchanged. Not re-read: the `OrderSellerStrategy` type definitions themselves. Gate re-run for 3.9.0 on 19 Dec 2026 (compared with the 3.8.3 package): order-splitter.js now also copies two new nullable columns, `quotedLinePrice` and `quotedQuantity`, when it duplicates lines (used only by the new exact-price feature; we leave them null). `order-calculator.js` gained handling for absolute tax amounts from a custom `TaxLineCalculationStrategy`; we use the default strategy, so that code path does not run for us. The default seller and stock-allocation strategies, the `OrderSellerStrategy` type file, the order state machine and the order merger are byte-identical to 3.8.3. This was a file comparison plus the full test suite, not a new checkout run.
- Razorpay Route fee, refund-reversal and transfer-lane behaviour: measured by [RAZORPAY-ROUTE-SPIKE](../implementation/RAZORPAY-ROUTE-SPIKE.md), not assumed.
- RUNBOOK's `DashboardPlugin` health-check and proxy behaviour.
- Dashboard login extension actually completing a social sign-in (ADR-010 spike).
- Double stock allocation between aggregate and seller Orders (ADR-013 §8: needs a test).

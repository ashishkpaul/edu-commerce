# Plugin Roadmap — What Must Exist for Production

**Date:** 11 December 2026  
**Basis:** the docs on `main` after PR #21, checked against `apps/server/src/plugins` and `vendure-config.ts` on the same day  
**Governing docs:** [ARCHITECTURE.md](../architecture/ARCHITECTURE.md) §4, §11, §12; [AI-GUIDE.md](AI-GUIDE.md); [DECISION-REGISTER.md](../governance/DECISION-REGISTER.md); [ADR-020](../adr/ADR-020-fulfilment-dispatch-plugin.md)

This page answers one question: which Vendure plugins does the project still need, in what order, and what blocks each. It does not decide anything; each plugin's behaviour is decided in its ADR. Update it when a plugin ships or an ADR changes.

---

## 1. At a glance

| # | Plugin | In code today | ADRs | Depends on | Release | Blocked by |
|---|---|---|---|---|---|---|
| 1 | `SellerMarketplacePlugin` | **Partly built** (about 7.1 k lines of TypeScript, 53 files) | 001–004, 008, 009, 011–013, 015, 016 | Vendure core | 1.0 → 1.1 | See §3 |
| 2 | `RazorpayCommercePlugin` | Not started | 003, 013 §5, 014 | 1 | 1.0 (payments) | Marketplace payment design gate |
| 3 | `BuyerEngagementPlugin` | Not started | 004 | 1 | 1.0 | Checkout and fulfilment evidence |
| 4 | `BigBlueButtonPlugin` | Not started | 005, 006 | 1, later 2 | 1.0 free room; 1.1 rooms | BBB server, capacity testing |
| 5 | `AdminSocialAuthPlugin` | Not started | 010 | 1 (provisioned sellers) | 1.0 | None; Task 2.9 |
| 6 | `FulfilmentDispatchPlugin` | Not started | 017, 020 | 1, `fulfilment-contracts` | 1.1+ | ADR-017 gates; pilot zone |
| 7 | `PortalServicesPlugin` | Not started | 014 | 1, 2, 4 | After 1.1 | Finance and Legal gates in ADR-014 |
| — | `CustomerAvatarPlugin` | Registered | none | — | — | Needs a decision, see §6 |
| — | `MixedFulfillmentPlugin` | Present, **not registered** | ADR-011 §7 | — | — | Retire or rework, see §6 |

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
- Every plugin follows ADR-019: jobs carry identifiers only and are idempotent, and Redis is never the record.

---

## 3. Plugin by plugin

### 3.1 `SellerMarketplacePlugin` — finish and extend

**Done and verified (AI-GUIDE status, 6 Dec):** seller application and OTP, auto-provisioning, `ServiceEnquiry` workflow, hourly application expiry, login-attempt monitoring, hardened startup, 36 unit and security tests.

**Still to do inside it, in dependency order:**

| Work | ADR | AI-GUIDE | Notes |
|---|---|---|---|
| Remove the retired review handler; superadmin `deleteSeller` and quota UI | 009, 008 §4 | 2.6, 2.7 | Small, finishes 1.0 onboarding |
| Seller categories: role narrowing, `SellerCategory`, provisioning step, propagation | 012 | 4.1–4.5 | Still Proposed; needs acceptance first |
| Marketplace aggregate checkout (`MvOrderSellerStrategy`, per-seller shipping) | 013 §1–5 | 6.0 | Release gate M-CHECKOUT. Payment handlers sit in plugin 2 |
| Physical goods: classification, readiness, shipping eligibility, review eligibility | 011 | 5.2–5.5 | Needs checkout first |
| Pincode reference data, tax profile, service areas, reliability events | 015 | 8.1–8.5 | Enforcement waits for Legal gates |
| Delivery estimate calculator and binding promise | 016 | 9.1–9.2 | After pincode data |
| `SellerPickupProfile` and the seller GPS capture screen | 017 §8.4 | 10.1 | Stays here (ADR-020 §2) |

**Watch:** this plugin is the one most likely to become unwieldy. If a module needs splitting later, raise an ADR before moving code.

### 3.2 `RazorpayCommercePlugin` — the critical path to taking money

Scope per ARCHITECTURE §4 and §6 and ADR-013 §5: seller `PaymentMethodHandler`, platform handler, `MarketplacePaymentHandler` on the Default Channel, secret configuration, webhook inbox, reconciliation, refunds. This is "a substantial new component", not a port of Vendure's multi-vendor example. **Blocker:** the marketplace payment design gate (routing to seller accounts, settlement, partial failures, refunds, zero commission) is still open (ARCHITECTURE §12). No AI-GUIDE tasks exist yet; they are written when the gate closes.

### 3.3 `BuyerEngagementPlugin`

Private favorites, reviews gated by completion evidence, postpaid buyer-confirmed reviews, moderation (ADR-004). Review eligibility for shipped goods reads the delivery-outcome event from `fulfilment-contracts` and the ADR-017 §5 minimum, not Dispatch's tables. Small compared with plugins 1, 2 and 4. No AI-GUIDE tasks yet.

### 3.4 `BigBlueButtonPlugin` — the education product, and the largest build

| Release | Scope |
|---|---|
| 1.0 | One free room (1:1, 45 min per day default, caps set in the Dashboard), single BBB server, usage ledger; free-room provisioning inside `provisionFromApplication` |
| 1.1 | Persistent rooms, prepaid grants, room types, group meetings, server pools, consent-controlled recordings |
| 1.2 | Operations UX, pools, attendance history, alerts |

Open gates: free-room polling and grace values, five-room and 100+5 capacity testing, recording consent and retention, grant term, price and refund policy (ARCHITECTURE §12). Build in release order and keep services modular. No AI-GUIDE tasks yet.

### 3.5 `AdminSocialAuthPlugin`

Google login for already-provisioned sellers; email must match exactly one Administrator; never creates accounts; native password kept (ADR-010, DEC-026). AI-GUIDE Task 2.9, "after 2.4 is stable", and 2.4 is done, so it can start any time. Dashboard login hosting needs a spike first (VENDURE-ALIGNMENT).

### 3.6 `FulfilmentDispatchPlugin`

Provider interface, handlers, `DispatchRequest`, signed inbox, transition worker, handover code, drop pin, zone configuration, reconciliation, operations page (ADR-017, ADR-020). Pilot scope is fixed in ADR-017 §8: prepaid only, a pincode allowlist (candidate 136118), `local-hub` and `manual`, 2 to 3 riders, free to the buyer. Needs, first: plugin 1's physical goods, pincode data and delivery promise; the driver-service amendment (in its own repository); ADR-019's queue and storage. AI-GUIDE Phase 10.

### 3.7 `PortalServicesPlugin`

Rate card, per-seller overrides, append-only ledger, invoices, entitlements for BBB capacity, reach and ads, hosting plans (ADR-014, AI-GUIDE Phase 7). Last, because it sells things plugins 2 and 4 provide, and every price is blank until Finance signs off (DEC-053).

---

## 4. Standard Vendure packages (not custom plugins)

| Package | State | Why |
|---|---|---|
| `HardenPlugin`, `EmailPlugin`, `DashboardPlugin`, `DefaultSchedulerPlugin`, `McpPlugin` | Registered | As configured |
| `AssetServerPlugin` | Registered, local disk | Gains S3-compatible storage in production (ADR-019 §2) |
| `DefaultJobQueuePlugin` | Registered | Replaced by `BullMQJobQueuePlugin` on Redis in production (ADR-019 §1) |
| `DefaultSearchPlugin` | Registered | Replaced by the Elasticsearch community plugin when pincode reach is built (ADR-015) |
| `RedisCachePlugin` | Not used | Needed before a second server instance (ADR-019 §3) |
| `GraphiqlPlugin` | Dev only | Disabled in production |

## 5. Not Vendure plugins

The Next.js storefront (`apps/storefront`, Phase 6 tasks); the `driver-micro-services` repository and its rider app; any seller or customer mobile apps (planned, no ADR yet); Cloudflare WAF and edge rate limits (Task 3.3). The Redis and object-storage services themselves are infrastructure (ADR-019).

---

## 6. Open housekeeping

- **`CustomerAvatarPlugin`** is registered and no ADR covers it. Decide whether to document it (a short ADR or a section in ARCHITECTURE) or fold it into another plugin. Its `MarketplaceChannelAssignmentStrategy`-style class duplicates the one under `seller-marketplace/checkout/` and is not wired by the plugin itself (ARCHITECTURE §4).
- **`MixedFulfillmentPlugin`** is unregistered. ADR-011 §7 sets two conditions before it may ever be registered; the simpler outcome is to retire it, since ADR-011 uses Vendure's native `manual-fulfillment` and ADR-017 adds provider handlers.
- **AI-GUIDE** has task prompts for plugins 1, 5, 6 and 7 but none yet for plugins 2, 3 and 4. Write them as each plugin's gates close.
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

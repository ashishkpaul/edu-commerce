# ADR-013 — Storefront Deployment Model and Channel Resolution

**Status:** Proposed  
**Date:** 8 December 2026  
**Owners:** Architecture / Engineering / Operations  
**Releases:** 1.0 (development target and first sellers)  
**Extends:** [ADR-001](ADR-001-seller-channel-tenancy.md), [ADR-003](ADR-003-service-commerce.md) · **Supersedes in part:** [ADR-011](ADR-011-physical-goods.md) §3 (the "resolve the seller Channel token per product on the marketplace storefront" direction) · **Related:** [ADR-008](ADR-008-seller-onboarding-auto-provision.md), [ADR-012](ADR-012-seller-category-taxonomy.md)

---

## Context

Saa9vi needs two buyer experiences: **multi-seller discovery** (the marketplace, Default Channel) and **seller storefronts** where a buyer carts and pays one seller, optionally on the seller's own domain. Prepaid checkout must run in the seller Channel (ADR-003, ADR-011), because seller Razorpay PaymentMethods and ShippingMethods are assigned to the seller Channel.

### What the repository does today (verified 8 Dec 2026, `apps/storefront`)

| Area | Current state | Why it matters here |
|---|---|---|
| Channel token source | One process-wide value: `VENDURE_CHANNEL_TOKEN` env, falling back to `NEXT_PUBLIC_VENDURE_CHANNEL_TOKEN`, then `'__default_channel__'` (`src/platform/vendure/api.ts`) | One deployment serves one Channel |
| Per-call override | `query()`/`mutate()` accept `channelToken`, but resolve it as `channelToken \|\| VENDURE_CHANNEL_TOKEN` in **two** places (the query path and the header builder). `src/features/account/upload-avatar-action.ts` builds its own header from the env token. **No caller passes `channelToken`** | The override exists; routing and mapping do not. The `\|\|` fallback silently selects the Default Channel |
| Cached reads | `getActiveChannel()` is `'use cache'` with `cacheLife('hours')` and **no arguments**; products, collections, countries and currency reads also use `'use cache'` with tags such as `products`, `cart`, `active-order` | In a shared deployment these entries would be shared by every host |
| Revalidation | `platform/revalidation/handler.ts` expands tags to `${tag}-${locale}-${currency}` using the **Default Channel's** currencies | No Channel dimension in tags |
| Gateway rewrites | `next.config.ts` rewrites `/shop-api`, `/admin-api`, `/dashboard`, `/mailbox`, `/graphiql` and `/health` to the local Vendure process | On a shared seller host these would expose Admin and Dashboard paths and a raw Shop API |
| Auth cookie | `setAuthToken()` sets the cookie with no `httpOnly`, `secure` or `sameSite` options (`auth-token.ts`) | Must be hardened before multiple hosts share a deployment |
| Proxy | `proxy.ts` only runs `next-intl` middleware; no host handling | Host→Channel mapping is not implemented |
| Email links | One `STOREFRONT_URL` (`email.config.ts`) | Links point at one host |
| Customer assignment | `MarketplaceChannelAssignmentStrategy` allows assignment only to Channels of `ACTIVE` sellers | Good: suspended sellers cannot gain new customers |

### What Vendure does (verified against core `master`, `13b5a59`)

| Behaviour | Source | Consequence |
|---|---|---|
| The Channel token is read from the **query string first**, then the request header (`vendure-token` by default); a missing token becomes `''` | `request-context.service.ts` `getChannelToken` | A client-supplied `?vendure-token=` overrides a header. Never pass client query strings through |
| `''` (or a single-Channel database) resolves to the **Default Channel**; an unknown non-empty token throws `ChannelNotFoundError`; misses are cached | `channel.service.ts` `getChannelFromToken` | "Fail closed" must be implemented **in the storefront**, before the request: a missing mapping must never become an empty token |
| Channel lookups are cached for `entityOptions.channelCacheTtl` (default 30 s) per instance, including misses | `channel.service.ts` | A newly provisioned Channel may be "not found" for up to ~30 s on another instance |
| The Channel token only selects the request Channel; permissions come from the session user | `request-context.service.ts` | A token is a selector, not authorization (ADR-001) |
| A session is **not** tied to one Channel. When a request's Channel differs from `session.activeChannelId`, the guard stores the new `activeChannel` on the session and, for an authenticated user, calls `customerChannelAssignmentService.tryAssignToActiveChannel` | `auth-guard.ts`, `session.service.ts` | Alternating tokens in one session causes a DB write each time and can assign the customer to Channels |
| The session's `activeOrderId` is used only if that Order belongs to the **current** Channel; otherwise an authenticated Customer's active Order is looked up per Channel, and a guest gets a new Order | `default-active-order-strategy.ts`, `order.service.ts` `getActiveOrderForUser` | Logged-in customers keep one cart per Channel; guests lose the other Channel's cart |
| Channel creation assigns the **Customer role** to the new Channel | `channel.service.ts` `assignDefaultRolesToChannel` | The same Customer credentials authenticate on every seller Channel |

---

## Decision

### 1. Two deployments of one codebase

| | **Marketplace storefront** | **Shared seller storefront** |
|---|---|---|
| Mode | `STOREFRONT_MODE=marketplace` | `STOREFRONT_MODE=seller` |
| Channel | **Default Channel**, fixed by configuration | Mapped per request host (§2) |
| Purpose | Discovery: home, search, collections, seller and product pages (read-only), seller application (`/become-a-seller`), static pages | Seller-branded catalogue, buyer account, **cart, checkout, orders, reviews** |
| Hosts | `saa9vi.com` (marketplace host) | Platform seller hosts and seller custom domains |
| Cart / checkout | **None** — "Buy" links hand off to the seller host | Yes — runs in the seller Channel |

- Nginx routes marketplace hosts to the marketplace deployment and every seller host to the shared seller deployment. There is **no per-seller deployment** in 1.x.
- **Why the marketplace has no cart:** prepaid checkout must run in the seller Channel (ADR-011). Giving the marketplace a cart would mean switching Channel tokens inside one browser session — see the Vendure session behaviour above (per-switch DB writes, lost guest carts, per-Channel carts to present). One host = one Channel removes that whole class of behaviour.
- Product decision (to confirm): buyers log in on the seller host they buy from; accounts are shared in Vendure, sessions are not (§6).

### 2. Host → Channel mapping (trusted, server-side, allow-list)

- The seller deployment resolves the request host against a **server-side allow-list** (`SellerHostMap`). The browser never supplies, selects or sees a mapping input other than its own `Host`.
- Entry: `{ host, channelCode, channelToken, sellerCode, enabled }`. Hosts are exact strings; there is **no wildcard or suffix matching** at runtime. Platform hosts (`<seller-code>.<platform-domain>`) are generated entries, not patterns.
- **Source, staged:**
  - **Stage 0 (development and 1.0):** a JSON map loaded at server start from `SELLER_HOST_MAP_FILE` (a deployment secret/config file, never committed with real tokens). Operations add an entry when a seller is provisioned or a custom domain is approved.
  - **Stage 1 (deferred, open gate):** a `SellerDomain` entity in SellerMarketplacePlugin (host, Channel, verified status, primary flag) with DNS-based ownership verification, read by the storefront over an authenticated server-to-server call with a short-TTL cache.
- **Normalisation** (before lookup): take the host from `X-Forwarded-Host` **only because Nginx sets it** (§9), otherwise `Host`; lowercase; strip the port; strip a trailing dot; convert IDN to ASCII; reject empty, IP-literal, over-length or malformed values.
- **Fail closed:**
  - Unknown, unmapped or disabled host → HTTP 404 page, **no request to Vendure**.
  - Mapped seller not `ACTIVE` (suspended, rejected, deleted) → "store unavailable" page, no Vendure catalogue calls.
  - A missing `channelToken` can never reach Vendure (it would resolve to the Default Channel).
- Dev: `STOREFRONT_MODE=seller` with `seller-a.localhost:3001`-style hosts in the map (browsers resolve `*.localhost` to loopback).

### 3. Token handling in code

- The Channel token is computed **server-side only**, from the resolved host, once per request, and passed explicitly as `channelToken`.
- `api.ts` changes: in `seller` mode `channelToken` is **required** and the call **throws** if it is missing; the `|| VENDURE_CHANNEL_TOKEN` fallback is removed from both code paths; `VENDURE_CHANNEL_TOKEN` is honoured only in `marketplace` mode; `NEXT_PUBLIC_VENDURE_CHANNEL_TOKEN` is removed; `upload-avatar-action.ts` uses the same resolver.
- Any browser-originated request that is forwarded to Vendure has its `vendure-token` header **and** `?vendure-token=` query parameter stripped before the mapped token is injected.
- A Channel token is a selector (ADR-001): not a secret, not authorization. Authorization still comes from the session and server-side ownership checks.

### 4. No raw gateway on seller hosts

- In `seller` mode the Shop API is reached only through server code (Server Components, Server Actions, route handlers) that inject the mapped token. The `next.config.ts` rewrites for `/shop-api`, `/admin-api`, `/dashboard`, `/mailbox` and `/graphiql` are **not** active in seller mode. For marketplace mode, `/admin-api`, `/dashboard`, `/mailbox` and `/graphiql` are removed in production and the `/shop-api` rewrite is kept only if a verified browser-side use remains (none was found in `apps/storefront/src` on 8 Dec 2026). Nginx also returns 404 for these paths on seller hosts.
- Admin API and Dashboard stay on `core.saa9vi.com` only.

### 5. Cache partitioning

- Every cached read carries the Channel as an **explicit key**: resolve the host outside the cached scope and pass `channelCode` into the `'use cache'` function as an argument (request data is not read inside it). `getActiveChannel()` takes the Channel.
- Cache tags gain a Channel dimension: `ch:<channelCode>:<tag>-<locale>-<currency>`. Revalidation webhooks carry the Channel and expand to that Channel's currencies and locales instead of the Default Channel's.
- Static/ISR route output for seller hosts must be keyed by host/Channel (for example, `proxy.ts` rewrites seller-host requests under a host-keyed segment) or the route is dynamic. A route that is identical for two hosts must never share a cached entry.
- Public catalogue reads send **no session token** (also required so they do not trigger the session Channel switch).
- CDN/edge cache keys include the host.

### 6. Sessions and cookies

- The auth cookie is **host-only** (no `Domain` attribute), `httpOnly`, `secure` in production, `sameSite=lax`; use a `__Host-` prefix where the deployment allows.
- One host = one Channel, so a Vendure session does not switch Channels in normal use. Mixing tokens inside one host's session is a defect.
- A buyer logs in separately on each seller host in 1.x. Cross-host single sign-on is deferred.

### 7. Customers

- Customer accounts are shared; Vendure grants the Customer role to every Channel, so one set of credentials works everywhere.
- On the first authenticated request on a seller host the Customer is assigned to that Channel, but only if the seller is `ACTIVE` (existing `MarketplaceChannelAssignmentStrategy`).

### 8. Transactional email

- Customer-facing links (verification, password reset, order links) must point at the **originating storefront host**. The single `STOREFRONT_URL` becomes the marketplace default; a per-Channel storefront base URL (from the host map) is used for seller-host customers. Exact EmailPlugin wiring is verified at implementation.

### 9. Edge and trust

- Nginx sets `Host` and `X-Forwarded-Host` and **overwrites** any client-supplied `X-Forwarded-Host`; the Next.js processes accept connections only from Nginx or the Cloudflare tunnel. If the origin were directly reachable, the allow-list still fails closed on unknown hosts, but spoofed hosts must not be trusted.
- Cloudflare WAF and rate limits (DEC-028) extend to seller hosts.
- TLS certificates and DNS ownership verification for custom domains are an **open gate** (certificate automation, validation method, renewal, revocation).

### 10. Lifecycle

- Provisioning (ADR-008) results in a platform-host entry. Because the Channel token exists only after provisioning and other instances may cache a "not found" for up to `channelCacheTtl` (30 s), activating the entry waits or retries.
- Suspend, reject or delete disables the host entry (fail closed). Removing a custom domain disables only that entry.

### 11. Checkout and shipping

- On a seller host, cart, shipping eligibility and payment already run in the seller Channel, so seller Razorpay PaymentMethods and seller ShippingMethods are resolved by construction. This satisfies ADR-011 §3.
- The `seller-scoped-shipping-eligibility` checker (ADR-011 §4) and the payment-boundary `singleSellerOrderProcess` remain as defence in depth.

### 12. SEO and duplicate pages

- Seller products are visible on the marketplace (read-only) and on the seller host. Which host is canonical is a product/SEO decision (open gate); until decided, each seller-host page sets `rel=canonical` to itself.

---

## Alternatives considered

- **One deployment per seller with a fixed token:** works, but multiplies deployments and configuration per seller. Acceptable later for an enterprise single-seller case; not the 1.x target.
- **Marketplace-hosted per-seller carts** (marketplace resolves the seller token per product): rejected for 1.x — alternates tokens within one session (session write per switch, guests lose carts), needs a multi-cart UI, and mixes seller checkouts on one origin and cookie jar.
- **Path-based sellers on one host** (`/s/<seller>`): rejected for cart/checkout — all sellers would share one cookie jar and origin; no seller custom domains.
- **Client-selected Channel (token in URL, header or cookie):** rejected — the browser must not choose the Channel.
- **Wildcard host pattern resolution:** rejected — a pattern match would resolve non-existent sellers; the allow-list is the only source of truth.

---

## Consequences

- One mode switch and one resolver in `apps/storefront`; `api.ts`, `channel.ts`, cache tags, the revalidation handler, `proxy.ts`, `next.config.ts` and `auth-token.ts` change.
- The marketplace has no cart in 1.x; "Buy" is a hand-off. This changes the buyer journey and needs product confirmation.
- Operations own the host map until `SellerDomain` exists; custom-domain onboarding is manual and slow by design.
- Every cached read now needs a Channel argument — a mechanical but wide change.

---

## Validation — release gate **G-STORE**

All of the following must pass (automated where possible) before any seller host serves buyers.

**Hostname mapping**
- Mapped host → that Channel's data only; unknown, unmapped, disabled, IP-literal, empty and over-length hosts → 404 and **zero** requests to Vendure.
- Case, port, trailing-dot and IDN variants of a mapped host resolve identically; a look-alike host does not.
- A spoofed `X-Forwarded-Host` from the internet is overwritten by Nginx; direct-to-origin access is blocked.
- A mapped seller that is suspended/rejected/deleted fails closed.
- A missing mapped token throws before any request is sent (no Default Channel fallback).

**Cache isolation**
- Two seller hosts requesting the same path return their own products, prices, currency and Channel configuration; neither is served from the other's cache entry (data cache, route cache and CDN).
- A revalidation webhook for seller A does not invalidate or populate seller B's entries.
- `getActiveChannel()` for two hosts returns two different Channels.

**Cart and session**
- A client-sent `vendure-token` header or `?vendure-token=` on seller-host traffic is ignored/stripped; the request still runs in the mapped Channel.
- `/shop-api`, `/admin-api`, `/dashboard`, `/mailbox` and `/graphiql` are not reachable on seller hosts.
- The same buyer logged in on two seller hosts has separate carts, each in its own Channel; the Customer is assigned to both Channels (when both sellers are `ACTIVE`).
- A cart created on host A is not visible on host B; cookies are host-only.
- Checkout on a seller host offers only that seller's PaymentMethod and ShippingMethods; seller B's methods are not eligible for seller A's Order.
- Guest and authenticated flows, and logout, leave no session crossing hosts.

**Email**
- Verification and password-reset links created from a seller host point at that host.

## Open gates

| Gate | Owner |
|---|---|
| Confirm: marketplace has no cart in 1.x; "Buy" hands off to the seller host | Product |
| Platform seller-host naming (`<seller-code>.<platform-domain>`) and reserved names | Product/Operations |
| Custom-domain onboarding: DNS ownership verification, TLS issuance and renewal | Operations |
| `SellerDomain` entity and storefront-to-server lookup (Stage 1) | Architecture |
| Cross-host single sign-on | Product |
| Canonical host for seller product pages | Product/SEO |
| Per-Channel email base URL wiring | Engineering |

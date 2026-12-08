# ADR-013 — Storefront Deployment Model and Channel Resolution

**Status:** Accepted (amended 8 December 2026 — supersedes the Proposed draft of 8 December 2026)
**Date:** 8 December 2026
**Owners:** Architecture / Engineering / Operations
**Releases:** 1.0 (development target and first sellers)
**Extends:** [ADR-001](ADR-001-seller-channel-tenancy.md), [ADR-003](ADR-003-service-commerce.md)
**Amends:** [ADR-011](ADR-011-physical-goods.md) §3 (seller Channel context is preserved; the mechanism changes from host-based to `OrderSellerStrategy`-based, retaining the host-based model for optional seller storefronts)
**Related:** [ADR-008](ADR-008-seller-onboarding-auto-provision.md), [ADR-012](ADR-012-seller-category-taxonomy.md)

---

## Context

Saa9vi is a multi-seller education marketplace. Buyers need to discover services from many sellers, add items from different sellers to one cart, and complete a single checkout without switching hosts. Optionally, a seller may also offer their own branded storefront on a custom domain.

The earlier proposed draft of this ADR chose "marketplace is discovery only; Buy hands off to the seller host" as a product decision. That decision is **not accepted**: it removes marketplace cart and checkout, which contradicts the multi-seller marketplace product goal.

### Why the earlier draft rejected marketplace cart/checkout — and why that reasoning does not hold

The draft cited Vendure's per-switch session behaviour (a DB write per Channel switch, lost guest carts, per-Channel active orders) as the reason to avoid switching Channel tokens in one session. That reasoning is correct as a description of what happens when you alternate tokens — but the solution is to **never switch tokens in the marketplace session**, not to remove the cart.

Vendure's own multi-vendor example demonstrates the correct architecture: the marketplace storefront operates entirely in the **Default Channel**. Buyers add items from multiple sellers to one Default Channel order. `OrderSellerStrategy` associates each order line with a seller Channel at the time of addition (`setOrderLineSellerChannel`) and splits the aggregate into per-seller Channel orders at checkout (`splitOrder`). The session never switches channels; the Default Channel token is used throughout.

### What the repository does today (verified 8 Dec 2026, `apps/storefront`)

| Area | Current state | Consequence |
|---|---|---|
| Channel token source | One process-wide `VENDURE_CHANNEL_TOKEN` env, falling back to `NEXT_PUBLIC_VENDURE_CHANNEL_TOKEN`, then `'__default_channel__'` | All calls today already use the Default Channel |
| Cached reads | `getActiveChannel()` is `'use cache'` with `cacheLife('hours')` and no arguments | Cache entries are unsegmented; needs Channel argument for seller storefronts |
| Revalidation | Tags are `${tag}-${locale}-${currency}` using Default Channel currencies | Adequate for the marketplace; needs Channel dimension for seller storefronts |
| `SingleSellerOrderInterceptor` | Rejects adding a line from a different seller than any existing line | Must be adapted: mixed-seller aggregate Orders are **expected** in the marketplace; per-seller Order isolation is enforced after splitting |
| `singleSellerOrderProcess` | Blocks `ArrangingPayment` / `PaymentAuthorized` / `PaymentSettled` unless exactly one seller Channel | Must be adapted: applies to **split seller Orders**, not the aggregate |
| Auth cookie | `setAuthToken()` sets cookie with no `httpOnly`, `secure` or `sameSite` options | Must be hardened |
| Gateway rewrites | `next.config.ts` rewrites `/shop-api`, `/admin-api`, `/dashboard`, `/mailbox`, `/graphiql` | Admin paths must not be exposed on seller-host deployments |

### What Vendure provides

| Behaviour | Source | Consequence |
|---|---|---|
| `OrderSellerStrategy.setOrderLineSellerChannel(ctx, orderLine)` — called after a line is added to an Order — associates the line with a seller Channel | `order.service.ts` | Each line carries a `sellerChannelId`; no session Channel switch needed |
| `OrderSellerStrategy.splitOrder(ctx, order)` — called at the start of `ArrangingPayment` — produces an array of `CreateOrderInput` for seller Channel Orders | `order-seller.strategy.ts` default | The aggregate stays in the Default Channel; seller Channel Orders are created by the strategy |
| `ShippingEligibilityChecker.check(ctx, order, args, method)` receives the `method` argument | `shipping-eligibility-checker.ts` | A checker can limit a method to lines belonging to that method's seller |
| `ShippingLineAssignmentStrategy.assignShippingLineToOrderLines(ctx, shippingLine, order)` — assigns a shipping line to the order lines it covers | `shipping-line-assignment.strategy.ts` | Enables per-seller shipping methods to apply only to that seller's lines in the aggregate order |
| Channel token is read from the query string first, then `vendure-token` header; `''` resolves to Default Channel; unknown non-empty token throws `ChannelNotFoundError` | `request-context.service.ts` | A client-supplied `?vendure-token=` can override; must be stripped before forwarding |
| A session does not switch Channels as long as the same Channel token is sent | `auth-guard.ts`, `session.service.ts` | Fixed Default Channel token in the marketplace = no session-switch side effects |

---

## Decision

### 1. Marketplace storefront: full cart and checkout in the Default Channel

The marketplace storefront (`saa9vi.com`) operates in the **Default Channel** for the entire buyer journey: discovery, cart, and checkout.

- Buyers add items from multiple sellers to one Default Channel aggregate Order.
- `OrderSellerStrategy` (a custom implementation, `MvOrderSellerStrategy`) associates each line with a seller Channel via `setOrderLineSellerChannel` and splits the aggregate into per-seller Channel Orders at `ArrangingPayment` via `splitOrder`.
- The session never switches Channel tokens in the marketplace. The Default Channel token is used for every call.
- This eliminates all of the session-switching side effects (per-switch DB writes, lost guest carts, per-Channel active orders) that the earlier draft cited as a reason to remove the cart.
- Mixed-seller aggregate Orders are **expected and correct** in this model. The per-seller isolation invariant is enforced on the resulting **split seller Orders**, not on the aggregate.

### 2. Payment: marketplace-level payment method in the Default Channel

Seller Razorpay `PaymentMethod` entries are assigned to seller Channels and are **not** visible in the Default Channel. The aggregate Default Channel Order therefore needs a marketplace-level payment method.

- A `MarketplacePaymentHandler` is defined in `RazorpayCommercePlugin` and assigned to the Default Channel.
- At checkout the buyer pays once through the marketplace payment method against the aggregate Order.
- After `splitOrder`, each resulting seller Order must be reconciled: payments are routed to the appropriate seller's Razorpay account (or settled via a platform-managed escrow step, depending on the payment design — see open gates).
- Seller `PaymentMethod` entries in seller Channels remain active and are used when a buyer checks out on the **optional seller storefront** (§5).
- The Vendure multi-vendor example's `connectedPaymentHandler` is a demonstration only. Saa9vi's `MarketplacePaymentHandler` must handle: multi-seller payment routing, Razorpay order/payment-link creation, webhook ingestion and idempotent reconciliation, settlement to each seller's merchant account, partial failures, refunds per seller Order, and zero commission (ADR-002). This is a significant engineering workload and is an open gate (§7).

### 3. Order splitting and per-seller order management

`MvOrderSellerStrategy` implements `OrderSellerStrategy`:

- `setOrderLineSellerChannel(ctx, orderLine)`: resolves the seller Channel from `orderLine.productVariant.product.channels` (the channel whose `seller` relation is set) and writes `orderLine.sellerChannelId`.
- `splitOrder(ctx, order)`: groups lines by `sellerChannelId`, produces one `CreateOrderInput` per seller Channel, and returns the array. Vendure creates seller Channel Orders from these inputs and links them to the aggregate via `Order.sellerOrders`.
- Each resulting seller Order contains only that seller's lines (single-seller invariant preserved on split Orders).
- Seller Channel Orders use the seller's `PaymentMethod` (for seller storefront checkout) or are funded by the marketplace payment reconciliation (for marketplace checkout).

### 4. Shipping: per-seller methods in the aggregate order

- A `SellerScopedShippingEligibilityChecker` returns `true` only when the ShippingMethod belongs to the seller Channel of **all** order lines in the method's scope.
- A `SellerShippingLineAssignmentStrategy` assigns each shipping line to the lines belonging to its seller's Channel.
- The buyer selects one shipping method per seller's group of lines during marketplace checkout. The aggregate Order carries multiple shipping lines; each maps to one seller.
- This is the same pattern as Vendure's multi-vendor shipping eligibility checker and shipping-line assignment strategy.
- After `splitOrder`, each seller Order inherits the relevant shipping line for that seller's lines.

### 5. Single-seller checkout control changes

The existing guards must be adapted:

| Control | Current behaviour | Required change |
|---|---|---|
| `SingleSellerOrderInterceptor` (`OrderInterceptor`) | Rejects adding a line from a different seller than any existing line | **Remove** this restriction for Default Channel (marketplace) Orders. It may be retained for seller Channel Orders (optional seller storefronts), where a single-seller invariant at cart time is still appropriate |
| `singleSellerOrderProcess` (`OrderProcess`) | Blocks `ArrangingPayment` etc. unless exactly one seller Channel on the aggregate | **Apply only to split seller Channel Orders**, not the Default Channel aggregate. The aggregate will have multiple seller Channels by design; `splitOrder` enforces per-seller isolation |
| `autoServiceOrderProcess` / payment-boundary checks | Checks `canAcceptPrepaidPayments`, no `POSTPAID_SERVICE` lines, etc. | Retain these checks on each **split seller Order** |

The result: the aggregate Default Channel Order may have lines from multiple sellers. Each resulting seller Order has lines from exactly one seller, is in the seller Channel, and is subject to the existing single-seller payment controls.

### 6. Optional seller storefronts (unchanged from earlier design)

Sellers may optionally operate a branded storefront on a custom domain or on a platform-generated seller subdomain (`<seller-code>.saa9vi.com`). This is an optional add-on and is **not required** for a buyer to purchase from that seller.

When deployed:

- The seller storefront runs `STOREFRONT_MODE=seller`.
- It resolves the request host against a **trusted server-side allow-list** (`SellerHostMap`) to the seller Channel token.
- Unknown, unmapped, disabled or suspended seller hosts fail closed (HTTP 404, no Vendure call).
- The seller's existing `PaymentMethod` and `ShippingMethods` resolve naturally because the session is in the seller Channel.
- `SingleSellerOrderInterceptor` applies on seller Channel Orders (single-seller invariant at cart time).
- Cache entries, tags and revalidation carry the Channel code as a key dimension so seller storefronts do not share cache with the marketplace or each other.
- Raw `/shop-api`, `/admin-api`, `/dashboard`, `/mailbox` and `/graphiql` pass-through is not active on seller hosts.
- Auth cookie is `httpOnly`, `secure` in production, `sameSite=lax`, no `Domain` attribute (host-only).

### 7. Token handling

- The Default Channel token (empty string or `__default_channel__`) is used for all marketplace calls. No caller passes `channelToken` in the marketplace storefront.
- For seller storefronts, the channel token is computed server-side from the resolved host and is passed explicitly as `channelToken`. The `|| VENDURE_CHANNEL_TOKEN` fallback is removed in seller mode; the call throws if the token is missing.
- Any browser-originated request forwarded to Vendure has its `vendure-token` header and `?vendure-token=` query parameter stripped before the mapped token is injected (seller mode) or before the Default Channel token is used (marketplace mode).

---

## Alternatives considered

- **Marketplace is discovery-only; Buy hands off to seller host (previous proposed draft):** rejected — removes the multi-seller cart that is the core marketplace value; the session-switching problem it cited is avoided by keeping one Channel throughout, not by removing the cart.
- **Alternate Channel tokens within one session per product:** rejected — per-switch DB writes, lost guest carts; the `OrderSellerStrategy` model avoids this entirely.
- **One deployment per seller with a fixed token:** retains as an enterprise option for the future; not the 1.x seller storefront approach.
- **Path-based sellers on one host (`/s/<seller>`):** rejected for checkout — shared cookie jar, no custom domains.
- **Client-selected Channel (token in URL, header or cookie):** rejected — the browser must not select the Channel.

---

## Consequences

- The marketplace storefront changes are minimal: it already uses the Default Channel. The main additions are `MvOrderSellerStrategy`, the shipping eligibility checker and shipping-line assignment strategy, the marketplace `PaymentMethod`, and adapting the two single-seller guards.
- `SingleSellerOrderInterceptor` must be removed or relaxed for Default Channel Orders. This is a behavioural change to the existing order guards.
- Marketplace payment handling (routing, reconciliation, refunds) is a substantial new component in `RazorpayCommercePlugin`. It is not a port of the Vendure example's `connectedPaymentHandler`.
- Optional seller storefronts require the host-mapping, cache-partitioning and cookie-hardening changes described in §6, plus the release gate G-STORE below.
- The release gate G-STORE (§Validation) must pass before any seller host serves buyers. Marketplace cart and checkout gate is separate and listed in the open gates below.

---

## Validation — release gate **G-STORE** (seller storefronts only)

**Hostname mapping**
- Mapped host → that Channel's data only; unknown, unmapped, disabled, IP-literal, empty and over-length hosts → 404 and zero requests to Vendure.
- Case, port, trailing-dot and IDN variants of a mapped host resolve identically; a look-alike host does not.
- Spoofed `X-Forwarded-Host` from the internet is overwritten by Nginx; direct-to-origin is blocked.
- Suspended/rejected/deleted seller → store unavailable, fail closed.
- Missing mapped token throws before any request is sent (no Default Channel fallback in seller mode).

**Cache isolation (seller storefronts)**
- Two seller hosts requesting the same path return their own products, prices and Channel configuration; neither is served from the other's cache.
- A revalidation webhook for seller A does not invalidate or populate seller B's entries.

**Cart and session (seller storefronts)**
- Client-sent `vendure-token` header or `?vendure-token=` on seller-host traffic is stripped; the mapped Channel is used.
- `/shop-api`, `/admin-api`, `/dashboard`, `/mailbox` and `/graphiql` are not reachable on seller hosts.
- Checkout on a seller host offers only that seller's PaymentMethod and ShippingMethods.
- Guest and authenticated flows and logout leave no cross-host session leakage.

**Marketplace aggregate checkout (separate gate — M-CHECKOUT)**
- A buyer can add lines from two different sellers to one Default Channel Order.
- Each line's `sellerChannelId` is set correctly by `MvOrderSellerStrategy.setOrderLineSellerChannel`.
- `splitOrder` produces one seller Channel Order per seller; each contains only that seller's lines.
- Each seller Order is subject to the single-seller payment boundary (`singleSellerOrderProcess`).
- Per-seller ShippingMethods are eligible only for lines belonging to that seller; the assignment strategy maps each shipping line to the correct lines.
- Marketplace `PaymentMethod` is available in the Default Channel and absent from individual seller Channels.
- A `POSTPAID_SERVICE` line in the aggregate prevents marketplace checkout (carry-through of the existing rule to split Orders).
- Webhook idempotency and seller credential resolution per seller Order.

---

## Open gates

| Gate | Owner |
|---|---|
| **Marketplace payment design**: routing aggregate payment to seller Razorpay accounts; settlement flow; partial failures; refunds per seller Order; webhook reconciliation; zero commission | Product / Finance / Engineering |
| Confirm `MvOrderSellerStrategy` interface against installed Vendure 3.8.2 (`setOrderLineSellerChannel`, `splitOrder` signatures) | Engineering |
| `SingleSellerOrderInterceptor` relaxation scope: remove for Default Channel only, or retire entirely | Architecture |
| Marketplace checkout gate M-CHECKOUT | Engineering |
| Platform seller-host naming (`<seller-code>.<platform-domain>`) and reserved names | Product/Operations |
| Custom-domain onboarding: DNS ownership verification, TLS issuance and renewal | Operations |
| `SellerDomain` entity and storefront-to-server lookup (Stage 1, replaces JSON host-map file) | Architecture |
| Cross-host single sign-on | Product |
| Canonical host for seller product pages (SEO) | Product/SEO |
| Per-Channel email base URL wiring | Engineering |

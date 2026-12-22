# ADR-013 — Storefront Deployment Model and Channel Resolution

**Status:** Accepted (amended 8 December 2026 — supersedes the Proposed draft of 8 December 2026)
**Date:** 8 December 2026
**Source corrections:** 8 December 2026 — checked against Vendure `master` (`order-seller-strategy.ts`, `order-splitter.ts`, `default-order-process.ts`, multivendor example plugin): split timing, `splitOrder` return type, payment-boundary placement, shipping-method channel assignment, stock allocation, §8 added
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

Vendure's own multi-vendor example demonstrates the correct architecture: the marketplace storefront operates entirely in the **Default Channel**. Buyers add items from multiple sellers to one Default Channel order. `OrderSellerStrategy` associates each order line with a seller Channel at the time of addition (`setOrderLineSellerChannel`) and, once the aggregate has been paid, core's `OrderSplitter` creates per-seller Channel orders from the strategy's `splitOrder` result. The session never switches channels; the Default Channel token is used throughout.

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
| `OrderSellerStrategy.setOrderLineSellerChannel(ctx, orderLine)` is called by `OrderModifier` when a **new** OrderLine is created. It **returns** the seller `Channel`; core stores it as `OrderLine.sellerChannel` (`sellerChannelId`) | `order-modifier.ts`, `order-seller-strategy.ts` | The strategy does not write `sellerChannelId` itself. No session Channel switch is needed |
| `OrderSellerStrategy.splitOrder(ctx, order)` returns `SplitOrderContents[]` (`channelId`, `state`, `lines`, `shippingLines`). Core's `OrderSplitter` (not the strategy) creates the seller Orders (type `Seller`, `aggregateOrderId` set, lines and shipping lines **duplicated** as new rows), marks the original `Aggregate`, then calls `afterSellerOrdersCreated`. It runs from `OrderProcess.onTransitionEnd` when `OrderPlacedStrategy.shouldSetAsPlaced` is true — by default `ArrangingPayment → PaymentAuthorized/PaymentSettled`, i.e. **after the aggregate has been paid** | `order-seller-strategy.ts`, `order-splitter.ts`, `default-order-process.ts`, `default-order-placed-strategy.ts` | The buyer is charged once against the Default Channel aggregate **before** the split. Readiness and payment-boundary checks must pass on the aggregate before the charge; nothing can reject a seller Order "before payment" |
| `OrderSellerStrategy.afterSellerOrdersCreated(ctx, aggregate, sellerOrders)` is the hook for per-seller payment processing and seller-borne fee accrual (a ledger entry, and in `NETTED` mode a negative fixed `Surcharge` on the split seller Order only, never on an Order the buyer pays; ADR-014 §3). The Vendure example calls `addPaymentToOrder` on each seller Order here (a transfer to the seller's connected account) | `order-seller-strategy.ts`, multivendor example `mv-order-seller-strategy.ts` | Seller settlement belongs here. The buyer charge (aggregate Payment) and seller settlement (seller-Order Payments) are separate records |
| `ShippingMethod` and `PaymentMethod` resolution is Channel-scoped. The splitter deliberately does not recalculate seller-Order shipping, because a method not assigned to the seller Channel would be dropped | `order-splitter.ts` | To be offered on the Default Channel aggregate, a seller's ShippingMethod must be assigned to **both** the Default Channel and its seller Channel. The example's checker and assignment strategy assume "exactly two Channels: Default + seller" |
| `DefaultStockAllocationStrategy` allocates on `ArrangingPayment → PaymentAuthorized/PaymentSettled` for any order and has no aggregate exclusion; seller Orders hold **duplicated** OrderLines | `default-stock-allocation-strategy.ts`, `default-order-process.ts` | Depending on the `state` that `splitOrder` gives seller Orders, stock can be allocated for the aggregate lines and again for the seller lines. A custom `StockAllocationStrategy` is needed and must be tested (§8) |
| `ShippingEligibilityChecker.check(ctx, order, args, method)` receives the `method` argument | `shipping-eligibility-checker.ts` | A checker can limit a method to lines belonging to that method's seller |
| `ShippingLineAssignmentStrategy.assignShippingLineToOrderLines(ctx, shippingLine, order)` — assigns a shipping line to the order lines it covers | `shipping-line-assignment.strategy.ts` | Enables per-seller shipping methods to apply only to that seller's lines in the aggregate order |
| Channel token is read from the query string first, then `vendure-token` header; `''` resolves to Default Channel; unknown non-empty token throws `ChannelNotFoundError` | `request-context.service.ts` | A client-supplied `?vendure-token=` can override; must be stripped before forwarding |
| A session does not switch Channels as long as the same Channel token is sent | `auth-guard.ts`, `session.service.ts` | Fixed Default Channel token in the marketplace = no session-switch side effects |

---

## Decision

### 1. Marketplace storefront: full cart and checkout in the Default Channel

The marketplace storefront (`saa9vi.com`) operates in the **Default Channel** for the entire buyer journey: discovery, cart, and checkout.

- Buyers add items from multiple sellers to one Default Channel aggregate Order.
- `OrderSellerStrategy` (a custom implementation, `MvOrderSellerStrategy`) associates each line with a seller Channel via `setOrderLineSellerChannel` and describes how the aggregate is split (`splitOrder`). Core's `OrderSplitter` then creates the per-seller Channel Orders **after the aggregate is paid** (`ArrangingPayment → PaymentAuthorized/PaymentSettled` with the default `OrderPlacedStrategy`).
- The session never switches Channel tokens in the marketplace. The Default Channel token is used for every call.
- This eliminates all of the session-switching side effects (per-switch DB writes, lost guest carts, per-Channel active orders) that the earlier draft cited as a reason to remove the cart.
- Mixed-seller aggregate Orders are **expected and correct** in this model. The per-seller isolation invariant is enforced on the resulting **split seller Orders**, not on the aggregate.

### 2. Payment: marketplace-level payment method in the Default Channel

Seller Razorpay `PaymentMethod` entries are assigned to seller Channels and are **not** visible in the Default Channel. The aggregate Default Channel Order therefore needs a marketplace-level payment method.

- A `MarketplacePaymentHandler` is defined in `RazorpayCommercePlugin` and assigned to the Default Channel.
- At checkout the buyer pays once through the marketplace payment method against the aggregate Order.
- **Zero-commission settlement is automatic, not manual.** The intended mechanism is Razorpay's marketplace settlement product (Route / linked accounts): the buyer is charged once on the aggregate, and the gateway splits the proceeds to each seller's linked merchant account at settlement — one transfer per split seller Order. Saa9vi records a 0% commission line per split (ADR-002); the platform account is a pass-through, not a float that accumulates seller funds, so the zero-commission model carries no manual money-movement workload. The residual question — whether this settlement product and its terms fit the zero-commission model under applicable payment-intermediary and e-commerce rules — stays with the Finance/Legal open gate (§8).
- Sequence: (1) the buyer pays once against the aggregate; (2) on `PaymentAuthorized/PaymentSettled` core places the Order and runs `OrderSplitter`; (3) `afterSellerOrdersCreated` is the hook for seller-borne fee accrual (flag-controlled ledger entry, ADR-014 §3) and per-seller payment processing — routing to each seller's Razorpay account or a platform-managed settlement step (see open gates). Because the buyer is charged **before** the split, every readiness and payment-boundary check (§5) must pass on the aggregate before the charge is created.
- Seller `PaymentMethod` entries in seller Channels remain active and are used when a buyer checks out on the **optional seller storefront** (§5).
- The Vendure multi-vendor example's `connectedPaymentHandler` is a demonstration only. Saa9vi's `MarketplacePaymentHandler` must handle: multi-seller payment routing, Razorpay order/payment-link creation, webhook ingestion and idempotent reconciliation, settlement to each seller's merchant account, partial failures, refunds per seller Order, and zero commission (ADR-002). This is a significant engineering workload and is an open gate (§7). The gateway-safety rules the handlers must follow (fail-closed order ownership, `paymentPurpose` flow separation, re-reading provider truth with exact amount and currency, global `transactionId` uniqueness, persist-before-process webhook inbox with a claim-and-lease worker, encrypted rotating credentials) are listed as P1 to P8 in [PLUGIN-ROADMAP §3.2](../implementation/PLUGIN-ROADMAP.md); they cover the single-merchant parts only, and Route transfers, partial failure and refunds remain this gate.

### 3. Order splitting and per-seller order management

`MvOrderSellerStrategy` implements `OrderSellerStrategy`:

- `setOrderLineSellerChannel(ctx, orderLine)`: resolves the seller Channel from the variant's Channels (the non-Default Channel that has a `seller`; Saa9vi's one-primary-Channel-per-Seller rule, ADR-001, makes this unambiguous) and **returns** it. Core stores it as `OrderLine.sellerChannel`. Lines whose variant has no seller Channel (unexpected) must fail the payment-boundary check rather than be silently left out of the split.
- `splitOrder(ctx, order)`: groups lines by `sellerChannelId` and returns one `SplitOrderContents` (`channelId`, `state`, `lines`, `shippingLines`) per seller, with the shipping lines whose `shippingLineId` the seller's lines carry. Core's `OrderSplitter` creates the seller Orders from this, links them through `Order.sellerOrders` / `aggregateOrderId`, recalculates line prices and promotions in the seller Channel, and does **not** recalculate shipping price or tax. The initial `state` chosen here decides whether the seller Order later passes through payment transitions (see §8).
- Each resulting seller Order contains only that seller's lines (single-seller invariant preserved on split Orders).
- Seller Channel Orders use the seller's `PaymentMethod` (for seller storefront checkout) or are funded by the marketplace payment reconciliation (for marketplace checkout).

### 4. Shipping: per-seller methods in the aggregate order

- A `SellerScopedShippingEligibilityChecker` returns `true` when the ShippingMethod's seller Channel matches the `sellerChannelId` of **at least one** order line (the Vendure example's semantics); `SellerShippingLineAssignmentStrategy` then assigns the shipping line to exactly that seller's lines. "Every order line" would make every seller method ineligible on a mixed-seller aggregate, so ADR-011's single-seller wording applies only to orders that contain one seller's lines.
- Each seller ShippingMethod must be assigned to **both** the Default Channel and its seller Channel. ADR-008 §5 records that the ShippingMethod is created in the Default Channel context and then assigned to the seller Channel, so it is already in both (the code comment "appears in that channel only" is stale). `provisionSellerShippingMethod` still installs `default-shipping-eligibility-checker`; replace it with the seller-scoped checker and add a test for the exactly-two-Channels invariant.
- A `SellerShippingLineAssignmentStrategy` assigns each shipping line to the lines belonging to its seller's Channel.
- The buyer selects one shipping method per seller's group of lines during marketplace checkout. The aggregate Order carries multiple shipping lines; each maps to one seller.
- This is the same pattern as Vendure's multi-vendor shipping eligibility checker and shipping-line assignment strategy.
- Every order line needs a shipping line before `ArrangingPayment` (the Vendure example's `OrderProcess` rejects the transition otherwise); service-only sellers keep the zero-rate method. `SplitOrderContents.shippingLines` must carry each seller's shipping lines; the splitter duplicates them with the aggregate's price and tax.

### 5. Single-seller checkout control changes

The existing guards must be adapted:

| Control | Current behaviour | Required change |
|---|---|---|
| `SingleSellerOrderInterceptor` (`OrderInterceptor`) | Rejects adding a line from a different seller than any existing line | **Remove** this restriction for Default Channel (marketplace) Orders. It may be retained for seller Channel Orders (optional seller storefronts), where a single-seller invariant at cart time is still appropriate |
| `singleSellerOrderProcess` (`OrderProcess`) | Blocks `ArrangingPayment` etc. unless exactly one seller Channel on the aggregate | **Replace with an aggregate-level payment boundary.** On the Default Channel aggregate, `onTransitionStart` for `AddingItems → ArrangingPayment` (and the payment transitions) evaluates **every seller group**: each line has a seller Channel, each seller is `canAcceptPrepaidPayments` (and `canListPhysicalGoods` where relevant), no `POSTPAID_SERVICE` line, a shipping line on every line. It cannot be deferred to split seller Orders, which exist only after the buyer is charged. The existing single-seller form stays in force on seller-Channel Orders (optional seller storefronts) |
| `autoServiceOrderProcess` / payment-boundary checks | Checks `canAcceptPrepaidPayments`, no `POSTPAID_SERVICE` lines, etc. | Run on the aggregate, per seller group, **before** payment. Re-running them on split seller Orders is only a consistency check; it cannot prevent a charge |

The result: the aggregate Default Channel Order may have lines from multiple sellers, and is checked per seller group before it can be paid. Each resulting seller Order has lines from exactly one seller and is in the seller Channel.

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

### 8. Aggregate versus seller Orders: state, lines, stock, refunds

- **Fulfillments live on seller Orders.** The aggregate has none. The Vendure example's `OrderProcess` skips fulfillment-state checks for `Aggregate` Orders and rolls seller-Order states up to the aggregate. Saa9vi needs the equivalent, or must document that the aggregate state is not managed.
- **Seller-Order lines are copies with new IDs.** Everything keyed on an OrderLine — reviews and eligibility (ADR-004), FulfillmentLine coverage, stock allocations, refunds — must use the seller Order's lines, not the aggregate's.
- **Shipping is not recalculated on split (Vendure 3.8.2, re-checked on 3.8.3).** `OrderSplitter` deliberately does not recalculate shipping line prices (`recalculateShipping: false`); they are duplicated from the aggregate, with shipping promotions re-applied in the seller Channel (`recalculateShippingPromotions: true`). A ShippingMethod not assigned to the seller Channel is silently dropped from the seller Order, and shipping tax lines are duplicated (not recalculated). Line taxes are recalculated in the seller Channel while shipping tax lines keep the aggregate's basis, so a seller Channel with a different tax zone or `pricesIncludeTax` can produce different totals. Build per-seller shipping on this behavior: every seller ShippingMethod must be assigned to both the Default Channel and its seller Channel (§4). The money consequences (aggregate versus seller totals, promotions) are decided in [ADR-022](ADR-022-promotion-policy-across-split.md); who bears gateway and transfer fees is in [ADR-023](ADR-023-fee-bearer-decision.md); guest buyers are in [ADR-021](ADR-021-guest-checkout-policy.md). Re-checked on 15 Dec 2026 against the installed Vendure 3.8.3 build: `order-splitter.js`, the default seller and stock-allocation strategies, the order state machine and the order calculator are byte-identical to 3.8.2, so the statement still holds. Re-checked on 19 Dec 2026 against 3.9.0: the splitter only gained a copy of two new nullable line columns, and the calculator only gained code for custom tax strategies we do not use; the shipping behaviour described here is unchanged.
- **OrderLine-scoped key audit.** Because seller OrderLine rows are copies with new IDs, audit every consumer keyed on an OrderLine — analytics, exports, support tooling, emails, and downstream reporting — to use the seller Order's lines, not the aggregate's (ADR-013 §3 already requires this for reviews, fulfillment, stock and refunds).
- **Stock.** Choose one allocation point and test it: allocate on the aggregate only, or on seller Orders only. A custom `StockAllocationStrategy` returns `false` for the other (`order.type` is `Aggregate` when the aggregate's own `shouldAllocateStock` runs, because `OrderSplitter` sets it first). `stockAllocated` must rise once per purchased unit.
- **Refunds.** Vendure refunds act on a Payment of the same Order. The buyer's charge is on the aggregate; if seller Orders carry settlement Payments, a buyer refund must reverse the buyer charge (partially, per seller Order) and the seller settlement. This is part of the marketplace payment gate.
- **Regulatory.** Collecting buyer funds on a platform account and paying sellers out is a payments-intermediary model. Whether Razorpay's marketplace/linked-account product, and its terms, fit the zero-commission model (ADR-002) is a Finance/Legal question, not decided here.

---

## Alternatives considered

- **Marketplace is discovery-only; Buy hands off to seller host (previous proposed draft):** rejected — removes the multi-seller cart that is the core marketplace value; the session-switching problem it cited is avoided by keeping one Channel throughout, not by removing the cart.
- **Alternate Channel tokens within one session per product:** rejected — per-switch DB writes, lost guest carts; `OrderSellerStrategy` avoids this entirely.
- **Per-seller checkout on the marketplace cart (split before payment, each split Order paid via its own seller `PaymentMethod`):** rejected for 1.x — Vendure allows several Payments on one Order, but each seller gateway is a separate buyer-facing payment journey and the Default Channel cannot resolve seller `PaymentMethod`s, so this requires splitting the aggregate before payment and running N journeys for one cart; partial-failure handling and buyer UX costs are high, and it removes the one-cart value that justifies the marketplace (DEC-007). Recorded as the **documented fallback** if the Finance/Legal open gate rejects the Route/linked-account settlement model: in that event the split must move before the charge, which the default `OrderPlacedStrategy` (placement only on `ArrangingPayment → PaymentAuthorized/PaymentSettled`) does not allow; it needs a custom `OrderPlacedStrategy` or a different flow, to be spiked before this fallback is relied on, and `afterSellerOrdersCreated` payment routing is dropped. Single-seller purchases already avoid marketplace money flow entirely via the optional seller storefront (§6).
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
- Each line's `sellerChannel` is set correctly (returned by `MvOrderSellerStrategy.setOrderLineSellerChannel`).
- After payment, the splitter produces one seller Channel Order per seller (from `SplitOrderContents`); each contains only that seller's lines and shipping line, and `aggregateOrderId` links back to the aggregate.
- If one seller is not `canAcceptPrepaidPayments`, or any line is `POSTPAID_SERVICE`, the aggregate cannot reach `ArrangingPayment`/payment: no charge is created.
- Stock is allocated exactly once per purchased unit (no aggregate plus seller double allocation).
- Fulfilling a seller Order does not require the aggregate to have fulfillments; the aggregate state behaves as decided in §8.
- Every seller ShippingMethod is assigned to both the Default Channel and its seller Channel.
- Per-seller ShippingMethods are eligible only for lines belonging to that seller; the assignment strategy maps each shipping line to the correct lines.
- Marketplace `PaymentMethod` is available in the Default Channel and absent from individual seller Channels.
- A `POSTPAID_SERVICE` line in the aggregate prevents marketplace checkout (carry-through of the existing rule to split Orders).
- Webhook idempotency and seller credential resolution per seller Order.

---

## Open gates

| Gate | Owner |
|---|---|
| **Marketplace payment design**: routing aggregate payment to seller Razorpay accounts; settlement flow; partial failures; refunds per seller Order; webhook reconciliation; zero commission | Product / Finance / Engineering |
| ~~Confirm `OrderSellerStrategy` signatures~~ Checked against Vendure `master` source on 8 Dec 2026 (Vendure behaviour table). Re-confirm against the installed 3.9.0 type definitions when coding | Engineering |
| Seller-Order initial `state`, stock allocation strategy, aggregate state roll-up and buyer-refund model (§8) | Architecture / Engineering |
| Buyer-facing "my orders" composition across seller Orders (aggregate has no fulfillments; buyer needs a unified view of split seller Orders) | Architecture / Engineering |
| Partial per-seller cancellation UX (cancel one seller's lines without cancelling the whole aggregate) | Product / Engineering |
| `SingleSellerOrderInterceptor` relaxation scope: remove for Default Channel only, or retire entirely | Architecture |
| Marketplace checkout gate M-CHECKOUT | Engineering |
| Platform seller-host naming (`<seller-code>.<platform-domain>`) and reserved names | Product/Operations |
| Custom-domain onboarding: DNS ownership verification, TLS issuance and renewal | Operations |
| `SellerDomain` entity and storefront-to-server lookup (Stage 1, replaces JSON host-map file) | Architecture |
| Cross-host single sign-on | Product |
| Canonical host for seller product pages (SEO) | Product/SEO |
| Per-Channel email base URL wiring | Engineering |

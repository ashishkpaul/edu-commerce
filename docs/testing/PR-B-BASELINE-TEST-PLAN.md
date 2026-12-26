# PR B test plan: native baseline and marketplace checkout

**Status:** Proposal for owner review (26 Dec 2026, amended the same day after a review of PR #92: B0.3/B0.5, readiness restrictions, B2.3, B2.8, denial mechanisms, observation handling and the numeric-ID run). **Documentation only. Approving this page does not approve implementation.** PR B code starts only after the owner approves this plan in a separate message.
**Standard it implements:** [VENDURE-PLUGIN-TESTING](VENDURE-PLUGIN-TESTING.md) §2, §3, §5, §7.
**Builds on:** PR A, the end-to-end harness (`apps/server/src/test-harness`, PR #91, merged 26 Dec 2026).

## 0. Boundaries

| Item | In PR B | Not in PR B |
|---|---|---|
| Deterministic fixtures through Admin API, Shop API and Vendure services | Yes | Direct database writes; editing generated files |
| `T_` ID compatibility on real marketplace code | Yes (§3) | Changing or weakening the ID strategy |
| Default Channel checkout, mixed-seller order, dummy payment, core `OrderSplitter` | Yes (§4) | Razorpay, webhooks, Route transfers, refunds (payment implementation is not authorised) |
| Stock allocation and rollback after rejected operations | Yes (§5) | Concurrency or load testing |
| Channel isolation: Default Channel, Seller A, Seller B | Yes (§6) | Dashboard UI tests |
| Manual fulfilment, seller Order roll-up, service-product behaviour | Yes (§7) | Dispatch veto, worker marker, `FulfilmentDispatchPlugin` (**PR C**) |
| Fresh-database run of **all** migrations | **No.** Separate item, §8 | Implied or claimed closed by PR B |
| Native capability inventory and `VENDURE-ALIGNMENT.md` header | No (separate evidence task) | |
| Dependency or application-code changes | None planned. Any production-code finding is reported and fixed only in a separately approved change | |

PR A (#91) is merged and is not extended by PR B beyond the additions listed in §2.1. PR B does not start until the owner approves this plan.

## 1. What I checked in the code (and what I did not)

Read for this plan, so the assertions below are tied to real behaviour:

- `MvOrderSellerStrategy`: tags each line with its seller Channel from the product's single non-Default Channel with a Seller; `splitOrder` returns no split for `OrderType.Seller` orders and for orders placed in a seller Channel; on the Default Channel it groups lines by seller Channel and pairs each group with the shipping lines that reference its lines or belong to a shipping method in that Channel; each split keeps the aggregate Order's `state`.
- `MarketplaceStockAllocationStrategy`: allocates only on `ArrangingPayment → PaymentAuthorized | PaymentSettled`, and never for `OrderType.Seller` orders.
- `marketplaceOrderProcess` (guard on `ArrangingPayment`, `PaymentAuthorized`, `PaymentSettled`): refuses empty orders, any `POSTPAID_SERVICE` line, lines that do not resolve to exactly one seller Channel, a seller whose readiness does not allow prepaid payment (`canAcceptPrepaidPayments`), physical goods from a seller without shipping configuration (`canListPhysicalGoods`), multi-seller orders outside the Default Channel or of type Seller, and physical groups with no matching shipping line.
- `SellerReadinessPolicy`: prepaid payment needs status `ACTIVE`, verified email and `livePaymentsEnabled` or `testIntegrationVerified`; physical goods also need `shipFromPostalCode` and `shippingConfiguredAt`.
- `SellerProvisioningService`: creates Seller, Channel, Role, Administrator, a `manual-fulfillment` ShippingMethod (assigned to the seller Channel and the Default Channel) and a StockLocation.
- `ServiceProductValidator`: writes `ownerChannelId` from the Channel's internal ID (`Number(ownerChannel.id)`); `SellerProvisioningService` writes `primaryChannelId` the same way.
- The seller-owner Role has `CreateProduct`/`UpdateProduct`, `ReadOrder`/`UpdateOrder`; catalogue-wide, Channel, Seller and Administrator permissions are portal-only (`PORTAL_ONLY_PERMISSIONS`).
- `testIntegrationVerified` is set today only by the Razorpay account service after a test-mode credential check against Razorpay. PR B does not call Razorpay (see §2.3).

Not verified yet, to be confirmed while implementing (each is flagged where it matters): whether `startSellerApplication` needs reCAPTCHA or other secrets when none are configured; whether the applicant becomes `ACTIVE` immediately after OTP; whether `createCustomer` with a password produces a login-ready customer when `requireVerification` is on; how the service-product path behaves after payment; whether Vendure's e2e `T_` strategy works with every custom GraphQL type here.

## 2. Test environment

### 2.1 Where things live (proposed, not created)

| Path | Purpose |
|---|---|
| `apps/server/src/test-harness/marketplace-fixture.ts` | The deterministic fixture builder (§2.3). Pure functions over the `TestEnvironment`; no global state |
| `apps/server/src/test-harness/captured-notifications.ts` | In-memory `notificationDispatcher` that records OTPs, so no e-mail is sent |
| `apps/server/src/test-harness/marketplace-e2e-config.ts` | `createMarketplaceE2eConfig()`: PR A's `createE2eConfig` plus the plugin set in §2.2 |
| `apps/server/src/plugins/seller-marketplace/test/e2e/fixture.e2e.spec.ts` | B0: fixture and `T_` ID compatibility |
| `.../test/e2e/checkout-split.e2e.spec.ts` | B1: marketplace checkout and order split |
| `.../test/e2e/stock-rollback.e2e.spec.ts` | B2: stock and rollback |
| `.../test/e2e/channel-isolation.e2e.spec.ts` | B3: isolation |
| `.../test/e2e/fulfilment-regression.e2e.spec.ts` | B4: fulfilment, roll-up, service products |
| `apps/server/src/test-harness/test/marketplace-fixture.spec.ts` | Default-suite unit tests for pure fixture helpers (e.g. deterministic names, OTP capture) |

Each `.e2e.spec.ts` file gets its own `e2e_<file>` database and rebuilds the fixture in `beforeAll`, so files cannot affect each other. Files run one at a time on one port. Cost is unmeasured: PR A's smoke boot took about 7 s; building two sellers through the real application flow will add to it. If a file exceeds about two minutes of setup, the fallback is to share a fixture across `describe` blocks that do not mutate stock, not to cache a database.

### 2.2 Plugin set and departures from production

| Booted | Why |
|---|---|
| `SellerMarketplacePlugin` with production-like options (`isDev: true`, `requirePhoneVerification: false`, `enableSellerApplications: true`, `enableLegacySellerRegistration: false`, a captured dispatcher, a test `otpHmacSecret`) | It installs `MvOrderSellerStrategy`, the single-seller interceptor, the marketplace order process, the stock allocation strategy, the shipping checker and the channel assignment strategy under test |
| `DefaultJobQueuePlugin`, `DefaultSearchPlugin` | Required by Vendure for product and queue behaviour in a bare server |
| Vendure `dummyPaymentHandler` registered in `paymentOptions` | The repository's own config registers it only when `APP_ENV=dev`; the test registers it explicitly |

| Not booted | Consequence |
|---|---|
| `RazorpayCommercePlugin` | No Razorpay checkout, webhook or readiness verification is exercised. Payment-state assertions are about the dummy handler only |
| `EmailPlugin`, `AssetServerPlugin`, `HardenPlugin`, `DashboardPlugin`, `McpPlugin` | Notifications are captured; no HTTP side effects; Harden's complexity limits are not exercised |
| `BigBlueButtonPlugin`, `FavoritesPlugin`, `ReviewsPlugin`, `CustomerAvatarPlugin` | They hook order and fulfilment events in places; any interaction with checkout or fulfilment is **not** covered by PR B and is recorded as a limitation |

These departures are stated in the report so a green run is never read as "the production configuration works".

### 2.3 Fixtures (requirement 1)

All created through supported APIs or Vendure services resolved from the test app (`server.app.get(...)`), never by SQL. Names are fixed; IDs are never hard-coded, tests look entities up by code or name.

| Fixture | How it is created | Notes |
|---|---|---|
| Base data | `server.init({ initialData })`: India zone and country, a 0% tax rate, no catalogue import | A small repo-owned CSV is used only if a test needs product import; otherwise products are created through the Admin API, because the importer targets the Default Channel and assets |
| **Seller A "Alpha Academy"**, **Seller B "Beta Books"** | Shop API `startSellerApplication` and `verifySellerApplicationOtp`, OTP read from the captured dispatcher | This is the real provisioning path: Seller, Channel, Role, Administrator, shipping method, stock location. Confirms reCAPTCHA and activation behaviour (§1, unverified) |
| **Seller U "Unready Institute"** | Same path, but not made payment-ready | Used only for rejection tests |
| Payment readiness for A and B | **Documented shortcut, restricted to fixture setup:** set `testIntegrationVerified` through the Super Admin `updateSeller` custom-field input, or if that field is not writable that way, through `SellerService.update` resolved from the app | The real route calls Razorpay (not authorised, not booted). Restrictions: the helper lives only in `src/test-harness` (excluded from the production build, never imported by application code); it is applied **after** the rejection tests B1.9a/B1.9b have run against the same sellers, so the real readiness policy is shown rejecting an unverified seller independently of the shortcut; it adds no production code path or option. **Explicit and isolated:** the helper first records the seller's original readiness fields, changes only the one field needed (`testIntegrationVerified`), and the test asserts the before/after difference is exactly that field (it never turns an unready seller ready by any other route). A default-suite unit test scans `apps/server/src` and fails if any file outside `src/test-harness` and test folders imports the helper. Tests that use the shortcut are described in the report as **checkout behaviour with a ready seller, not as proof of Razorpay verification** |
| Shipping configuration for A and B | Seller administrator calls `upsertMySellerPickupProfile` (the real route; stamps `shippingConfiguredAt`) | Required for physical goods by the guard |
| Seller administrators | Created by provisioning; the test logs in as each (`asUserWithCredentials`) | Credentials are test constants, never real |
| Products per seller | The seller administrator creates them in the seller Channel (`CreateProduct` is in the seller-owner Role) | See table below |
| Default Channel PaymentMethod | Super Admin `createPaymentMethod` with handler `dummy-payment-method`, enabled, in the Default Channel | One marketplace payment method, as in ADR-013 |
| Buyers | Super Admin `createCustomer` with password and an address each: **Buyer 1** (Delhi address), **Buyer 2** (Mumbai address) | Confirm the customer can log in with verification required (§1, unverified); if not, use the Shop `registerCustomerAccount` with captured verification |
| Default Channel shipping zone and tax zone | Admin `updateChannel` for the Default Channel | Learned in the veto spike: without a default tax zone, order creation fails |

Catalogue (prices in paise; fixed):

| Seller | Product | Classification | Variants | Stock |
|---|---|---|---|---|
| A | A-PHYS "Alpha Workbook" | `PHYSICAL_GOODS`, `trackInventory` true | A-PHYS-1 (₹500), A-PHYS-2 (₹800) | 10 and 2 on hand in A's stock location |
| A | A-SVC "Alpha Live Class" | `PREPAID_SERVICE` | A-SVC-1 (₹1000) | not tracked |
| B | B-PHYS "Beta Textbook" | `PHYSICAL_GOODS`, `trackInventory` true | B-PHYS-1 (₹300) | 5 |
| B | B-SVC "Beta Tutoring" | `PREPAID_SERVICE` | B-SVC-1 (₹700) | not tracked |
| B | B-POST "Beta Consultation" | `POSTPAID_SERVICE` | B-POST-1 (indicative) | not tracked; used only to prove it cannot enter payment |
| U | U-PHYS "Unready Notes" | `PHYSICAL_GOODS` | U-PHYS-1 (₹100) | 3; used only for rejection |

`DIGITAL_DOWNLOAD` is out of scope for PR B (its handler has its own plan).

## 3. `T_` ID compatibility (requirement 2)

**Principle.** The test server uses Vendure's `TestingEntityIdStrategy`: the database keeps auto-increment integers, while every ID crossing the GraphQL boundary is encoded (`1` becomes `T_1`). The strategy is never replaced, wrapped or bypassed in PR B. Every incompatibility found is **recorded as a finding** in the evidence report with its file and line, and is fixed, if at all, in a separate approved change to production code, not hidden in the test.

**What a code scan found (static, not proof).** The services read and compare IDs with `String(...)` and write internal integers (`Number(channel.id)`) into `primaryChannelId` and `ownerChannelId`; these see internal values, which the strategy does not change. So the likeliest problem sites are the API boundary: custom GraphQL inputs or outputs that use `String` or `Int` for something that is an entity ID, custom resolvers that call `parseInt` or `Number` on an argument, and custom fields that mirror IDs. A search of the server code for `Number(...)`, `parseInt` and digit-only patterns on ID-like names found only the internal writes above and type casts, but a search is not proof.

| ID | Test | Expected | Recorded if it fails |
|---|---|---|---|
| B0.1 | Every ID returned by Admin and Shop APIs for Seller, Channel, Product, ProductVariant, Order, Customer, Fulfillment, StockLocation starts with `T_` | All do | Which type leaks a raw number |
| B0.2 | Each custom operation that takes an ID (`approveSeller(sellerId)`, `mySellerReadiness`, `updateSellerCategories`, `marketplaceQuotaSettings(channelId)`, enquiry operations where seeded) is called with the encoded ID | Succeeds and returns the right entity | Operation, argument, error |
| B0.3 | The same operations called with a **raw** numeric ID (`"3"`) | **No fixed expectation.** Whether a raw ID is rejected depends on the GraphQL input type and the resolver, so the result is recorded per operation (rejected, not found, or accepted). The only hard assertion: it never resolves to a *different* entity than the encoded ID would | A table of operation, input type, result; an operation that accepts raw IDs is listed as an observation for the owner, not asserted as a bug |
| B0.4 | `mySellerReadiness.channelId` and any custom output typed `ID` | Encoded (`T_n`) | Output typed `Int` or `String` carrying an ID |
| B0.5 | `Seller.customFields.primaryChannelId` equals the numeric part of the seller Channel's API ID; `Product.customFields.ownerChannelId` equals the numeric part of its Channel ID; both stable after a product update. Also: both are plain `Int` custom fields, **not** entity IDs: they are absent from the Shop API schema (`public: false`), typed `Int` (never `ID`) in the Admin API, and no operation accepts them as an entity reference | Equal; schema introspection shows `Int` and no `ID` typing; no operation consumes them as an ID | Mismatch, or an integer custom field exposed or consumed as an entity ID |
| B0.6 | `Order.lines[].sellerChannel.id` (when exposed) and split Order `channels[].id` are encoded and match B0.1's seller Channel IDs | Equal | Raw ID or mismatch |
| B0.7 | Marketplace code paths that take an ID from a client and compare it to a context ID (`ctx.channelId`) are exercised through both a seller Channel and the Default Channel | Authorization decisions are identical to the numeric-ID decisions | Any decision that differs |

Limitation to state in the report: production runs the default numeric ID strategy, not `T_`. B0 shows the code is not accidentally coupled to one encoding; it does not prove the production strategy. If a production-strategy run is wanted, a second configuration with the default strategy is a small addition, listed as an option for the owner, not assumed.

### 3.1 Production-strategy run (proposed; owner decision pending)

The `T_` run catches code that assumes IDs look like numbers. It does not exercise production's strategy, which is Vendure's default auto-increment (numeric IDs). Proposal: make the ID strategy a parameter of `createMarketplaceE2eConfig` (`testing`, the default, or `default`, which only *omits* the `T_` override so Vendure's own default applies) and run the same B0 to B4 files a second time with `E2E_ID_STRATEGY=default`. Nothing is wrapped or weakened; the second run is the production strategy. Assertions that depend on the `T_` prefix (B0.1, B0.3) apply only to the `testing` run; the rest are identical in both runs and any difference between the two runs is itself a finding. Cost: roughly double the e2e run time. **Separate configurations, never switched mid-process:** the strategy is chosen once, when the server config is built, from `E2E_ID_STRATEGY` (`testing` by default, `default` for production's strategy), and the two runs are two separate vitest invocations (proposed scripts `test:e2e:marketplace` and `test:e2e:marketplace:numeric`). The fixtures and business assertions are the same; only the ID-specific expectations differ. The report lists the two runs independently, each with its own counts and findings.

## 4. Marketplace checkout and split (requirement 3)

File `checkout-split.e2e.spec.ts`. Shop API calls use the Default Channel token. Prices in paise.

| ID | Scenario | Steps (Shop API) | Assertions |
|---|---|---|---|
| B1.1 | Single-seller physical order on the Default Channel | Buyer 1 logs in; `addItemToOrder` A-PHYS-1 ×2; set shipping address; `eligibleShippingMethods`; `setOrderShippingMethod`; `transitionOrderToState(ArrangingPayment)`; `addPaymentToOrder(dummy)` | Aggregate Order ends `PaymentSettled`; exactly **one** seller Order exists; it belongs to Channel A; type `Seller`; its lines reference A's variant, quantities and prices match; aggregate total = sum of seller totals; one Payment on the aggregate with state `Settled` and amount = total |
| B1.2 | Mixed-seller order | Buyer 1 adds A-PHYS-1 ×1, B-PHYS-1 ×2, A-SVC-1 ×1, B-SVC-1 ×1; sets a shipping method for each seller's physical group; pays | **Two** seller Orders (A and B); each seller Order holds only its own lines; physical lines carry that seller's shipping line; service lines carry none; seller totals sum to the aggregate total; the aggregate stays in the Default Channel and keeps type `Aggregate`; each seller Order's state equals the aggregate state at split (`PaymentSettled`) |
| B1.3 | Eligible shipping methods | With only A's lines in the cart, `eligibleShippingMethods` | A's method eligible, B's not (seller-scoped checker); with B's line added, both eligible |
| B1.4 | Service-only order | Buyer 2 buys A-SVC-1 only; no shipping method | Allowed to reach payment (no physical goods, no shipping line required); one seller Order for A; **observe and record** whether it has any shipping lines and its final state |
| B1.5 | Ownership and visibility of the result | After B1.2, Admin API as Seller A's administrator and Seller B's administrator, as Super Admin, and Buyer 1 via `activeCustomer.orders` | Seller A sees only its seller Order; Seller B only its own; Super Admin sees aggregate and both; Buyer sees the aggregate (and its lines), never another buyer's order |
| B1.6 | Amounts and tax | B1.2 with 0% tax (and, as a second run, a configured 18% tax rate if the base data includes one) | Subtotal, tax and total reconcile between aggregate and the sum of seller Orders; shipping totals match; no rounding drift (paise) |
| B1.7 | Payment states | Inspect payments through Admin API on the aggregate and on each seller Order | The aggregate holds the dummy payment in state `Settled` for its full total. **Observe and record** how Vendure's splitter represents payment on the seller Orders (copied, apportioned or absent) and confirm the seller payments do not add up to more than the aggregate payment; the expectation is written after the owner confirms the behaviour |
| B1.8 | Postpaid service rejected | Add B-POST-1; transition to `ArrangingPayment` | Transition refused with the guard message; order unchanged; cart still editable |
| B1.9a | Readiness enforced before the shortcut | With Seller A freshly provisioned (flags **not yet** set), add A-SVC-1 and transition to `ArrangingPayment` | Refused (`Seller readiness does not allow prepaid payment transition`); no state change. Then apply the fixture shortcut to A and repeat: accepted. This makes the shortcut's effect, and the policy's rejection, both visible |
| B1.9b | Physical-goods readiness | Add U-PHYS-1 (Seller U); then set Seller U payment-ready but without shipping configuration and retry | First refused for payment readiness; after the shortcut still refused with `Seller has not completed shipping configuration for physical goods`; after `upsertMySellerPickupProfile` accepted |
| B1.10 | Missing shipping method | Cart with A-PHYS-1, no shipping method | Refused with the "shipping method is required" message |
| B1.11 | Seller-Channel order is not split | Buyer 1 orders A-SVC-1 through Seller A's Channel token (needs a dummy PaymentMethod in that Channel; created as a fixture for this test only) | The order is created and paid in Channel A; **record its actual `type`**; no additional Orders are created by a split; for a physical variant, stock is allocated once |
| B1.12 | Multi-seller in a seller Channel | Through Seller A's Channel token, add B's variant | Refused (variant not in channel) or interceptor error; record the error code |

Pass criteria: every row's assertions hold, or the deviation is recorded as a finding with the actual behaviour.

**Observations are not accepted behaviour.** Rows marked **observe and record** have no pre-judged expectation. They run as *observation tests*: they may assert only structural facts (the call completes, data is readable) and they print the observed behaviour into the report as an **Open finding** with a decision owner. They are reported separately from passes, are never counted as green business assertions, and stay open until the owner decides the intended behaviour. Only then is an assertion written, in a later approved change. Observed behaviour is never promoted to an expectation because the first run produced it.

## 5. Stock and rollback (requirement 4)

File `stock-rollback.e2e.spec.ts`. Stock read through Admin API `productVariant { stockOnHand stockAllocated stockLevels }` per Channel/StockLocation.

| ID | Scenario | Assertions |
|---|---|---|
| B2.1 | Allocation on payment | A-PHYS-1 starts at on-hand 10 / allocated 0. A paid order for ×2 ends with allocated 2, on-hand 10 (allocation, not sale). Allocation happens once, at `ArrangingPayment → PaymentSettled`, on the **aggregate** only |
| B2.2 | No double allocation after split | After B1.2-style checkout, A-PHYS-1 allocated equals the purchased quantity (not twice); seller Orders created no extra `Allocation` movements |
| B2.3 | Stock movements over the lifecycle | Seller A's administrator fulfils the seller Order with `manual-fulfillment`. Read from the 3.9.0 source (not assumed): the **sale** is created by the default Fulfillment process on `Created → Pending` (`createSalesForOrder`), which for a tracked variant lowers both `stockAllocated` and `stockOnHand`, not by a later `Pending` transition; cancelling a Fulfillment creates a Cancellation and a new Allocation. The test **asserts what is observed**: after each step, the list of stock movements (`Allocation`, `Sale`, `Cancellation`, `Release`) with their types and signed quantities, plus `stockOnHand` and `stockAllocated`, and compares them with the source reading. Any difference is a finding about the plan, not a reason to adjust the assertion |
| B2.4 | Cancellation releases stock | Cancel the seller Order's lines (Admin `cancelOrder`) before fulfilment; allocated returns to its previous value |
| B2.5 | Oversell rejected | A-PHYS-2 has 2 on hand: `addItemToOrder` ×3 returns an `InsufficientStockError` (default behaviour; record whether `trackInventory` or backorder settings change it); stock unchanged; cart holds no line or the capped quantity as Vendure defines |
| B2.6 | Rejected payment leaves no residue | Use a `dummyPaymentHandler` call with `automaticSettle: false`/an error-producing metadata the handler supports (**confirm the supported failure input**), so `addPaymentToOrder` returns a `PaymentDeclinedError` or `PaymentFailedError` | Order remains `ArrangingPayment`; **no** stock allocated; **no** seller Orders created; payment recorded as declined, not settled |
| B2.7 | Guard rejection leaves no residue | The B1.8, B1.9a, B1.9b, B1.10 transitions refused | Order state unchanged; allocated stock unchanged; no seller Orders; `Order.history` shows no payment transition |
| B2.8.0 | **Transaction-boundary discovery (no injected failure).** Before any failure test | A fully successful mixed-seller payment, with test-only read-only subscribers and timestamps recording the order of: `OrderPlacedEvent`, seller Order creation, `StockMovementEvent` for the allocation, the Payment write and the `OrderStateTransitionEvent`; and whether each is inside the transaction that `addPaymentToOrder` opened. From the 3.9.0 source the plan expects: the aggregate is marked placed and `OrderPlacedEvent` published, then `createSellerOrders` runs, whose last statement is `afterSellerOrdersCreated`, and only then `createAllocationsForOrder`, all inside the default process's `onTransitionEnd`, with no `try/catch` around the splitter. This step **confirms or corrects** that reading by observation. B2.8.1 and B2.8.2 are not run until B2.8.0 is recorded and reviewed |
| B2.8.1 | Failure injected after the split, before allocation (record, do not assume: see the list below this table) | A **test-only** `OrderSellerStrategy` registered for this file that delegates every method to the production `MvOrderSellerStrategy` and throws only from `afterSellerOrdersCreated` (the official hook; the narrowest point between split and allocation). Then `addPaymentToOrder` | **Pass criterion is consistency**: after the call completes, either everything rolled back (aggregate not settled, no seller Orders, no allocation, payment not persisted as settled) or everything committed. Any mixed state (seller Orders without allocation, payment settled but order not placed, and so on) is a finding. The persisted state is read **after** the request has finished, through the Admin API and services, never mid-transaction |
| B2.8.2 | Failure injected at allocation | A test-only `StockAllocationStrategy` that delegates to `MarketplaceStockAllocationStrategy` and throws from `shouldAllocateStock` only on the transition under test | Same consistency criterion; compare with B2.8.1 to see whether the split's seller Orders are rolled back when the failure comes later in the same transition |
| B2.8.3 | Control | Run B2.8.1 and B2.8.2 configurations with the injector switched off | Identical to B1.2 and B2.1, proving the wrapper itself does not change the happy path (the wrapper is not trusted just because it delegates) |
| B2.8.R | What B2.8.1 and B2.8.2 must record | For each injected failure, the report states: the original request error (type and message returned to the client); the aggregate Order state and each seller Order (existence and state) after completion; the persisted Payment (existence, state, amount); the stock movements and the `stockAllocated`/`stockOnHand` quantities; and whether the transaction rolled back, **established from the persisted state, not inferred**. A consistent result is not automatically proof that every operation was atomic: the report states the actual persisted state and the conclusion drawn from it, and does not assume rollback. Anything outside Vendure's transaction (events published, jobs queued, notifications captured) is listed separately as a side effect that may have escaped |
| B2.9 | Database state check | For each rejection above, the assertions read through the Admin API and the services (`OrderService.findOne`, stock service), never SQL. Persisted state is always read after the failing request has returned |

## 6. Channel isolation (requirement 5)

File `channel-isolation.e2e.spec.ts`. Actors: Default-Channel Super Admin, Seller A administrator, Seller B administrator, Buyer 1, Buyer 2, anonymous. Each operation is run as an **allowed** and a **denied** case; both must be asserted.

**Name the mechanism.** A denial can come from different layers, and an empty result is not proof of authorization. Every denied case in the report states which mechanism produced it, using this fixed list, and has a control that proves that mechanism and not another:

| Mechanism | Typical outcome | Control that isolates it |
|---|---|---|
| PERMISSION (`@Allow`, role lacks the permission) | `ForbiddenError` | The same call by an actor **with** the permission in the same Channel succeeds |
| CHANNEL_CONTEXT (entity not assigned to the active Channel) | not found or empty result | The same entity is returned when requested through its own Channel |
| OWNERSHIP (resolver check against `ctx`/Seller) | `ForbiddenError` or not found | The owner's identical request succeeds |
| CUSTOMER_ASSIGNMENT (Channel assignment strategy, customer visibility) | not found or empty | The same customer is visible in a Channel they were assigned to |
| AUTHENTICATION (no or wrong session) | `ForbiddenError` | The same call with a valid session succeeds |

Rules: an **empty** result counts as a denial only when paired with a positive control that returns data for an authorised actor in the same query shape; the report records the mechanism per case, and a case whose mechanism cannot be established is listed as **unattributed**, not as a pass.

| ID | Operation | Allowed | Denied |
|---|---|---|---|
| B3.1 | Read products | A sees A's products in Channel A; Super Admin sees all in the Default Channel | A queries with B's Channel token: no access or empty; A requests B's product ID by encoded ID in Channel A: not found |
| B3.2 | Write products | A updates A's product | A updates B's product (ID known), A creates a product while using B's Channel token: `ForbiddenError`; nothing changed (re-read) |
| B3.3 | Read orders | A reads A's seller Order | A reads B's seller Order and the aggregate Order by ID: not found or forbidden |
| B3.4 | Write orders / fulfilments | A fulfils A's seller Order | A fulfils B's seller Order or the aggregate: denied; no Fulfillment created |
| B3.5 | Read customers | A sees customers who ordered from A (Vendure's Channel assignment) | A sees no unrelated customers; record what the customer-channel assignment strategy lets A see for Buyer 1 who bought from both |
| B3.6 | Stock | A reads A's stock location and levels | A reads B's stock location by ID: denied; A changes B's stock via `updateProductVariants`: denied |
| B3.7 | Seller and Channel administration | Super Admin reads Sellers, Channels | A calls `updateSeller`, `createChannel`, `createAdministrator`, `approveSeller` (portal-only permissions): `ForbiddenError` |
| B3.8 | Seller readiness | A reads `mySellerReadiness` | A calls `sellerVerificationQueue`: denied; B's readiness is not readable by A |
| B3.9 | Default Channel context | Super Admin catalogue and order queries span sellers | Seller administrators cannot use the Default Channel token for catalogue writes (portal-only) |
| B3.10 | Buyers | Buyer 1 reads their own orders and addresses | Buyer 1 reads Buyer 2's order or address by ID: not found; anonymous reads: no data |
| B3.11 | Shop API Channel token | A product from A is visible through Channel A and the Default Channel (as the marketplace intends) | A product from A is not visible through Channel B's token |
| B3.12 | Isolation invariants | `singleChannelOwnershipViolations` (Super Admin) returns none after all fixtures | Any violation is a finding |
| B3.13 | Seller lifecycle gate | Suspend Seller B (`suspendSeller`) | New orders for B's lines are refused at the guard (readiness), existing orders remain readable by B; reactivate and confirm the opposite; customer assignment to a suspended seller Channel is refused |

Denied cases must assert that nothing changed (re-read after the failed call), not just that an error was returned.

## 7. Fulfilment regression and service products (requirement 6)

File `fulfilment-regression.e2e.spec.ts`. Uses only Vendure's default Fulfillment process and `manual-fulfillment`; no dispatch handler (PR C).

| ID | Scenario | Assertions |
|---|---|---|
| B4.1 | Manual fulfilment path | Seller A's administrator: `addFulfillmentToOrder` (handler `manual-fulfillment`, a tracking code) on A's seller Order; then `transitionFulfillmentToState` `Shipped`, `Delivered`. Each response is `Fulfillment` with the new state; `Created → Pending` ran automatically (state `Pending` on creation) |
| B4.2 | Seller Order roll-up | Partial fulfilment (one of two lines or half the quantity) | Seller Order `PartiallyShipped`, then `Shipped` when complete, `PartiallyDelivered`, then `Delivered`; read the real states and compare with Vendure's default order process; **record any difference** |
| B4.3 | Aggregate Order behaviour | After the seller Order moves | **Observe and record** whether and how the aggregate Order's state follows its seller Orders; the owner decides whether that is acceptable |
| B4.4 | Two sellers, independent fulfilment | Fulfil A's Order and B's Order separately | Each has its own Fulfillment; states do not interfere; B's stock and A's stock move independently |
| B4.5 | Cancellation paths | `Delivered → Cancelled` and `Shipped → Cancelled` through Admin API as the seller | **Record that they succeed under Vendure's default process** (these are the transitions the dispatch veto will later block; PR B is the "before" baseline for PR C's regression) |
| B4.6 | Service product has no physical fulfilment | Service-only seller Order (A-SVC-1): attempt `addFulfillmentToOrder` | **Observe and record**: whether Vendure and the plugin allow, require or reject it; the order's state and whether any shipping line exists. The plan assumes services need no shipping Fulfillment and does not assume what the system does |
| B4.7 | Mixed order's fulfilment | In the mixed seller Order of B1.2, fulfil only the physical line | Record the seller Order state while the service line has no Fulfillment (this matters for the Reviews eligibility and roll-up discussions in ADR-004) |
| B4.8 | `manual-fulfillment` unaffected by plugin registration | Same flow with only `manualFulfillmentHandler` registered | Identical results (baseline for PR C's regression) |
| B4.9 | Permissions | Seller A cannot fulfil Seller B's Order (also B3.4); Buyer cannot call fulfilment mutations (Admin API requires an administrator) | Denied |

## 8. Migration gap (requirement 7)

**PR B does not include, and does not claim to close, a fresh-database run of all migrations.**

Why it is separate: the PR A harness uses Vendure's initializer, which sets `synchronize: true` on its throwaway `e2e_*` database, so the schema comes from entity metadata, not from the `src/migrations` files. Only the BBB and Reviews migrations have integration tests today.

Proposed separate item ("Migration gate"), to be approved separately:

1. A test (or documented script) that creates an empty database, runs `npx vendure migrate -r` (all migrations in order) with `synchronize: false`, boots Vendure on it, and fails on any error.
2. A second check that, after the migrations, TypeORM sees **no pending schema difference** against the entities (the equivalent of `migrate -g` producing an empty migration), so a missing migration is detected.
3. Pass: both succeed on a fresh database; the result is recorded with the migration count.
4. Constraint: never hand-edit a generated migration; never include the known Razorpay drift migration; PostgreSQL only.

Until that item exists, the testing standard keeps it listed as open.

## 9. Evidence report (requirement 8)

### 9.1 Commands

```bash
# one-time: dedicated PostgreSQL and role (PR A README)
E2E_PG_ADMIN_URL='postgres://e2e:<password>@localhost:5432/postgres' \
  npm run test:e2e -w server
# a single file
E2E_PG_ADMIN_URL=... npm run test:e2e -w server -- src/plugins/seller-marketplace/test/e2e/checkout-split.e2e.spec.ts
# default suite, type checks and lint (unchanged commands, must stay green)
npm test -w server -- --exclude '**/otp-concurrency.integration.spec.ts'
npm run typecheck -w server && npm run typecheck:test -w server
npm run lint
```

### 9.2 What the PR description will contain

1. The exact commands above and their outputs: test file list, counts of passed, failed, skipped (a skip is reported as a skip, not a pass).
2. A table per file with every test ID of this plan and its result: **Pass**, **Finding** (behaviour differs from expected; the actual behaviour is stated) or **Observed** (behaviour recorded, awaiting owner confirmation).
3. The findings list: `T_` incompatibilities (§3), split or stock anomalies, isolation gaps, each with file, line and a reproducer test.
4. Negative controls: for each suite, one deliberately broken precondition shown to fail (for example, an unready seller, a cross-Channel token) so a passing suite is not vacuous, as done for PR A.
5. Known limitations (§2.2, §3, §8) copied in full.
6. Type-check status: the two known pre-existing test-config errors named, and no new ones.
7. Runtime: setup time per file and total.

### 9.3 Pass and fail criteria for PR B as a whole

- **Pass:** all tests with a fixed expectation pass; every **Observed** row is either confirmed by the owner (then asserted) or listed as an open question; every **Finding** is filed with its decision owner; no production code is changed by PR B itself.
- **Fail:** any isolation denial that does not actually deny; any state that persists after a rejected operation; a mixed persisted state after an injected failure (B2.8.1 or B2.8.2); any use of SQL for fixtures or checks; any change to the ID strategy.
- A **Finding** is not a PR B failure; hiding or weakening a test to avoid a finding is.

### 9.4 Known limitations to restate in the report

- Not the production configuration (§2.2); Razorpay, e-mail, assets, Harden, Dashboard and the other plugins are not booted.
- Vendure `T_` test IDs, not production's numeric strategy (§3).
- `synchronize: true` schema; no migration coverage (§8).
- Payment readiness is set through a documented shortcut, not Razorpay verification.
- Single process, no concurrency or queue-worker separation.
- Order, stock and isolation behaviour is for the Vendure 3.9.0 default processes plus this repository's marketplace plugin as of the PR B commit.

## 10. Order of work after approval

1. Review and merge PR A (including the dedicated-role protection).
2. Owner approves this plan, or amends it. Rows marked **observe and record** stay open for owner confirmation after the first run.
3. PR B in one PR, committed in this order so each step is reviewable: fixture builder and B0, then B1, B2, B3, B4; the report updated at each step.
4. Separately approved: the migration gate (§8) and PR C (dispatch veto, worker marker, fulfilment regression against B4's baseline).

## 11. Implementation boundary

PR B may add **tests and test-harness code only** (the files in §2.1 and the npm scripts to run them). Any production-code change, dependency change or fix for a finding needs separate approval. PR B is not merged until its evidence report (§9) has been reviewed.

## 12. Decisions requested from the owner

1. Approve or amend this plan (nothing is implemented until you do).
2. Confirm the payment-readiness fixture shortcut (§2.3) is acceptable for a test that does not call Razorpay.
3. B2.8 was restructured after review: a no-failure boundary-discovery step (B2.8.0) must be recorded and reviewed before the two injected-failure tests (B2.8.1 after the split, B2.8.2 at allocation) and a control (B2.8.3) run. Confirm the test-only strategy wrappers are acceptable on that basis. They live in one test file's config and delegate to the production strategies.
4. The production-strategy (numeric ID) second run, §3.1: include it (recommended in review) or run only the `T_` suite.

# PR B test plan: native baseline and marketplace checkout

**Status:** Proposal for owner review (26 Dec 2026). **Documentation only. Approving this page does not approve implementation.** PR B code starts only after the owner approves this plan in a separate message.
**Standard it implements:** [VENDURE-PLUGIN-TESTING](VENDURE-PLUGIN-TESTING.md) §2, §3, §5, §7.
**Builds on:** PR A, the end-to-end harness (`apps/server/src/test-harness`, PR #91, open and unmerged at the time of writing). PR B cannot start before PR A is reviewed and merged.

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

PR A stays PR A: no merge and no extra scope without review.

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
| Payment readiness for A and B | **Documented shortcut:** set `testIntegrationVerified` through the Super Admin `updateSeller` custom-field input, or if that field is not writable that way, through `SellerService.update` resolved from the app | The real route calls Razorpay (not authorised, not booted). Tests B1.9 and B3.x prove the flags are enforced, so the shortcut cannot hide a missing check |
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
| B0.3 | The same operations called with a **raw** numeric ID (`"3"`) | Rejected or not found, never silently matches another entity | Any operation that accepts raw IDs |
| B0.4 | `mySellerReadiness.channelId` and any custom output typed `ID` | Encoded (`T_n`) | Output typed `Int` or `String` carrying an ID |
| B0.5 | `Seller.customFields.primaryChannelId` equals the numeric part of the seller Channel's API ID; `Product.customFields.ownerChannelId` equals the numeric part of its Channel ID; both stable after a product update | Equal | Mismatch |
| B0.6 | `Order.lines[].sellerChannel.id` (when exposed) and split Order `channels[].id` are encoded and match B0.1's seller Channel IDs | Equal | Raw ID or mismatch |
| B0.7 | Marketplace code paths that take an ID from a client and compare it to a context ID (`ctx.channelId`) are exercised through both a seller Channel and the Default Channel | Authorization decisions are identical to the numeric-ID decisions | Any decision that differs |

Limitation to state in the report: production runs the default numeric ID strategy, not `T_`. B0 shows the code is not accidentally coupled to one encoding; it does not prove the production strategy. If a production-strategy run is wanted, a second configuration with the default strategy is a small addition, listed as an option for the owner, not assumed.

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
| B1.9 | Seller readiness enforced | Add U-PHYS-1; transition to `ArrangingPayment` | Refused (`Seller readiness does not allow prepaid payment transition`); then set Seller U ready but without shipping configuration and retry: refused (`Seller has not completed shipping configuration for physical goods`) |
| B1.10 | Missing shipping method | Cart with A-PHYS-1, no shipping method | Refused with the "shipping method is required" message |
| B1.11 | Seller-Channel order is not split | Buyer 1 orders A-SVC-1 through Seller A's Channel token (needs a dummy PaymentMethod in that Channel; created as a fixture for this test only) | The order is created and paid in Channel A; **record its actual `type`**; no additional Orders are created by a split; for a physical variant, stock is allocated once |
| B1.12 | Multi-seller in a seller Channel | Through Seller A's Channel token, add B's variant | Refused (variant not in channel) or interceptor error; record the error code |

Pass criteria: every row's assertions hold, or the deviation is recorded as a finding with the actual behaviour. Rows marked **observe and record** have no pre-judged expectation: the first run establishes behaviour, and the assertion is then written to match **only after the owner confirms the behaviour is the intended one**. They are not silently turned into passing tests.

## 5. Stock and rollback (requirement 4)

File `stock-rollback.e2e.spec.ts`. Stock read through Admin API `productVariant { stockOnHand stockAllocated stockLevels }` per Channel/StockLocation.

| ID | Scenario | Assertions |
|---|---|---|
| B2.1 | Allocation on payment | A-PHYS-1 starts at on-hand 10 / allocated 0. A paid order for ×2 ends with allocated 2, on-hand 10 (allocation, not sale). Allocation happens once, at `ArrangingPayment → PaymentSettled`, on the **aggregate** only |
| B2.2 | No double allocation after split | After B1.2-style checkout, A-PHYS-1 allocated equals the purchased quantity (not twice); seller Orders created no extra `Allocation` movements |
| B2.3 | Fulfilment turns allocation into sale | Seller A's administrator fulfils the seller Order with `manual-fulfillment`; `Pending` moves allocated to sold (on-hand reduced by the quantity) per Vendure's default process; verify exact movement types and quantities actually recorded |
| B2.4 | Cancellation releases stock | Cancel the seller Order's lines (Admin `cancelOrder`) before fulfilment; allocated returns to its previous value |
| B2.5 | Oversell rejected | A-PHYS-2 has 2 on hand: `addItemToOrder` ×3 returns an `InsufficientStockError` (default behaviour; record whether `trackInventory` or backorder settings change it); stock unchanged; cart holds no line or the capped quantity as Vendure defines |
| B2.6 | Rejected payment leaves no residue | Use a `dummyPaymentHandler` call with `automaticSettle: false`/an error-producing metadata the handler supports (**confirm the supported failure input**), so `addPaymentToOrder` returns a `PaymentDeclinedError` or `PaymentFailedError` | Order remains `ArrangingPayment`; **no** stock allocated; **no** seller Orders created; payment recorded as declined, not settled |
| B2.7 | Guard rejection leaves no residue | The B1.8, B1.9, B1.10 transitions refused | Order state unchanged; allocated stock unchanged; no seller Orders; `Order.history` shows no payment transition |
| B2.8 | Transaction rollback inside the split | Force a failure during split (a **test-only** `OrderSellerStrategy` wrapper registered in this file's config that throws in `afterSellerOrdersCreated`, leaving the real strategy untouched elsewhere), then pay | Record exactly what Vendure does (payment state, aggregate state, whether partial seller Orders exist, whether stock allocation persisted). **Pass criterion is consistency**: either the whole transition rolled back (aggregate not settled, no seller Orders, no allocation) or the aggregate is settled with all seller Orders; a half-split is a finding. The wrapper delegates every method to the production strategy so the code under test stays the same |
| B2.9 | Database state check | For each rejection above, the assertions read through the Admin API and the services (`OrderService.findOne`, stock service), never SQL |

## 6. Channel isolation (requirement 5)

File `channel-isolation.e2e.spec.ts`. Actors: Default-Channel Super Admin, Seller A administrator, Seller B administrator, Buyer 1, Buyer 2, anonymous. Each operation is run as an **allowed** and a **denied** case; both must be asserted.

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
- **Fail:** any isolation denial that does not actually deny; any state that persists after a rejected operation; a half-completed split (B2.8); any use of SQL for fixtures or checks; any change to the ID strategy.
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

## 11. Decisions requested from the owner

1. Approve or amend this plan (nothing is implemented until you do).
2. Confirm the payment-readiness fixture shortcut (§2.3) is acceptable for a test that does not call Razorpay.
3. Confirm the test-only `OrderSellerStrategy` wrapper in B2.8 (it delegates to the production strategy and exists only in one test file's config).
4. Say whether a second run with the default numeric ID strategy is wanted (§3 limitation) or the `T_` run is enough.

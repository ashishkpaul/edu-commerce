# Login before checkout: implementation plan

**Status:** Written for owner review on 27 Dec 2026. On 28 Dec 2026 the owner accepted the combined verification, merged the implementation PRs (#104 server, #105 storefront) and accepted ADR-021 Amendment 1 and DEC-103 (sections 7 and 8). **Still not authorised:** production release, payment implementation and Finance/Legal approvals. `AGENTS.md` requires a plan and approval before work on auth or checkout; this page is that plan, and it was approved for implementation on 27 Dec 2026.
**Update (28 Dec 2026):** implementation PRs #104 (server) and #105 (storefront) were merged by the owner on 28 Dec 2026; see section 7 for the verification record and section 8 for the implementation record. The owner accepted ADR-021 Amendment 1 and DEC-103 on 28 Dec 2026.
**Decision it serves:** [ADR-021](../adr/ADR-021-guest-checkout-policy.md) Amendment 1 (Accepted 28 Dec 2026) and DEC-103 (Accepted 28 Dec 2026).
**Evidence:** PR #98 (G1 to G6, O1.1, O1.2: today's baseline) and PR #101 (L1 to L5: the same checks with Vendure-native configuration), both tests only. Background: `docs/architecture/ORDER-BY-CODE-ACCESS-NOTE.md` (PR #96).
**Gates this page does not touch:** payment implementation (not authorised), Razorpay ownership logic, refunds, ADR-023, Finance/Legal approvals, production release.

## 1. Target behaviour

| Operation | Guest | Authenticated buyer |
|---|---|---|
| Browse, view products, add to cart, view cart | Allowed | Allowed |
| Enter checkout, contact and shipping details | Login or registration required | Allowed |
| Initiate payment | Not permitted | Allowed |
| View an order confirmation | Not permitted | Own orders only |

Guest carts are kept through login. After login the buyer returns to checkout.

## 2. What is already true (verified)

| Fact | Where verified |
|---|---|
| Today a guest with an email reaches `ArrangingPayment` and, with the harness handler, `PaymentSettled`; no order-level guard enforces ADR-021 | PR #98 G3 |
| With `DefaultGuestCheckoutStrategy({ allowGuestCheckouts: false })` a guest's `setCustomerForOrder` returns `GuestCheckoutError`, and the guest is refused at `ArrangingPayment` by Vendure's own rule ("without Customer details") | PR #101 L2, L3 |
| A logged-in buyer keeps the guest cart, reaches `ArrangingPayment`, pays and reads the order | PR #98 G4, G5; PR #101 L4 |
| With `DefaultOrderByCodeAccessStrategy('0s')`, only the owner reads an order by code | PR #98 O1.1; PR #101 L5 |
| The sign-in and register pages already accept `redirectTo` (validated as an internal path); `loginAction` sends the guest session token so Vendure merges the cart | storefront `features/authentication` |
| Server config sets no `orderOptions` today (defaults apply: guest checkout on, 2-hour anonymous window) | `apps/server/src/vendure-config.ts` |

## 3. Plan: three separate PRs, each needing your approval

### PR 1: server configuration (small)
- In `vendure-config.ts` set `orderOptions.guestCheckoutStrategy: new DefaultGuestCheckoutStrategy({ allowGuestCheckouts: false })` and `orderOptions.orderByCodeAccessStrategy: new DefaultOrderByCodeAccessStrategy('0s')`.
- These are policy constants, not environment variables, so `environment.d.ts` and the RUNBOOK env table do not change; the RUNBOOK gets one line describing the policy.
- **Config-drift guard:** the e2e harness builds its own configuration and does not load `vendure-config.ts`, so a default-suite unit test must assert that the exported application config contains these two strategies with these options. Without it the L tests could pass while production config differs.
- Promote L1 to L5 from proof to regression tests (kept in the e2e suite).
- Success and denial tests are L2, L3 (denials) and L4 (success); L5 covers order access.
- No migration; no change to the Razorpay resolvers, which keep requiring an authenticated owner.

### PR 2: storefront
- `features/checkout/routes/page.tsx`: when there is no active customer, redirect to `/sign-in?redirectTo=/checkout` (same pattern `contact-step.tsx` already links to).
- `features/cart/routes/order-summary.tsx`: the "Proceed to checkout" button sends a guest to sign-in with `redirectTo=/checkout`.
- Remove the guest contact form and the unused `setCustomerForOrder` action and `GuestCustomerInput` from `features/checkout/routes`; keep the `GuestCheckoutError` message handling until PR 1 is deployed.
- `features/orders/routes/order-confirmation.tsx` and the account order detail: a request without a customer goes to sign-in, not to a not-found page.
- **Registration path:** `verifyAccountAction` calls `mutate` without `useAuthToken`, then replaces the auth cookie with the new token, so the guest session (and its cart) is probably dropped when a new buyer registers and verifies. This must be proved with a test first (guest adds item, registers, verifies, returns to checkout); if the cart is lost, the fix (send the guest token on the verify call so Vendure merges) belongs in this PR.
- Browser verification before the PR: guest to cart to checkout to sign-in to checkout with the same cart; registration path; direct visit to `/checkout` and to `/order-confirmation/<code>` as a guest. Storefront `AGENTS.md` is restored after any `next dev` run.

### PR 3: documentation after approval
- Mark ADR-021 Amendment 1 and DEC-103 Accepted (only after you approve), add the RUNBOOK policy line, ARCHITECTURE checkout wording, and a note on ADR-017 §8 that marketplace orders no longer have a guest handover path.

## 4. Order and rollback
1. Approve this plan and the amendment.
2. PR 1, then PR 2 (PR 2 depends on PR 1 only for the proof; either can ship first, but PR 1 alone would show buyers a contact form that fails, so ship together or PR 2 first).
3. Rollback is reverting the configuration lines; there is no data change. No production orders exist today (production release is not authorised), so no order migration is needed; development databases are recreated.

## 5. Risks and unknowns

| # | Risk | Handling |
|---|---|---|
| R1 | Registration and verification may drop the guest cart (above) | Test first; fix in PR 2 |
| R2 | A guest session can still store a shipping address through the Shop API (L3 `addressEntryByGuest`); it can never complete | Accept, or add custom code (owner decision) |
| R3 | The native rule depends on "an order needs a Customer to enter `ArrangingPayment`" and on a Customer being attached only by login | Proved by L3; the config-drift test and the e2e regression keep it true. Adding the explicit `ctx.activeUserId` guard ADR-021 originally named would give a second layer (owner decision) |
| R4 | Seller-Channel storefronts share the same server configuration | The setting is global, so seller-Channel checkout also needs login; confirm this is wanted for branded seller storefronts |
| R5 | Login friction raises abandonment | Unchanged DEC-061 measure; email-OTP sign-in stays the preferred follow-up |
| R6 | `'0s'` also removes the post-payment confirmation if the buyer's session expires | The buyer signs in and opens "my orders"; acceptable |
| R7 | The default order-confirmation email and what Razorpay stores in `receipt` were not inspected | Separate check (ORDER-BY-CODE-ACCESS-NOTE D3) |

## 6. Questions for the owner

| # | Question | Recommendation |
|---|---|---|
| Q1 | Approve ADR-021 Amendment 1 and this three-PR plan? | Yes |
| Q2 | Enforce with Vendure-native configuration only, or also add the explicit `ctx.activeUserId` order guard? | Native only now (Vendure-first, proved); add the guard when a second payment method is introduced |
| Q3 | Block guests from storing a shipping address server-side? | No: custom code for no completable order |
| Q4 | Should branded seller-Channel storefronts also require login at checkout? | Yes, same policy |
| Q5 | Ship PR 1 and PR 2 together? | Yes |

## 7. Verification record (28 Dec 2026): evidence; owner accepted it for the merge decision

**Status (at review):** ADR-021 Amendment 1 and DEC-103 were **Proposed** when this evidence was reviewed; the owner accepted both on 28 Dec 2026 (section 8). PR #104 and PR #105 were reviewed with this evidence and merged by the owner on 28 Dec 2026 (see section 8). This section records evidence as it stood when the PRs were reviewed. It uses a mock payment handler only (section 7.5); no real payment gateway was exercised.

Owner direction recorded (27 Dec 2026): Q1 to Q5 answered as recommended in section 6 (Vendure-native configuration only, no custom block on guest address storing, global policy including seller storefronts, server and storefront released together); implementation PRs authorised, all PRs kept unmerged until the combined verification was accepted (they were merged afterwards, section 8).

### 7.1 Verified

| # | Check | How | Result |
|---|---|---|---|
| V1 | Real server config uses both strategies (guest checkout off, anonymous order-by-code window `0s`) | Default-suite test `checkout-policy-config.spec.ts` loading `vendure-config.ts` (#104) | Pass |
| V2 | Guest browses and carts; `setCustomerForOrder` refused; guest refused at `ArrangingPayment`; login keeps the cart and the buyer pays; other buyer and anonymous refused by order code | e2e L1 to L5 in `checkout-policy.e2e.spec.ts` (#104) | Pass in both ID configurations (`testing` and `default`) |
| V3 | Registration cart behaviour | e2e R0 to R2 (#103): verifying with the guest token merges the cart; verifying without it strands the cart in the guest session | Pass in both ID configurations |
| V4 | Guest `/checkout` redirects to `/sign-in?redirectTo=/checkout`; sign-in returns to checkout with the guest cart merged; no Contact step | Browser (Playwright, scratch server plus `next dev`), marketplace storefront | Pass |
| V5 | Register, then open the verify link in the same browser: cart kept, signed in, checkout reachable | Browser. Negative control with the verify action reverted to no `useAuthToken`: cart lost and checkout bounced to the cart | Pass; the fix is necessary |
| V6 | Fresh marketplace buyer completes checkout through Place Order and reaches `/order-confirmation/<code>` | Browser, clean fixture | Pass |
| V7 | Owner can view the order; a guest opening the same confirmation URL is redirected to sign-in (`redirectTo=%2Forder-confirmation%2F<code>`) and cannot see the order | Browser, clean fixture | Pass |
| V8 | Guest redirect, login return and cart merge on a branded seller storefront (seller channel token) | Browser | Pass |
| V8b | Full branded-seller-storefront flow including payment and confirmation, seller owner sees the order | Browser plus Admin API, scratch mock payment method (section 7.5) | Pass |
| V9a | Policy test covers both a development and a complete (made-up) production environment | `checkout-policy-config.spec.ts`, 4 tests (#104, after review) | Pass |
| V9b | Signed-in buyer opening an unknown order code gets the 404 page via the `FORBIDDEN` error code; other lookup failures are rethrown, not shown as 404 | Real server in the browser, plus fault-injection with a scratch mock Shop API (#105, after review) | Pass |
| V9c | A failed customer lookup (HTTP 500 or GraphQL error) at checkout or order confirmation shows an error, not the sign-in redirect; "no customer" still redirects to sign-in. Negative control with the lenient helper reproduces the bug | Fault injection with a scratch mock Shop API (#105, after review). Source-level guard tests are committed; the fault-injection runs are not committed tests | Pass |
| V9 | Default suite against the real server config (excluding OTP concurrency integration): 685 passed, 112 skipped (PostgreSQL-gated) | `vitest` (#104) | Pass |

### 7.2 Still unverified or open

- Razorpay's real seller-account integration (payment implementation is not authorised).
- Seller PaymentMethod Channel isolation (section 7.5 observation): not investigated, and not yet tracked by any decision. No seller payment method may be created in production until it is. (DEC-092 is Dashboard Channel isolation, a different decision; it was cited here in error and is corrected in #106.) Section 7.5 verifies the seller-channel checkout and payment lifecycle with a mock handler only.
- Owner review: done. The owner reviewed #102, #103, #104 and #105, accepted the combined verification and merged them on 28 Dec 2026 (section 8).
- Order-confirmation email and the Razorpay `receipt` content (R7) are still not inspected.
- The storefront's own `npm test` has two failures that also occur on main and are unrelated (`boundaries.test.mjs`, `messages.test.mjs`).

### 7.3 Correction

An earlier browser run appeared to show Place Order not reaching the confirmation page. That was a defect in the Playwright script: it selected the "Review & Place Order" accordion header (also a button) instead of the Place Order button. It was not a `placeOrder` fault. The clean-fixture rerun (V6, V7) passed.

### 7.4 Open items (unchanged by this record)

- **D3** (aggregate-cancel stock release policy under Option A): open.
- **B0.5** (`ownerChannelId`): its disposition (retain and repair, or remove) is undecided; no implementation in either direction without explicit confirmation and an approved plan. A read-only survey of writers and readers exists.
- Payment implementation remains not authorised; no Finance/Legal approval is implied.

### 7.5 Seller-channel checkout and payment (scratch setup and results, 28 Dec 2026)

**Scope.** This verifies the seller-channel checkout and payment lifecycle with a mock handler. It does **not** verify Razorpay's real seller-account integration, any live gateway credential, or any real transaction.

**Setup (scratch only, nothing committed).**
- Throwaway server from the e2e harness (own `e2e_*` PostgreSQL database on a scratch cluster, port 3070) with the checkout policy of #104 set inline (`allowGuestCheckouts: false`, `DefaultOrderByCodeAccessStrategy('0s')`) and `CustomerAvatarPlugin` (the storefront's customer query needs it). No change to `vendure-config.ts` or any shared setting.
- Storefront: `next dev` from the #105 branch with `VENDURE_CHANNEL_TOKEN` set to the Alpha Academy seller Channel token.
- Before: the seller Channel had **no** payment method; the Default channel had only the fixture's `e2e-dummy-payment`.
- Created through the Admin API (`createPaymentMethod`, called with the seller Channel token): code `scratch-seller-mock-payment`, enabled, handler Vendure `dummy-payment-handler` with `automaticSettle: true`. No gateway, no credentials.
- Buyer: fixture `buyer1@example.test` (made-up fixture credentials).

**Browser run (Playwright), all steps passed.**
1. Guest adds Alpha Workbook on the seller storefront; the cart shows it.
2. Guest opens `/en/checkout` and lands on `/en/sign-in?redirectTo=/checkout`.
3. Buyer signs in and returns to `/en/checkout`; the guest cart item is in the checkout summary.
4. Address, then one delivery option, then the payment step lists "Scratch seller mock payment" (no "No payment methods available" message).
5. Review, Place Order, redirected to `/en/order-confirmation/<code>`; the owner sees the order lines.
6. The same URL opened by a guest (fresh session) redirects to `/en/sign-in?redirectTo=%2Forder-confirmation%2F<code>` and shows no order.

**Seller owner view (Admin API, seller Channel token, seller owner login).** The seller owner lists the order: state `PaymentSettled`, one line `A-PHYS-1`, customer `buyer1@example.test`, payment `Settled` via `scratch-seller-mock-payment`, total 50000 (minor units).

**Observations.**
- An earlier attempt ran against the wrong working tree (the docs branch, without the #105 storefront changes) and showed the old Contact step; I discarded it. A second attempt timed out waiting for the confirmation URL on a cold `next dev` compile; the order was nevertheless placed and settled (it is the second settled order in the seller list). The third run is the one recorded above.
- The step-name capture in the script returned nothing in the third run, so this record does not rely on it; the Contact step's absence is recorded under V4.
- **A PaymentMethod created in the seller Channel context was also assigned to the Default channel** (the Default channel list showed it right after creation). Deleting it with the seller Channel token returned `DELETED` for the seller Channel, but it was still listed in the Default channel afterwards. That is Vendure core behaviour seen in the scratch server, and the effect on the marketplace storefront's eligible payment methods was **not tested**. It matters for the seller-account Razorpay design (Channel isolation; note DEC-092 covers Dashboard pages only, not payment methods, so this needs its own tracking decision if the owner accepts it as a gate) and should be examined there before any seller payment method is created in production. It is recorded as an open question, not a defect in this change.

**Removal.** The scratch PaymentMethod was deleted through the Admin API (seller Channel listing empty afterwards), and because the Default channel kept it, the whole scratch `e2e_*` database was then dropped on the scratch cluster. The scratch spec file and the processes were removed; `AGENTS.md` was restored. Nothing from this setup is in any PR.

## 8. Implementation record (28 Dec 2026)

| Item | Record |
|---|---|
| Server policy, PR #104 | Merged by the owner, 28 Dec 2026 06:43 UTC, merge commit `b3ace81e39d3467728b24d9eb66e66a041a0e45b`. `checkout-policy.config.ts`, `orderOptions` in `vendure-config.ts`, default-suite config test (development and production environments), e2e L1-L5, RUNBOOK checklist line. No migration, no environment variable. |
| Storefront, PR #105 | Merged by the owner, 28 Dec 2026 06:44 UTC, merge commit `17b1b57473ca6949894cbed96beb73d94680a658`. Login required at checkout and order confirmation, guest contact step removed, verify action keeps the guest cart, strict customer lookup (`getActiveCustomerOrThrow`), `VendureGraphQLError` with `FORBIDDEN` mapped to 404, 8 source-level guard tests. |
| Registration cart proof, PR #103 | Merged, merge commit `9f7f7e9`. |
| Plan and ADR amendment text, PR #102 | Merged, merge commit `e124b55`. |
| Owner decision | The owner accepted the combined verification of #104 and #105 as sufficient for the merge decision (28 Dec 2026). The server and storefront changes were merged into `main` together (merged is not released: production release is not authorised). |
| Governance status | ADR-021 Amendment 1 and DEC-103 **Accepted by the owner, 28 Dec 2026** (a separate decision from accepting the verification). Production release is not authorised. |
| Evidence limits | Results are author-reported local and scratch runs; CI runs only typecheck, default tests and `build:server`. The storefront fault-injection checks (V9b, V9c) are scratch evidence, not committed tests. Section 7.5 used a mock payment handler, not Razorpay. |
| Separate gates (unchanged) | D3 (aggregate-cancel stock release policy); B0.5 (`ownerChannelId`, a read-only survey exists, no decision); seller PaymentMethod Channel isolation (tracked by no decision yet); real Razorpay integration (not authorised). |

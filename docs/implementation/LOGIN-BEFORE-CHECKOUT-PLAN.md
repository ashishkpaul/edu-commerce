# Login before checkout: implementation plan

**Status:** Proposal for owner review (27 Dec 2026). **Documentation only.** Nothing here is approved. `AGENTS.md` requires a plan and approval before work on auth or checkout; this page is that plan. No production code, configuration, migration or ADR status changes in this PR.
**Decision it serves:** [ADR-021](../adr/ADR-021-guest-checkout-policy.md) Amendment 1 (Proposed) and DEC-103 (Proposed).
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

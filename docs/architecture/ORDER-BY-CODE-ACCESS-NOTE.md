# Order-by-code access: security assessment (B3.10c)

**Status:** Proposal for owner review (27 Dec 2026). **Documentation only.** No production code, configuration or ADR status changes. Approving this page approves no option below; each option needs its own approval and PR.
**Evidence:** PR #93 test B3.10c (`channel-isolation.e2e.spec.ts`), run with both ID strategies, and PR #98 (tests only): G1 to G6 (guest flow) and O1.1/O1.2 (the `'0s'` configuration), both ID strategies.
**Governing text:** ADR-021 (guest checkout policy), `AGENTS.md` (permissions and personal data), Vendure 3.9.0 `DefaultOrderByCodeAccessStrategy`.

## 1. What Vendure does (read from the installed 3.9.0 source)

`orderByCode` (Shop API) loads the Order and calls the configured `OrderByCodeAccessStrategy.canAccessOrder`. Our configuration does not override `orderByCodeAccessStrategy` or `orderCodeStrategy`, so the defaults apply:

| Request | Result |
|---|---|
| Logged in, owns the Order | Allowed at any time |
| Logged in, does **not** own the Order | Refused |
| **No active user** (no token or cookie) | Allowed if the Order was placed less than `anonymousAccessDuration` ago (default **2 hours**), **for any Order, whoever owns it**, registered customers included |
| Code does not exist | Refused with the same Forbidden error as a real but inaccessible code, so the endpoint is not an existence oracle |

Order codes are nanoid, 16 characters from a 33-character alphabet (about 80 bits). Guessing is not realistic; the exposure is through **disclosure** of a code, not through brute force.

## 2. What the test shows (B3.10c)

An unauthenticated request holding the code of a just-placed marketplace Order, for a registered customer, receives:

| Returned (non-empty) | Not returned |
|---|---|
| code, state, total | customer phone number |
| customer email address, first name, last name | billing address |
| shipping full name, street line 1, city, postal code | shipping phone number |
| payments (list present) | fulfilment tracking (none existed yet) |
| order lines (list present) | |

So an anonymous holder of the code can read **personal data** (name, email, delivery address) for up to two hours after placement. The probe selected a fixed field set; fields I did not select (for example `shippingLines`, `history`, custom fields) were not measured.

## 3. Exposure assessment

- **Who legitimately needs the anonymous window? (answered by PR #98)** ADR-021 excludes guest payment from marketplace checkout in 1.x: a buyer must be authenticated to reach `ArrangingPayment`. Guest **shopping** is allowed and works: a guest can browse, add to cart and enter contact details (`setCustomerForOrder`; Vendure's `DefaultGuestCheckoutStrategy` allows guest checkout by default and our config does not change it). Logging in merges the guest cart (G4). The storefront confirmation page already reads the order with the buyer's token. So the anonymous window has no legitimate marketplace user under ADR-021.
- **But ADR-021 is not enforced at the order boundary (finding G3).** The only checks that require an authenticated owner are inside the Razorpay gateway-order resolvers. `order-transition.guard.ts` has no `activeUserId` check, and in the test harness a guest with only an email set reached `ArrangingPayment` and, through the harness's dummy handler, `PaymentSettled`. The dummy handler is test-only, and settlement through the Razorpay handler by a guest was not tested, so the production exposure is unproven; but a future payment method would inherit the gap. Closing the anonymous window (O1) also removes the guest's own confirmation (O1.2), which is consistent with ADR-021 and is the right outcome only if guest payment is genuinely closed.
- **Where can a code leak?** The storefront redirects to `/order-confirmation/<code>`, so the code is in a URL path: browser history, shared screenshots or links, server and proxy access logs, analytics tools if added later. `Referrer-Policy` is `strict-origin-when-cross-origin`, so cross-site requests receive only the origin, but same-origin requests carry the full URL. The code is also sent to Razorpay as the order `receipt` and `vendureOrderCode` note (third-party dashboard visibility). The content of Vendure's default order-confirmation email was not inspected.
- **Abuse control.** The repository configures no rate limiting (HardenPlugin only sets `maxQueryComplexity: 5000`). Whether the reverse proxy limits requests is unknown. Given about 80 bits of entropy this affects enumeration of codes very little, but it affects any other endpoint and should be part of the ADR-019 hardening review.
- **Severity.** Low likelihood (needs the code, within two hours), medium impact (personal data of an identified buyer). It is also a consistency gap: B3.13 and B3.5 show we restrict who can read Orders and Customers elsewhere, yet this window bypasses ownership.
- **ADR-015 link.** No PAN or GSTIN is exposed through this route (the fields are not on the Shop API Order).

## 4. Options (none approved)

| Option | Change | Effect | Cost and risk |
|---|---|---|---|
| O0 | Record the risk; keep defaults | No change | Anonymous window stays at 2 hours |
| O1 | Configure `DefaultOrderByCodeAccessStrategy` with a shorter duration (for example `'0s'`, meaning no anonymous access) | Closes the window for every Order with one configuration line; Vendure's own strategy, nothing custom | Breaks any real guest flow; needs the guest-flow confirmation from section 3 first. New env/config handling follows `AGENTS.md` (`environment.d.ts`, `vendure-config.ts`, RUNBOOK) if the duration is configurable |
| O2 | Custom `OrderByCodeAccessStrategy`: owner only for marketplace Orders; the default window only for non-marketplace guest Orders | Keeps guest behaviour where it is legitimate | A custom extension point plus tests; must decide how marketplace Orders are recognised (aggregate and seller Orders) |
| O3 | Storefront-side: do not render personal data on the confirmation page for unauthenticated requests | Reduces impact only on our UI; the API stays open | Does not fix the API; not sufficient alone |
| O5 | Enforce ADR-021 at the marketplace order transition: reject an unauthenticated transition into `ArrangingPayment` on the Default Channel (in `order-transition.guard.ts` or the marketplace order process) | Makes the policy independent of the payment method; complements O1 | A change to the checkout transition: needs its own plan, tests (success and denial) and approval. Cart and contact entry stay open to guests |
| O4 | Add rate limiting at the edge (infra) | Reduces automated probing of any endpoint | Infrastructure decision (ADR-019); complements, does not replace O1 or O2 |

**Suggested candidate for review: O1 (Vendure's native strategy, `'0s'`) together with O5 (enforce ADR-021 at the transition), as two separate approved PRs; O2 only if a legitimate guest order flow is later approved; O4 through the ADR-019 hardening backlog.** O2 is not automatically simpler or safer than O1: it needs rules for aggregate, seller and guest Orders, all tested.

Proof already in place (tests only, PR #98): O1.1 shows the owner keeps access, another buyer is refused and an anonymous holder is refused under `'0s'`. Still to prove for O5 once approved: a guest cannot enter `ArrangingPayment`, a logged-in buyer can, and the guest cart survives login (G4). Still not inspected (decision D3): the default order-confirmation email and what Razorpay stores in the order `receipt`.

## 5. Owner decisions needed

| # | Decision | Status |
|---|---|---|
| D1 | Is any enabled storefront flow supposed to let an unauthenticated buyer complete or view an Order? | Evidence: ADR-021 says no; the guest flow stops at contact entry by policy but not by enforcement (G3). Owner to confirm "no" |
| D2 | Choose O0, O1, O2, O5 or a combination | Proposed in review: O1 as the target, conditional on D1; O5 separately. Nothing approved |
| D3 | Inspect the default order-confirmation email template and the Razorpay receipt use | Open |
| D4 | Put O4 (edge rate limiting) into the ADR-019 hardening backlog | Proposed in review; not recorded in ADR-019 by this PR |

No production change is authorised by this page: neither `'0s'` nor the transition guard. Nothing in this page authorises payment implementation, Finance/Legal approvals or production release.

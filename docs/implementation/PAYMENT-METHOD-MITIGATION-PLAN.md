# PaymentMethod Channel isolation: mitigation plan

**Status:** Proposal (documentation only). **Nothing here is implemented or authorised.** The owner chose the direction on 29 Dec 2026: mitigations 1, 2 and 3 together, with seller-specific PaymentMethod production configuration on hold (see the [finding](../security/PAYMENT-METHOD-CHANNEL-ISOLATION.md), section 6). Each stage below needs its own approval before coding, and payment implementation stays "Not authorised" (DEC-099/DEC-100 remain Proposed). This plan changes no decision.

## 1. What has to be true

At marketplace (Default Channel) checkout, a PaymentMethod that belongs to a seller is neither **offered** nor **accepted**, and the platform's own methods stay eligible. A platform operator can see, at any time, every method that is assigned to Default and to a seller Channel together.

## 2. Vendure 3.9.0 facts this design rests on (read from `node_modules/@vendure/core`)

1. `PaymentMethodService.create` calls `assignToCurrentChannel`, which assigns the active Channel **and** Default. `delete` from a non-Default Channel only unassigns that Channel; from Default it refuses while another Channel holds the method (`force` is not exposed in the Admin API). These are the behaviours the e2e pins.
2. A `PaymentMethodEligibilityChecker` receives `(ctx, order, args, method)`. It is run in **two** places: `eligiblePaymentMethods` (what the buyer is shown) and `PaymentService.createPayment` (what `addPaymentToOrder` accepts). So a checker both hides a method and refuses a payment made by guessing its code. A refused payment returns `IneligiblePaymentMethodError`.
3. **The two call sites do not load the same method.** The listing loads `method.channels`. `createPayment` goes through `getMethodAndOperations`, which loads the method with a query-builder join and **does not populate `method.channels`**. A checker must not depend on `method.channels`; it has to decide from its own args or load what it needs itself (a checker is a `ConfigurableOperationDef`, so it can take services in `init(injector)`).
4. A method with **no checker** has no protection. A checker is an argument on each method, so a method created without it stays eligible everywhere it is assigned.
5. `ctx.channel` for a marketplace aggregate order is Default; for a seller storefront order it is the seller Channel. The repo's Razorpay handlers already refuse the wrong order purpose at settlement (`PaymentPurpose`); that is a second line, not a replacement for eligibility.

## 3. Stages

### PM-A: eligibility protection (stage 1 of the owner's option 2)

**Proposed design (for review).** A custom checker, for example `seller-channel-only-payment-checker`, with one required argument `owningChannelCode`. It returns `true` only when `ctx.channel.code === owningChannelCode`, otherwise a short refusal string. It decides from `ctx` and its argument only (fact 3), so listing and payment behave the same.

- Seller-specific methods are created with this checker and their own Channel code. A seller method in Default (the P2 case) is then neither listed nor payable at marketplace checkout.
- Platform methods get no checker and stay eligible in Default. Whether platform methods should also be hidden from seller storefronts is a separate question (below).
- **Weakness, stated plainly.** Protection exists only if the checker is attached. That is why PM-B exists and why the operating rule is in PM-C.

**Open design points for the owner**
- A1. Argument by Channel **code** (stable, readable) or **id**? Recommend code; Channel codes are unique and already used by the marketplace.
- A2. Is "seller-specific" defined by the checker alone, or also by a marker on the method (a custom field would need a generated migration, so not recommended for stage 1)?
- A3. Should the seller storefront Channel offer Default platform methods too? Out of scope here; today a method is eligible where it is assigned.

**Tests (real server, both ID strategies; success and denial)**
1. Seller method with the checker, created inside the seller Channel (P2 shape): not in Default `eligiblePaymentMethods`, offered in the seller Channel, and `addPaymentToOrder` with its code on a marketplace order returns `IneligiblePaymentMethodError` with no Payment row created.
2. Same method on a seller storefront order: eligible and payable (mock handler).
3. Platform method (no checker): still eligible at Default checkout (regression).
4. A checker-less seller method (the unprotected case) is still eligible at Default: records the known weakness and ties to PM-B.
5. Listing and payment agree (fact 3): same answer from both call sites.
6. Unit tests for the checker (code match, mismatch, missing argument).
Reused: `payment-method-channel-isolation.e2e.spec.ts` (P1 to P4) must stay green.

**Registration:** a plugin or an addition to the marketplace plugin, to be decided in the PM-A approval; registered through `paymentOptions.paymentMethodEligibilityCheckers`. No new environment variable.

### PM-B: detection report (option 3)

An operator-only, read-only report of every PaymentMethod assigned to Default **and** at least one seller Channel, with: code, handler, Channels, `enabled`, whether it has a checker, and a fixed remediation note ("add the checker" or "unassign from Default"). Designed to also catch the checker-less case from PM-A.

**Open design points**
- B1. Where it lives: an Admin API query behind a platform-only permission, with a Dashboard page (DEC-092 Channel isolation applies: platform Super Admin context only), or a RUNBOOK SQL-free script. Recommend the Admin API query plus a Dashboard table.
- B2. A startup warning in the server log as well? Recommend yes, one line per offender, no credentials.
- B3. Read-only. It never edits or deletes methods.

**Tests:** operator sees offenders; seller owner is denied; a clean fixture returns an empty list; a method created in Default and assigned to a seller (P4) is reported, as is the P2 shape; a protected method is reported with `hasChecker: true`.

### PM-C: operational controls (option 1)

Documentation first: a RUNBOOK section for creating, assigning and deleting PaymentMethods (Default token only; never create while a seller Channel is active; `DELETED` from a seller Channel is not global removal; how to remove from Default deliberately), tied to PM-B's report as the check. Dashboard safeguards (for example a warning when the active Channel is a seller Channel on the payment-method create page) are a later, separately approved item. No code in the first step.

## 4. Order and gates

| Step | Gate |
|---|---|
| This plan reviewed | Owner |
| PM-C documentation | Owner approval (docs only; can go first) |
| PM-A | Owner approval of the design and answers to A1 to A3; Vendure source review repeated at implementation; tests above |
| PM-B | Owner approval of the design and answers to B1 to B3 |
| Lifting the production hold on seller-specific PaymentMethods | Separate owner decision after PM-A and PM-B are merged and a verification record exists; Finance/Legal approvals and payment implementation (DEC-099/DEC-100) remain separate and unchanged |

## 5. Out of scope

Real Razorpay credentials and handlers, `secret: true` argument redaction (open register row), refunds, payouts, seller payment-account onboarding, and any change to DEC-099/DEC-100.

# PaymentMethod Channel isolation: mitigation plan

**Status:** Design directions approved by the owner on 29 Dec 2026 (PM-A, PM-B, PM-C, section 3 and the decisions table below). **Nothing here is implemented, and no stage is authorised for coding.** The owner chose mitigations 1, 2 and 3 together, with seller-specific PaymentMethod production configuration on hold (see the [finding](../security/PAYMENT-METHOD-CHANNEL-ISOLATION.md), section 6). Each stage still needs its own implementation approval, and payment implementation stays "Not authorised" (DEC-099/DEC-100 remain Proposed). This plan changes no other decision.

## Owner decisions (29 Dec 2026)

| Stage | Approved direction | Implementation |
|---|---|---|
| PM-A | Vendure-native eligibility checker with a **validated** owning-Channel identification | Not authorised |
| PM-B | Operator-only, read-only detection report that finds missing or incorrect checkers and ownership mismatches | Not authorised |
| PM-C | RUNBOOK operating rule first; Dashboard safeguards later under separate approval | Documentation direction approved |

**Design conditions** (the owner approved the directions subject to these): PM-A protects both listing and payment creation; the checker does not depend on `method.channels` being loaded; platform PaymentMethods stay eligible in Default; seller-specific methods are not eligible for marketplace checkout merely because they are assigned to Default; PM-B never modifies or deletes a method. **The production hold stays.** Lifting it needs PM-A and PM-B implemented, merged and verified, then a separate owner decision. The open design points A1 to A3 and B1 to B3 remain open for each stage's own approval.

## Sequencing rules (owner, 29 Dec 2026)

PM-A comes before PM-B, and each needs its **own explicit implementation approval**. PM-A is implemented, reviewed, merged and verified first; PM-B is approved and built after PM-A is merged and verified. PM-C documentation can go first. The production hold stays until **both** PM-A and PM-B are merged and verified, and lifting it is a further explicit owner decision. Documentation approval does not authorise implementation, and successful implementation does not authorise production activation.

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
- **Fail closed.** A missing, empty or unknown `owningChannelCode` makes the method ineligible everywhere, never eligible.
- **Validate the owner.** The argument must identify the seller Channel the method really belongs to, or an incorrectly configured checker would authorise a method in the wrong Channel. Validation happens when the checker is configured (the checker argument is validated on create and update) and again by PM-B for methods that predate it; the checker itself still decides from `ctx` and its argument only (fact 3), so it cannot load Channel assignments at payment time.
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
6. Unit tests for the checker (code match, mismatch, missing or empty argument fails closed).
7. Owner validation: unknown Channel code, wrong owner code (a code that is a real seller Channel but not the one the method is assigned to), a seller method assigned to more than one seller Channel, and a checker owner code inconsistent with the Channel assignments: each is refused at configuration or reported by PM-B, and none is eligible at Default checkout.
Reused: `payment-method-channel-isolation.e2e.spec.ts` (P1 to P4) must stay green.

**Registration:** a plugin or an addition to the marketplace plugin, to be decided in the PM-A approval; registered through `paymentOptions.paymentMethodEligibilityCheckers`. No new environment variable.

### PM-B: detection report (option 3)

An operator-only, read-only report of every PaymentMethod assigned to Default **and** at least one seller Channel, with: code, handler, Channels, `enabled`, whether it has a checker, the checker's owner code and whether that code matches the assigned seller Channel, and a fixed remediation note. A method having a checker does not mean the checker is right, so it reports these classes: no checker; checker owner code not matching the assigned seller Channel; an unknown or unparseable owner code; a seller-specific method assigned to Default; a method assigned to more than one seller Channel. Platform methods (Default only, no seller Channel) are not offenders. It never edits, unassigns or deletes anything; the operator follows the PM-C procedure.

**Open design points**
- B1. Where it lives: an Admin API query behind a platform-only permission, with a Dashboard page (DEC-092 Channel isolation applies: platform Super Admin context only), or a RUNBOOK SQL-free script. Recommend the Admin API query plus a Dashboard table.
- B2. A startup warning in the server log as well? Recommend yes, one line per offender, no credentials.
- B3. Read-only. It never edits or deletes methods.

**Tests:** operator sees offenders; seller owner is denied; a clean fixture returns an empty list; the P2 and P4 shapes are reported; a correctly protected method is not reported as unprotected; each class above is reported (including a checker whose owner code points at the wrong Channel); calling the report leaves every PaymentMethod and Channel assignment unchanged (re-read after).

### PM-C: operational controls (option 1)

Documentation first (owner approved this order): a RUNBOOK section for creating, assigning and deleting PaymentMethods (Default token only; never create while a seller Channel is active; `DELETED` from a seller Channel is not global removal; how to remove from Default deliberately), tied to PM-B's report as the check. Dashboard safeguards (for example a warning when the active Channel is a seller Channel on the payment-method create page) are a later, separately approved item. No code in the first step.

## 4. Order and gates

| Step | Gate |
|---|---|
| This plan reviewed | Owner |
| PM-C documentation | Owner approval (docs only; can go first) |
| PM-A | Owner approval of the design and answers to A1 to A3; Vendure source review repeated at implementation; tests above |
| PM-B | Separate owner approval of the design and answers to B1 to B3, after PM-A is merged and verified |
| Lifting the production hold on seller-specific PaymentMethods | Separate owner decision after PM-A and PM-B are merged and a verification record exists; Finance/Legal approvals and payment implementation (DEC-099/DEC-100) remain separate and unchanged |

## 5. Out of scope

Real Razorpay credentials and handlers, `secret: true` argument redaction (open register row), refunds, payouts, seller payment-account onboarding, and any change to DEC-099/DEC-100.

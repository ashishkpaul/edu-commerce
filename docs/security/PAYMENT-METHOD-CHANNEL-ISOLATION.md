# Finding: PaymentMethod Channel isolation

**Status:** Investigation record (28 to 29 Dec 2026), **documentation and a finding-recording test only**. The owner asked for the investigation on 28 Dec 2026 ("investigate before production payment configuration"). On 29 Dec 2026 the owner chose the mitigation direction and a production hold (section 6). **No payment code or configuration is changed and no mitigation is implemented.** Mock handler only (`dummy-payment-handler`); no real gateway, no real credentials.

**Reproduce:** `apps/server/src/plugins/seller-marketplace/test/e2e/payment-method-channel-isolation.e2e.spec.ts` (4 cases, both ID strategies, passes). It pins current behaviour and records findings; it is not an endorsement of that behaviour.

## 1. Question

Earlier scratch work (PR #107, section 7.5) showed a PaymentMethod created inside a seller Channel was also present in Default, and deleting it with the seller Channel token left it in Default. This record checks that, and what it means for marketplace checkout eligibility and for deletion.

## 2. What was found (Vendure 3.9.0 source and the e2e)

| # | Finding | Evidence |
|---|---|---|
| P1 | A seller owner holds `ReadPaymentMethod` only. Create, update, delete and `assignPaymentMethodsToChannel` are refused `FORBIDDEN`. A seller owner sees none of the platform's Default-Channel methods. | e2e P1; `SELLER_OWNER_BASE_PERMISSIONS`; `seller-application-hardening.spec.ts` |
| P2 | When a platform operator (Super Admin) creates a PaymentMethod **while a seller Channel is the active Channel**, core's `assignToCurrentChannel` assigns it to that Channel **and to Default**. Seller A sees it, seller B does not, but it is also in Default and appears in `eligiblePaymentMethods` for a marketplace (Default Channel) buyer, whichever seller they buy from. | e2e P2; `payment-method.service.js` `create`; `channel.service.js` `assignToCurrentChannel` |
| P3 | `deletePaymentMethod` with a seller Channel token returns `DELETED` but only removes that Channel assignment. The method stays in Default and stays eligible at marketplace checkout until it is deleted with the Default token. | e2e P3; `payment-method.service.js` `delete` |
| P4 (control) | A method created in Default and then assigned to one seller Channel (`assignPaymentMethodsToChannel`) is visible to that seller only plus Default. Deleting it from Default is refused (`NOT_DELETED`, lists the Channel) while the seller Channel holds it; the Admin API exposes no `force`. | e2e P4 |

Read isolation between sellers held in every case. The exposure is the **Default-Channel side effect and the misleading seller-side delete**, not one seller reading another's methods.

## 3. Why it matters

- **Marketplace eligibility.** Anything in Default is a candidate at marketplace checkout. A method meant for one seller's Channel can be offered to buyers paying for any seller's items. Whether it can then be used depends on its handler, and that was not exercised with a real gateway.
- **Handler guard (read from code, not run).** The repo's Razorpay handlers carry no credentials in their arguments and each refuses the wrong order purpose: the seller handler "rejects Default Channel aggregate Orders", the marketplace handler "rejects any seller Channel order" (`handlers/seller-payment.handler.ts`, `marketplace-payment.handler.ts`, via `settleVerifiedPayment` and a `PaymentPurpose`). So a seller-flow Razorpay method that leaks into Default should fail at settlement, but a buyer could still be offered it, and a handler without that guard would not be protected. Seller credentials stay out of scope here (DEC-099 is Proposed; seller secret configuration is an open row in the register).
- **Deletion.** An operator or a seller-facing UI that treats `DELETED` as "gone" will leave a live, eligible method behind in Default.
- **Today's exposure is narrow.** Sellers cannot create methods (P1) and DEC-099 seller payment configuration is not accepted, so this needs a platform operator acting inside a seller Channel. It becomes real the moment seller payment methods are set up in production.

## 4. Mitigation options (not chosen, not built)

1. **Operating rule only:** payment methods are created and deleted with the Default token and then assigned to a Channel with `assignPaymentMethodsToChannel` (the P4 path); never created while a seller Channel is active. Cheapest; relies on discipline; add a RUNBOOK line and a Dashboard guard.
2. **Eligibility checker:** a PaymentMethod eligibility checker on seller-flow methods that is true only inside the owning seller Channel, so a leaked assignment is never offered at Default checkout. Core mechanism, no change to Vendure; needs a plan because it touches payments.
3. **Detect and report:** an operator check (or startup warning) listing methods assigned to Default and to a seller Channel together, so the state is visible.
4. **Remove from Default after create:** an event subscriber that removes the Default assignment for seller-flow methods. Fights core behaviour and is not recommended.

Any of 2 to 4 changes payment configuration and needs the owner's approval and a plan (`AGENTS.md`: payments).

## 5. Not covered

Real Razorpay handlers and credentials, `secret: true` argument redaction (open register row), the Dashboard payment-method pages, Channel-level default payment settings, and DEC-099. No production payment configuration should create a seller PaymentMethod until the owner chooses a mitigation.

## 6. Owner decisions (29 Dec 2026)

**Mitigation direction: options 1, 2 and 3 together.** This is an approved direction, not implementation approval.

1. **Operating rule.** Create platform PaymentMethods in the Default Channel only. Never create a seller-specific method while a seller Channel is active. Never treat a seller-Channel `DELETED` result as proof that the method is gone. Note (P4): create-in-Default-then-assign leaves the method in Default too, so the rule alone does not stop marketplace eligibility; it only avoids the accidental case, which is why option 2 is needed.
2. **Eligibility checker.** Design a Vendure-native `PaymentMethodEligibilityChecker` so seller-specific methods are not offered, and not accepted, at marketplace (Default Channel) checkout.
3. **Detection report.** An operator-only report of methods assigned to Default and to a seller Channel together.

**Production hold.** Seller-specific PaymentMethod production configuration stays **prohibited** until the mitigation design is completed and separately approved.

**Not authorised.** No implementation. Each mitigation needs its own design, a Vendure 3.9.0 source review, test coverage and a separate approval before coding. The four e2e cases in this PR are evidence of **current Vendure behaviour**, not proof that any mitigation works. The design is in a separate plan: `docs/implementation/PAYMENT-METHOD-MITIGATION-PLAN.md`.

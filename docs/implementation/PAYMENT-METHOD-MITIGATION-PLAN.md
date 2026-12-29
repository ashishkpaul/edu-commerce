# PaymentMethod Channel isolation: mitigation plan

**Status:** Design directions approved by the owner on 29 Dec 2026 (PM-A, PM-B, PM-C, section 3 and the decisions table below). **Nothing here is implemented, and no stage is authorised for coding.** The owner chose mitigations 1, 2 and 3 together, with seller-specific PaymentMethod production configuration on hold (see the [finding](../security/PAYMENT-METHOD-CHANNEL-ISOLATION.md), section 6). Each stage still needs its own implementation approval, and payment implementation stays "Not authorised" (DEC-099/DEC-100 remain Proposed). This plan changes no other decision.

**PM-A implementation proposal (29 Dec 2026): documentation only, awaiting owner review.** It authorises nothing. Three separate approvals are still needed, in this order: (1) the owner approves the **PM-A policy** below (the decision table, A1 to A3 and the multiple-seller-Channel rule); (2) the owner separately approves **PM-A coding**; (3) PM-B is approved only after PM-A is merged and verified. **The production hold on seller-specific PaymentMethods stays**; it is lifted only by a further owner decision after PM-A and PM-B are merged and verified. Payment implementation stays "Not authorised" (DEC-099/DEC-100 Proposed).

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
3. **The two call sites do not load the same method.** The listing loads `method.channels`. `createPayment` goes through `getMethodAndOperations`, which loads the method with a query-builder join and **does not populate `method.channels`**. A checker must not depend on `method.channels`; it has to decide from its own args or load what it needs itself (a checker is a `ConfigurableOperationDef`, so it can take services in `init(injector)`). (Corrected 29 Dec 2026: an earlier wording of this plan said the checker could not read Channel assignments at payment time; it can, by injecting `TransactionalConnection`. Also, 3.9.0 validates only that a configurable operation's **required fields are present**, not the meaning of an argument value, so an owner code that names the wrong Channel is accepted at configuration time and must be refused at runtime.)
4. A method with **no checker** has no protection. A checker is an argument on each method, so a method created without it stays eligible everywhere it is assigned.
5. `ctx.channel` for a marketplace aggregate order is Default; for a seller storefront order it is the seller Channel. The repo's Razorpay handlers already refuse the wrong order purpose at settlement (`PaymentPurpose`); that is a second line, not a replacement for eligibility.

## 3. Stages

### PM-A: runtime ownership-enforcing eligibility checker

**Purpose.** At marketplace (Default Channel) checkout a seller-specific PaymentMethod is neither offered nor accepted, whatever Channels it is assigned to, and platform methods keep working. The checker enforces ownership at runtime at both Vendure call sites (listing and `addPaymentToOrder`), so a wrongly configured method fails closed instead of depending on an operating rule.

**Definition (proposed answer to A2, awaiting owner approval).** A method is *seller-specific* when it carries this checker. The checker, its `owningChannelCode` argument and the method's actual Channel assignments must agree. No PaymentMethod custom field and no migration in stage 1.

**The checker** (for example `seller-channel-only-payment-checker`), one required argument `owningChannelCode` (proposed answer to A1, awaiting owner approval: Channel **code**, not id; codes are unique and already used by the marketplace). It runs these checks **in this order, cheapest first**, and returns `true` only if all pass; otherwise a short refusal string with no secrets:

1. **Argument valid.** `owningChannelCode` is present, non-empty and not the Default Channel code. Otherwise deny.
2. **Active Channel.** `ctx.channel.code === owningChannelCode`. Otherwise deny. No database access has happened yet.
3. **Actual assignment.** Read the method's Channel assignments from the database (one query, below). **Allow only when the owning Channel is assigned and every other assignment is the Default Channel.** Any other assignment is unexpected and is denied. In stage 1 no other Channel is permitted by any policy (a future policy that allowed, say, a shared platform Channel would be a separate owner decision). This is deliberately a closed list, so a non-Default Channel that is not a seller Channel cannot slip through depending on how "seller Channel" is interpreted; the checker does not need to classify Channels, only to compare codes against `owner` and the Default code. Deny if the owning Channel is not among the assignments.

**What the checks do and do not prove.** After check 2 passes, the owner code equals the active Channel's code, so it names a real Channel by construction; a code that names no Channel can never equal the active Channel and is denied at check 2 without a query. Check 3 therefore cannot tell "nonexistent Channel" from "real Channel that is not assigned", and does not need to: both are denied. The result is described as **"owner assignment not verified"** (inconsistent or unverified), not as proof that a Channel does not exist. Telling the two apart would need a separate Channel lookup, which PM-A does not propose; PM-B can report the difference from its own data.

**Query failure.** If the query throws, the checker **denies** rather than throwing, so one bad method cannot break the whole `eligiblePaymentMethods` list, and it writes a diagnostic with Vendure's `Logger` (warning level, plugin context): the PaymentMethod code and id, the active Channel code and the error's class name, plus the error message only **after sanitising and bounding it** (control characters and line breaks removed, truncated to a short fixed length, for example 200 characters), because database error text is not assumed safe to log verbatim (it can echo query parameters or connection details). It never logs checker arguments of other methods, credentials or order data. A silent denial would hide a database or schema fault, so the log line is part of the requirement, not an extra.

**Decision table (proposed)**

| Situation | Result |
|---|---|
| Seller method, active Channel is its owning seller Channel, assigned to that Channel (and Default) only | Allow |
| Seller method evaluated in Default (marketplace checkout), even though assigned to Default | Deny |
| Seller method evaluated in any Channel other than its owner (another seller Channel or any other) | Deny (check 2, no query) |
| Missing or empty owner code | Deny |
| Owner code names no Channel | Deny (at check 2, no query) |
| Owner code names a real Channel the method is not assigned to | Deny ("owner assignment not verified", check 3) |
| **Unexpected assignment**: any Channel other than the owning Channel and Default (including a second seller Channel) (**proposed rule, see below**) | Deny, in every Channel including the owner's |
| Platform method without this checker | Unchanged (eligible where assigned) |
| Checker-less seller-intended method | Unchanged and unprotected: the known weakness; PM-B reports it |
| Database error while checking | Deny |

**Multiple-seller-Channel and unexpected-assignment rule: PROPOSED, awaiting owner approval.** Deny a seller-specific PaymentMethod that is assigned to more than one seller Channel, and, as the same closed-list rule, to any Channel other than its owner and Default. This is a deliberate **ownership-integrity rule**, not only a technical necessity: a seller's payment method is that seller's; if one ever sits in two seller Channels, ownership is no longer unambiguous, so it stops working everywhere until an operator fixes the assignment. Consequence the owner should accept knowingly: the **legitimate owner's storefront also stops accepting that method** until the extra assignment is removed. PM-B is the report that finds such methods. Shared methods that are intentionally platform-wide are platform methods (no checker) and are unaffected.

**The Channel lookup and its checkout cost.** Vendure's `ChannelService` has no public find-by-code method, and its caches are keyed by Channel **token**, not code, so using it would add an uncached lookup for no benefit. The proposal reads the method's assignments through the injected `TransactionalConnection` (inside the request's transaction context) using a **Vendure/TypeORM-supported relation query**: the `PaymentMethod` repository, restricted to the method's id, with its `channels` relation joined and only the Channel codes selected (a query builder or `find` with `relations: { channels: true }`, not hand-written SQL against a generated table name). One parameterised query; the checks follow from its result: owning Channel not among the returned codes is "owner assignment not verified", and more than one non-Default code is the multiple-seller case.

**Schema and index claims are verified at implementation, not assumed here.** On 29 Dec 2026 the repository's migrations show the join table with a composite primary key on the method and Channel ids and an index on each. The PM-A implementation must re-verify against the entity metadata and the generated PostgreSQL schema, and the PostgreSQL test below records the query plan or at least the generated SQL, so the "cheap lookup" claim rests on evidence from this project.

Cost at checkout, because checks 1 and 2 deny before any query:
- **Marketplace (Default) checkout:** **no query** for seller methods, however many sellers exist. This is the hot, growing path, and it is the reason for the check order.
- **Seller storefront checkout:** one small indexed query per protected method that Channel offers, run once for listing and once again at payment creation (the two Vendure call sites). No caching is proposed: a cached ownership answer could outlive an operator's fix or mistake, and a payment decision should not be stale.
- The method id comes from the `method` argument both call sites pass; the query is parameterised on it and the junction column type follows the configured ID strategy, so behaviour does not depend on the ID strategy.

**A3 (proposed answer, awaiting owner approval: not changed by PM-A).** PM-A does not change which Default platform methods a seller storefront can offer; today a method is eligible where it is assigned. Whether seller storefronts should be limited to their own methods is a separate later decision.

**Registration and boundaries.** Registered through `paymentOptions.paymentMethodEligibilityCheckers`; plugin placement (a small dedicated plugin or the marketplace plugin) is decided in the PM-A coding approval. No new environment variable. No change to any PaymentMethod handler, Razorpay credential or configuration, or `secret` argument redaction. Existing PaymentMethods are not modified, and the plan does not attach the checker to anything automatically (that would be a data change and is PM-B/PM-C territory).

**Known limitation (unchanged).** Protection exists only on methods that carry the checker. A method created without it stays unprotected; that is the PM-B report and the PM-C operating rule, and why the production hold stays.

### PostgreSQL test plan (real server, both ID strategies)

Run on a scratch PostgreSQL (`E2E_PG_ADMIN_URL`), using `createMarketplaceE2eConfig` with the checker registered through the extra-plugin hook, under **both** `E2E_ID_STRATEGY=testing` and `E2E_ID_STRATEGY=default`, with success and denial cases. Fixtures are created through the Admin API (the repository rule: no direct database edits). Payment uses a mock handler, never Razorpay. Rows marked "unit" call the checker directly; all other rows are Admin API / Shop API e2e cases that create their fixtures through the Admin API.

| # | Case | Expected |
|---|---|---|
| 1 | Seller method created inside the seller Channel with the checker (P2 shape: assigned to seller and Default) | Not in Default `eligiblePaymentMethods`; offered in the seller Channel; `addPaymentToOrder` with its code on a marketplace order returns `IneligiblePaymentMethodError` and **no Payment row exists**; the same method on a seller storefront order is eligible and payable |
| 2 | Listing and payment agree | Same answer from both call sites for every row below |
| 3 | Platform method (no checker) | Still eligible at Default (regression) |
| 4 | Checker-less seller method | Still eligible at Default (records the weakness; ties to PM-B) |
| 5 | Missing, empty or whitespace-only owner code | **Checker unit tests only.** Vendure's required-field validation may reject such a configuration before the checker is ever called, so an Admin API e2e cannot be assumed able to create it. The unit test calls the checker directly: denied, no query |
| 6 | Owner code names no Channel at all | Denied everywhere (at check 2) |
| 7 | **A real Channel code that exists but is not assigned to the PaymentMethod** (for example another seller Channel's code) | Denied everywhere, including in the Channel the code names; no Payment row |
| 8 | Method assigned to two seller Channels (proposed rule) | Denied in both, including the owner's; no Payment row; removing the extra assignment restores the owner |
| 9 | Assignment drift: operator assigns a correctly protected method to a second seller Channel after creation | Denied in both Channels |
| 9b | Unexpected non-Default, non-seller Channel assigned to a protected method (for example a second platform-style Channel created in the fixture) | Denied everywhere, same as a second seller Channel |
| 10 | Owner code equal to the Default Channel code (a non-empty value the Admin API can store) | Denied; Admin API e2e |
| 11 | **Operational: database error.** Unit test with a stub connection that throws, plus a PostgreSQL e2e in which the checker's query is made to fail for one method (test-harness switch only, nothing in production code) | The protected method is denied, **a diagnostic is logged** (asserted: method code, active Channel code, error class, a single-line message of bounded length, no credentials or order data), and `eligiblePaymentMethods` still returns the other methods; `addPaymentToOrder` for that method returns `IneligiblePaymentMethodError`, not a server error |
| 12 | **No query at Default checkout** (unit test with a counting stub connection) | Zero queries for check 1 and check 2 denials, one query for an owner-Channel check |
| 12b | Generated SQL (and plan if practical) of the assignment query on the scratch PostgreSQL | Recorded in the PR; uses the join table's keys; confirms the schema assumptions |
| 13 | Unit tests of the argument and active-Channel checks (code match, mismatch, missing, empty) | As the table |
| 14 | Existing `payment-method-channel-isolation.e2e.spec.ts` (P1 to P4) | Stay green; they use checker-less methods, so they keep recording the unprotected behaviour |

Evidence for the PM-A PR: commands run and by whom (no CI), results under both ID strategies, any skip reported as a skip, the two known unrelated test-config type errors reported as such.

### Approval boundaries for PM-A

| Step | Needs |
|---|---|
| This document | Owner review; documentation only |
| PM-A **policy** (decision table, A1 to A3, multiple-seller rule) | Separate owner approval; the multiple-seller rule is marked **proposed** until then |
| PM-A **coding** | Separate explicit owner approval, after the policy approval; Vendure source review repeated at implementation |
| PM-B | Separate approval, only after PM-A is merged and verified |
| Lifting the production hold | Separate owner decision after PM-A and PM-B are merged and verified; Finance/Legal and payment implementation (DEC-099/DEC-100) unchanged |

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

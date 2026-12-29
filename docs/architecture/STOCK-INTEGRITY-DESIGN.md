# Stock integrity across the Order split: remediation design

**Status:** Proposal for owner review (27 Dec 2026). **Documentation only.** Approving this page does not approve implementation: the owner approves the chosen option, its proof tests and the implementation PR separately. No production code, migration or ADR status changes in this PR.
**Evidence:** PR #93 (B2.1 to B2.5b, B2.8.0) and PR #94 (B2.8.1 to B2.8.3), both tests-only and open for review.
**Governing text:** ADR-013 §8 (stock paragraph and the "Seller-Order lines are copies with new IDs" paragraph), `AGENTS.md` Vendure-first rule, `docs/architecture/VENDURE-ALIGNMENT.md`.
**Gates this page does not touch:** payment implementation (not authorised), refunds, Razorpay Route, ADR-023, Finance/Legal approvals, production release.

## 1. Problems observed (all pinned by tests in #93)

| ID | Observed on Vendure 3.9.0 + our marketplace configuration | Test |
|---|---|---|
| P1 (B2.3) | Fulfilling a seller Order line creates **no Sale**: `stockOnHand` and `stockAllocated` do not move. Cancelling that Fulfillment adds a **second Allocation** (allocated 2 becomes 4) and no Cancellation | `stock-rollback.e2e.spec.ts` B2.3 |
| P2 (B2.4) | Cancelling a seller Order line before fulfilment **releases no allocated stock**; the aggregate stays `PaymentSettled` | B2.4 |
| P3 (B2.5b) | Two carts each holding the last 2 units both reach `PaymentSettled` (4 sold, 2 on hand). Allocation is **capped** at what exists, so stock is allocated for one order only. Vendure raises `StockShortfallEvent` for the second order (proved in the test: `2 requested -> 0 allocated`) and does nothing else | B2.5b |

What is **not** wrong (also proved): stock is allocated exactly once per purchased unit at payment (B2.1, B2.2); the whole payment transition, including split and allocation, is one transaction, so a failure at either hook rolls everything back and delivers no event (B2.8.0 to B2.8.3).

P1/P2 and P3 are different defects. Fixing one does not fix the other.

## 2. Causes, from the installed 3.9.0 source

**P1 and P2: allocations and fulfilments live on different OrderLines.**
- `MarketplaceStockAllocationStrategy` allocates on the **aggregate** Order at `ArrangingPayment` to `PaymentSettled`/`PaymentAuthorized` and returns `false` for Seller Orders (ADR-013 §4, to avoid double allocation).
- `OrderSplitter.duplicateOrderLine` creates **new OrderLine rows** for the seller Order (it copies price, quantity, variant, `orderPlacedQuantity`; it stores no reference to the aggregate line). Fulfilments, and therefore `FulfillmentLine`s, attach to those seller lines.
- `BaseStockLocationStrategy.forSale`, `forCancellation` and `forRelease` find the stock location from the **Allocation rows of the same OrderLine** (`getLocationsBasedOnAllocations`). The seller line has none, so the Sale, Cancellation and Release produce nothing. On fulfilment cancel, the default fulfilment process re-allocates the line (`forAllocation`), which creates a fresh Allocation on the seller line.
- ADR-013 already warns of this: "Everything keyed on an OrderLine ... stock allocations ... must use the seller Order's lines, not the aggregate's" and "choose one allocation point and test it". The current code chose the aggregate, which is the opposite of that guidance.

**P3: reservation is not held between checkout and payment.**
- The saleable-stock check runs when the Order transitions to `ArrangingPayment`; allocation runs on the later payment transition, possibly minutes later (gateway round trip). Another order can take the stock in between.
- Since 3.7.4 the allocation is capped and read under a write lock, and core reports `StockShortfallEvent`. The Vendure source states that core "neither refunds nor cancels the Order: subscribe to the event to decide what to do."

## 3. Options (Vendure-first order: native configuration, then documented extension point, then custom code)

### P1 and P2

| Option | What | Tier | Assessment |
|---|---|---|---|
| **A. Allocate on the seller Orders** (recommended candidate) | `MarketplaceStockAllocationStrategy` returns `false` for `Aggregate` and `Seller`; our `MvOrderSellerStrategy.afterSellerOrdersCreated` (official hook, runs inside the payment transaction, proved in B2.8.0) calls core `StockMovementService.createAllocationsForOrderLines` for each seller Order's lines. A single-seller order in a seller Channel (type `Regular`, not split) keeps core's normal allocation | Documented extension points; no core behaviour reimplemented | Allocation rows then sit on the lines that are fulfilled, so core's own Sale, Cancellation, Release and fulfilment-cancel re-allocation work unchanged. No new field, **no migration**. Matches ADR-013's own guidance. Needs ADR-013 §4 amended (allocation point moves from the aggregate to the seller Orders) |
| B. Keep allocating on the aggregate; map seller line to aggregate line | Custom `StockLocationStrategy` overriding `forSale`, `forCancellation`, `forRelease` to look up the aggregate line's Allocations. Needs a reliable mapping, which core does not store: either a new OrderLine custom field set in `afterSellerOrdersCreated` (migration) or matching on variant and quantity (not unique when a variant appears on two lines) | Documented extension point | Works, but adds a field, a migration and a lookup in every stock movement, and leaves seller-line cancellation semantics for us to maintain. Fallback if A fails its proof |
| C. Adjust stock by hand in a custom fulfilment handler or event subscriber | Write our own Sale/Release movements | Custom code | Rejected: duplicates native stock movements, runs outside the transaction for subscribers, and the Vendure-first rule forbids it when A or B exists |

Open consequence of A (must be tested, not assumed): **cancelling the aggregate Order** would no longer release stock, because the aggregate lines carry no Allocation. Today it releases nothing useful either, because seller Orders are what fulfilment and refunds act on (ADR-013 §8), but the aggregate-cancel path must be defined and tested before A is accepted.

### P3

| Option | What | Assessment |
|---|---|---|
| S1. Do nothing beyond core | Keep the capped allocation | Leaves an order paid with no stock behind it and nobody told |
| **S2. Detect and route** (recommended minimum) | Subscribe to `StockShortfallEvent` (documented, proved fired in B2.5b); mark the affected seller Order lines for seller and operator action and notify. No payment code | Native signal, no new reservation. The remedy for the buyer (refund) is a payment capability and stays gated; until it is authorised the event only flags and notifies |
| S3. Reserve at `ArrangingPayment` | Documented alternative: `StockAllocationStrategy` allocates when the order enters `ArrangingPayment` | Closes the race, but core has no expiry for reservations: abandoned checkouts hold stock until a custom job releases them, and a hostile or careless buyer can hold stock. Needs a release job, a timeout policy and Razorpay timing, so it must not be designed before the payment design is authorised |
| S4. Re-check at payment | Check stock again in a custom OrderProcess before settlement | Cannot work for gateway payments: the buyer has already paid by the time Vendure sees the settlement |

Scope note: tracked physical goods only. Prepaid services and untracked variants have no stock to oversell.

## 4. Recommendation

1. **P1 and P2: Option A**, after the proof in §5. If the proof fails, Option B.
2. **P3: Option S2 now**; S3 only if the pilot's stock levels make oversell likely, and only together with the payment design.
3. Do these in **separate implementation PRs** (A first), each with its own approval.

## 5. Proof required before any implementation (Vendure-first rule 3)

On a disposable server using the PR A and B harness, in both ID configurations, a spike that does **not** change production code in the repository (test-only strategy wrappers, as in PR #94):
1. With the Option A wiring: allocation happens once per purchased unit (the B2.1/B2.2 assertions), now on seller lines.
2. B2.3 passes in its **expected** form: Fulfillment creation produces `SALE` and lowers `stockOnHand` and `stockAllocated`; cancelling the Fulfillment produces Cancellation and Allocation with the original quantities restored.
3. B2.4 passes in its expected form: cancelling a seller line releases the allocation.
4. Single-seller order in a seller Channel (type `Regular`): allocated once.
5. Aggregate cancellation: define and observe the outcome.
6. B2.8.1/B2.8.2-style injected failure inside `afterSellerOrdersCreated` after the allocation: everything rolls back.
7. Shortfall: the second order in B2.5b still gets `StockShortfallEvent`, now referencing the seller Order line.
8. Existing data: before launch there are no production orders (production release is not authorised); development databases are recreated. If any environment holds orders placed under the old allocation point, a reconciliation note is required before deploying.

## 6. Decisions requested from the owner

| # | Decision |
|---|---|
| D1 | Approve running the §5 proof for Option A (test-only; no production change) |
| D2 | If the proof passes, approve amending ADR-013 §4/§8 to move the allocation point to the seller Orders |
| D3 | Aggregate-Order cancellation policy (§3, consequence of A) |
| D4 | P3: approve S2 (flag and notify) as the minimum, and say who acts on a flagged shortfall (seller, platform operator) |
| D5 | P3: whether S3 (reserve at checkout) is wanted for the pilot at all; it waits for the payment design |

### Review notes (27 Dec 2026)

Recorded after a pasted external review of this page and the owner's answers in session. Only D1 was confirmed by the owner for action; the rest are proposals from the review and are **not** owner decisions.

| # | Position | Status |
|---|---|---|
| D1 | Run the Option A proof, test-only, in both ID configurations, with no change to production strategies | **Owner confirmed**; proof tracked in its own tests-only PR |
| D2 | Amend ADR-013 §4/§8 | Waits for the proof result |
| D3 | Aggregate-Order cancellation policy | Owner approved the **test-only proof** of the policy below on 28 Dec 2026 (result in the next section). Production implementation still needs its own approval |
| D4 | S2 (detect `StockShortfallEvent`, create an actionable exception) in principle. Review addition: notify **both** the seller and the platform operator; the operator owns monitoring and escalation, the seller owns inventory correction. S2 only detects: the buyer's recovery or refund needs a separately approved process (payment capability, not authorised) | Proposed in review; not an owner decision |
| D5 | Do not reserve stock at checkout for the local-seller pilot (abandoned carts would hold scarce stock of small shops) | Deferred, as proposed here |

Until those are decided the baseline tests keep pinning the current behaviour as findings, and nothing in production code changes.

### D3 proof (28 Dec 2026): test-only, no production change

The owner approved a test-only proof of this aggregate-cancel policy under Option A. It approves the proof only: it does not authorise implementation, refunds, payment or gateway operations, and D2 still waits for its own decision.

- **Policy proved.** Before fulfilment, cancelling the aggregate Order cancels each cancellable seller Order and releases its allocations. After fulfilment has started, each seller Order is handled separately and completed lines keep their `Sale`. Nothing touches payments or refunds.
- **Mechanism (test harness only).** `test-harness/option-a-d3-policy.plugin.ts` adds an `OrderProcess.onTransitionEnd` hook that runs inside the cancel transaction and calls core's `OrderService.cancelOrder` for seller Orders with no active Fulfillment. A default-suite scan forbids application code from importing it.
- **Tests.** `stock-option-a-d3.e2e.spec.ts`, both ID strategies: D3.0 control with the policy off (seller Order stays `PaymentSettled`, allocation held: the OA5 gap); D3.1 before fulfilment (both seller Orders `Cancelled`, `RELEASE` for every unit, payments and refunds unchanged); D3.2 one seller fulfilled (left alone, its `Sale` kept, can still ship; the other cancelled and released); D3.3 partial fulfilment inside one seller Order (left alone; the unfulfilled line's allocation stays held until the seller cancels that line, which releases only it); D3.4 an injected failure after the first seller Order is cancelled rolls back the aggregate cancel and every release.
- **Not shown.** (D3.3 is a deliberate defer-to-seller result: the unfulfilled line's allocation is not released automatically; see the clarification below.) What a real implementation hooks into (a Process in application code, a subscriber, or a different mechanism), the seller-facing messaging, buyer refunds, and a seller Order left holding allocation after an aggregate cancel with started fulfilment (D3.3 shows it stays the seller's to finish or cancel). These need their own plan.

**D3.3 clarification (28 Dec 2026, after review of #109).** The proved policy for a seller Order whose fulfilment has started is **defer to the seller**: the whole seller Order is left alone, completed lines keep their `Sale`, and the allocation for its not-yet-fulfilled lines is **not released automatically** by the aggregate cancel. It is released only when the seller cancels those lines (D3.3 shows `RELEASE` for exactly that line). This is a deliberate deferred seller action, not an automatic release. The wording approved for the proof was "after fulfilment has started, each seller Order is handled separately and completed lines are kept"; it did not say whether remaining cancellable lines are cancelled automatically, so that choice is **open for the production policy**, together with who owns the follow-up (seller, operator) and how it is communicated (seller notification, aging alert). The alternative, automatically cancelling only the unfulfilled lines of a partly fulfilled seller Order, was not built or proved here. D2 (moving the allocation point) stays separate and undecided. This page records a test-only proof, not a production stock-cancellation solution.

**D3.3 owner decision (28 Dec 2026): adopt defer-to-seller as the production policy direction.** For a seller Order whose fulfilment has started, completed fulfilment and its `Sale` are preserved, remaining lines are **not** cancelled automatically, and their allocations stay held until the seller explicitly cancels them. If sellers do not act, an operator aging alert is a separately approved follow-up. Automatic release of the unfulfilled lines is not pursued. This records the policy direction only: it does not authorise production implementation, seller notifications, the alert, or any refund or payment operation, and D2 stays separate and undecided. Held stock needs operational monitoring until the alert exists.

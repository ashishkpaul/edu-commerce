# Dispatch zone and enrolment API: plan for approval

**Status:** Plan for owner review (1 January 2027). **Documentation only. No code is authorised by this page.** Coding starts only after the owner approves this plan, as `AGENTS.md` requires for tenancy and provisioning work. The pasted-review suggestions that led to this plan are not owner decisions; the points in section 7 are the ones the owner still has to settle.
**Roadmap slot:** "Operator and seller zone and enrolment API" in the [dispatch roadmap](FULFILMENT-DISPATCH-ROADMAP.md). It is the only un-gated coding slot: it needs no driver contract, no signing decision and no coordinate source.

## 1. What this step is for

Today nothing can switch a zone on or enrol a seller, so dispatch is inert in production (PR C2a). ADR-017 section 8 items 2 and 3 say a seller opts in, a Super Admin lists pilot sellers and enables the zone, and neither alone is enough. This step adds the Admin API that does that, with an audit entry for every change, and nothing else.

It does **not** add: any call to the Driver Platform, any queue or worker (C2b), any Dashboard page (PR E), any coordinate source (Legal gate), any change to checkout, ShippingMethod, prices or tax, or any money.

## 2. The API (Admin API only; no Shop API)

Two new custom permissions, following the `razorpay-commerce` pattern of one seller permission and one platform permission:

| Permission | Holder | Meaning |
|---|---|---|
| `ManageDispatchPlatform` | Super Admin and platform operators | Configure zones, approve, suspend and reinstate sellers, read every Channel's dispatch settings and audit |
| `ManageSellerDispatch` | A seller administrator | Read the own Channel's dispatch standing and opt in |

**Platform operations** (`ManageDispatchPlatform`; the Channel is an explicit argument, because the operator works across seller Channels):
- Queries: `dispatchZones(channelId)`, `dispatchEnrolments(filter, paging)`, `dispatchAuditEntries(channelId, paging)`.
- Mutations: `saveDispatchZone(input)`, `setDispatchZoneEnabled(channelId, zoneCode, enabled, reason)`, `approveDispatchSeller(channelId, reason)`, `suspendDispatchSeller(channelId, reason)`, `reinstateDispatchSeller(channelId, reason)`.

**Seller operations** (`ManageSellerDispatch`; the Channel always comes from the active `RequestContext`, never from client input):
- Query `myDispatchStatus` (standing: none, opted in, approved, active, suspended; enabled zones by code only).
- Mutation `optInToDispatch(reason?)`.

**Rules the resolvers and services enforce** (permissions are checked in the resolver, not only in the Dashboard):
- The `channelId` of a platform operation must belong to a seller Channel. Dispatch may not import `seller-marketplace`, so this goes through a small dependency-free reader in `fulfilment-contracts` (the same seam pattern as `PICKUP_POINT_READER`), implemented by the seller plugin. Unknown or non-seller Channels get one uniform "not found" error.
- Zone input limits: `zoneCode` is lowercase ASCII letters, digits and hyphens, 3 to 64 characters, unique per Channel (it is the value sent as `saa9viZoneId`, which the Driver Platform stores as `saa9viDispatchZoneRef`, DEC-112); `pincodeAllowlist` is 1 to 200 distinct six-digit pincodes; `maxDistanceKm` 1 to 7 (a zone may lower the platform cap, never raise it); `maxDeliveryAttempts` 1 to 3; `acceptanceWindowMinutes` 1 to 30; `maxPinAccuracyM` null or 10 to 1000. Invalid input is refused with a field-level error, never clamped.
- A zone cannot be enabled with an empty allowlist. Disabling is the kill switch: it stops new dispatches in the zone at once and leaves in-flight Fulfillments alone (ADR-017).
- Approve requires that the seller has opted in; suspend is always allowed; reinstate only from suspended. Repeating a change already in force changes and audits nothing (existing behaviour).
- Every mutation writes one `DispatchAuditEntry` in the same transaction (new subject `ZONE`). The `previousValue` and `newValue` columns are 64 characters, so a zone change records a compact summary (for example `off;cap=7;pins=12;h=a3f9c2`, where `h` is a short hash of the sorted pincode list) and the bounded `reason`. No names, phones or addresses. Reason is mandatory for platform mutations.
- Errors use Vendure's `ErrorResult` pattern where the operation can fail for a business reason, and never echo input values.

## 3. Closing the first-write enrolment race

`DispatchEnrolmentService.change()` reads the row, and inserts it when missing. Two concurrent first-time changes for one Channel can both see "missing"; one then fails on `UQ_dispatch_seller_enrolment_channel`. Nothing corrupts, but with an API a seller could see a spurious error.

Fix: inside the transaction, `INSERT ... ON CONFLICT ("channelId") DO NOTHING`, then re-read the row with a pessimistic write lock (`FOR UPDATE`), then apply the rule on the locked row. Same idempotent outcome, one row, and the audit entry is written only by the call that actually changed state.

Required tests (PostgreSQL, skipped without `DISPATCH_TEST_PG_ADMIN_URL`; a skip is not a pass): N parallel first-time `optIn` for one Channel leaves one row and exactly one audit entry; parallel `optIn` and `approve` on an empty Channel leaves both timestamps set and two audit entries; a negative control that removes the lock or the conflict clause must make the test fail. This is done before any resolver calls the service.

## 4. Operational checklist (DEC-112) and RUNBOOK

Saa9vi's zone configuration is authoritative; the Driver Platform's operational zone is defence in depth, and there is no live sync. So changing a zone or pincode has a fixed order, written into the RUNBOOK as part of this step:
1. Change the Saa9vi zone (audited).
2. Apply the same pincodes to the Driver Platform zone whose `saa9viDispatchZoneRef` equals the Saa9vi `zoneCode`. (Widening: Driver Platform first, then Saa9vi; narrowing: Saa9vi first. This avoids a window where Saa9vi sends a pincode the driver side refuses.)
3. Record both changes in the same ticket.

## 5. Tests (AGENTS.md: success and denial for every new operation)

- Unit: input validation (each limit at, below and above), the audit summary format, the state rules.
- e2e (`createMarketplaceE2eConfig`, under both ID strategies): each operation succeeds for the right role; is denied for a seller on a platform operation, for an anonymous user, and for a seller of another Channel; a seller cannot read or change another Channel's settings by passing its id; non-seller Channel refused; every mutation leaves exactly one audit row. Fixtures are made through the Admin API and services, not the database.
- Boundary and architecture specs stay green (dispatch does not import seller-marketplace; no price, tax or shipping writes).
- Eligibility regression: the existing eligibility e2e must now enable its zone and enrol its seller through the new API instead of test tools, which also proves the API feeds the guard end to end.
- Negative controls for the race fix, and for the denial tests (temporarily remove each permission check and see the denial test fail).

## 6. Production effect and risk

Production behaviour is unchanged until an operator enables a zone and approves a seller, and the global dispatch switch stays off until the later approved steps. New tables: none (`DispatchAuditEntry` takes a new `subject` value; the column is free text). No migration is expected; if review finds one is needed it is generated with `npx vendure migrate -g` and not edited. New environment variables: none. The only doc changes are RUNBOOK (checklist, permissions) and the decision register.

Risks and how the plan handles them: cross-Channel leakage (Channel from context for sellers; operator Channel validated; denial tests); audit gaps (same-transaction writes, one test per mutation); operator error on pincodes (mandatory reason, audit hash, the two-step checklist).

## 7. Decisions the owner needs to make before coding

1. **Approve this plan** (or amend it). Nothing is coded until then.
2. **Seller self-service opt-in now or later.** ADR-017 says the seller opts in. Recommended: include `optInToDispatch` now behind `ManageSellerDispatch`, and leave that permission off the default seller role until the pilot starts, so a one-seller pilot is switched on by the operator granting it. The alternative is an operator-only API in this step (the operator records the opt-in with the seller's written request as the reason), which is smaller but records the operator as the actor.
3. **Zone limits above** as the defaults, in particular `maxDeliveryAttempts` 1 to 3 on the Saa9vi side while the Driver Platform accepts 1 to 5, and `acceptanceWindowMinutes` (the Driver Platform uses a fixed 10-minute expiry today, so this setting has no effect until automated dispatch exists).
4. **New reader seam** in `fulfilment-contracts` for "is this a seller Channel", rather than a direct import (recommended, because the boundary spec forbids the import).

Not part of this plan and still gated: C2b, PR D, PR E, the coordinate source, signing and the handover verifier (see the [Security review note](DISPATCH-SECURITY-REVIEW-NOTE.md)).

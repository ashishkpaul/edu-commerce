# ADR-009 — Seller Lifecycle Notifications (Post-Auto-Provision Ops Visibility)

**Status:** Accepted  
**Date:** 4 December 2026  
**Owners:** Product / Operations  
**Releases:** 1.0+  
**Complements:** ADR-008 (auto-provision, no manual review)

---

## Context

ADR-008 removed manual review from onboarding, which retires the `seller-review-required` email handler and `SELLER_REVIEW_RECIPIENTS`. But auto-provisioning means a seller gets a full Channel with no human ever being told. Since suspend/delete is the only abuse control, operations needs to *know* sellers exist to police them. Deleting the notification plumbing entirely would orphan the recently fixed email infrastructure (worker token decryption, delivery logger, footer variables).

In Vendure's EmailPlugin, handlers are pure code configuration — a handler plus a filesystem template — with no database state, so swapping handlers is a config change, not a migration.

---

## Decision

### 1. Repurpose, don't delete

- Retire `seller-review-required.handler.ts` (semantically tied to manual approval, which no longer exists).
- Register a `seller-provisioned.handler.ts` triggered by a new `SellerProvisionedEvent` (emitted at the end of the ADR-008 provisioning transaction).
- Email content: "New seller provisioned: {businessName}, {email}, Channel: {code}, date." No action required from the recipient.
- Reuse the existing template skeleton, footer variables, and delivery logger.

### 2. Rename the environment variable

- `SELLER_REVIEW_RECIPIENTS` → `SELLER_NOTIFICATION_RECIPIENTS` (ops mailing list, not a review queue).
- Update `.env` and the runbook together; remove the old name once Phase 2 lands.

### 3. Post-provision lifecycle emails

- `seller-approved` / `seller-rejected` handlers are replaced by lifecycle emails driven by **admin actions**:
  - **Suspend:** notification to the seller's Administrator (reason, how to appeal/contact).
  - **Reactivate:** notification on re-activation.
  - **Delete:** no seller email (account is gone); admin-side audit record only.
- All lifecycle transitions emit an audited event (actor, timestamp, reason, previous/new state) per ADR-008.

### 4. Dashboard visibility (stopgap → 1.2)

- 1.0: the email is the ops visibility mechanism.
- 1.2 (per ADR-007): add a Dashboard `alerts`/`widgets` extension showing new-seller counts and recent provisioned sellers, replacing the email as the primary signal.

---

## Alternatives considered

- **Delete all review-email code outright:** rejected — orphans fixed email infrastructure and removes all ops visibility of new sellers.
- **Keep the review handler dormant:** rejected — misleading naming and dead templates invite confusion.
- **Digest instead of per-event email:** deferred — single marketplace launch volume is low; revisit if noise grows.
- **Dashboard-only notification:** rejected for 1.0 — the React Dashboard operational widgets are 1.2 scope.

---

## Consequences

- `SellerProvisionedEvent` becomes part of the SellerMarketplacePlugin's public event contract.
- Admin email volume is one message per provisioned seller (low at launch).
- Phone OTP code paths remain deferred/commented (ADR-008), untouched by this ADR.

---

## Validation

- E2E: provisioning emits exactly one `SellerProvisionedEvent` and one notification email (idempotent on retry).
- E2E: suspend/reactivate emails reach the seller Administrator; delete produces no email, only audit.
- Verify `SELLER_NOTIFICATION_RECIPIENTS` present in production env before launch; old variable removed.

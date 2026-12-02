# ADR-DRAFT-002 — Native Seller Provisioning, Verification and Activation

- **Status:** Accepted direction; seller verification policy and legal requirements remain open gates.
- **Date:** 2 December 2026.
- **Decision owners:** Product / Operations / Security.
- **Affected releases:** 1.0 and later.

## Context

Saa9vi allows free seller registration. Seller registration must create the native Vendure seller/channel/admin primitives and must not grant selling or BBB access before contact verification and any applicable review. A separate TenantPlugin is not required, but public self-registration still needs a transactional provisioning workflow.

The Avendure seller-verification plugin is a behavior reference only. It targets an older Vendure 2.1.x-era stack and uses legacy Admin UI patterns. Its approach of mutating broad Role permission arrays should not be copied.

## Decision

1. If public self-registration is enabled, adapt Vendure's multi-vendor registration pattern to create in one transaction:
   - native Seller;
   - seller Channel associated with the Seller;
   - Channel-scoped seller-owner Role with least-privilege permissions;
   - first Administrator assigned to that Role;
   - seller lifecycle/verification state and audit record.
2. Do not create `Tenant`, `tenantId`, tenant membership or a separate seller identity system.
3. Do not provision physical `ShippingMethod` or `StockLocation` merely because the Vendure example does so. Add them only if an actual service fulfillment workflow requires them.
4. Use a seller lifecycle such as:

```text
PENDING_CONTACT_VERIFICATION
  -> CONTACT_VERIFIED
  -> PENDING_REVIEW (when required)
  -> ACTIVE

Additional outcomes: SUSPENDED, REJECTED
```

5. Keep business approval separate from integration/payment readiness. Track distinct states such as `testIntegrationVerified`, `liveCredentialsConfigured` and `livePaymentsEnabled`.
6. Enforce seller status server-side for product creation/publication, prepaid PaymentMethod eligibility, postpaid enquiry creation and BBB preview/meeting operations.
7. Use stable Roles and centralized policy checks. Do not dynamically add/remove broad catalog permissions to simulate seller verification.
8. Restrict activate/suspend/reject actions to explicit portal permissions and preserve an audit trail of actor, timestamp, reason and previous/new state.
9. Protect registration, email verification and phone OTP with expiry, hashed tokens, attempt limits, resend cooldown, rate limiting and duplicate-account controls.
10. `HardenPlugin` is a GraphQL hardening control, not a substitute for per-IP/per-identifier mutation rate limiting.

## Alternatives considered

- **TenantPlugin:** rejected; native Seller and Channel are sufficient for tenancy.
- **Role mutation to disable seller:** rejected; broad or stale permissions may remain and authorization becomes hard to reason about.
- **Assume test webhook means live seller approval:** rejected; test mode does not prove live account activation/KYC.
- **Staff-only provisioning forever:** not required by this ADR; public self-registration may be enabled subject to verification controls.

## Consequences

- Registration/provisioning code is a marketplace workflow over native Vendure entities, not a new tenancy plugin.
- Seller activation and payment capability are separate checks.
- Seller lifecycle changes become auditable and testable.
- Operational owners must decide whether postpaid-only sellers require manual review before first publication.

## Open gates

- Public self-registration at first public launch or staff-created sellers only.
- Exact email/phone verification policy and fraud limits.
- Whether business/manual review is required for all sellers or only certain seller/payment categories.
- GST/PAN and other business verification requirements require finance/legal policy; do not infer them from the technical plugin references.

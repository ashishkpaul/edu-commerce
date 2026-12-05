# ADR-008 — Seller Onboarding: Verify-then-Provision, Email OTP, Auto-Provision

**Status:** Accepted  
**Date:** 4 December 2026  
**Owners:** Product / Architecture  
**Releases:** 1.0+  
**Amends:** ADR-001 (plugin ownership), ADR-002 (free onboarding)  
**Complemented by:** ADR-009 (seller lifecycle notifications)  
**Supersedes:** The provision-first ordering inherited from the Vendure multi-vendor example

---

## Context

The initial implementation (and the Vendure multi-vendor example) provisions Seller, Channel, Role, Administrator, ShippingMethod and StockLocation immediately on registration, then asks the seller to verify. This means every junk or abandoned registration creates a real Channel and an Administrator account — garbage to clean up, quota to consume, and a security surface before any identity was proven.

Vendure's own customer flow does it the other way around: a customer registers, a verification token is issued (hashed via `VerificationTokenStrategy`), and only after `verifyCustomerEmail` succeeds does the account become usable. That is the pattern Saa9vi adopts for sellers.

---

## Decision

### 1. Verify-then-provision

No Seller, Channel, Role, Administrator, ShippingMethod or StockLocation is created until the applicant's email is verified.

1. Seller submits an application form on the storefront (Shop API).
2. A `SellerApplication` record is created with: businessName, email, phone (stored, not verified), hashed email-OTP, status `PENDING_OTP`.
3. Email OTP is sent via the EmailPlugin job queue (worker decrypts token; link carries raw token).
4. Seller enters the OTP → `EMAIL_VERIFIED`.
5. Auto-provisioning runs in one transaction and the application becomes `PROVISIONED`.

```
PENDING_OTP → EMAIL_VERIFIED → PROVISIONED
                    ↘ EXPIRED
                    ↘ REJECTED (admin action)
```

### 2. Email OTP only

- Verification is email-OTP (6-digit code, hashed, expiring, attempt-limited, resend-cooldown, rate-limited per IP and per email).
- Follows the Vendure verification pattern: token hashed server-side, raw value only in the email payload, verification compares hashes.
- **Phone OTP is deferred** (code commented out). The phone number is collected for contact but is not a verification gate in Release 1.0. Revisit in a later release.

### 3. Auto-provision (no manual review)

- On email verification, provisioning happens automatically. No `PENDING_REVIEW` state in the onboarding flow.
- Trust comes from: verified email + disposable-domain blocklist + rate limits + (later) abuse signals. No consumer-provider email allowlist — sellers are businesses whose custom-domain addresses are the most legitimate registrations; disposable addresses (mailinator, tempmail, etc.) are rejected at `startSellerApplication` via a maintained blocklist.

### 4. Post-provision lifecycle and admin controls

- After provisioning, the seller lifecycle continues as before: `ACTIVE`, `SUSPENDED`, `REJECTED`.
- The **superadmin dashboard** must expose per-seller actions:
  - **Suspend** — sets Channel/seller to `SUSPENDED` (blocks listings, payments, BBB).
  - **Delete** — removes or soft-deletes the seller Channel, its Administrator, Role, ShippingMethod, StockLocation and dependent data, with confirmation and audit trail.
- Suspended sellers can be re-activated by admin action.
- No payment is involved in onboarding (consistent with ADR-002).

### 5. What provisioning creates (per Vendure multi-vendor pattern)

On `EMAIL_VERIFIED`, in one transaction:

1. `Seller`
2. `Channel` (token, defaultLanguage, currency) tied to the Seller
3. Channel-scoped seller-owner `Role` (least privilege)
4. `Administrator` + credentials for the seller
5. `ShippingMethod` for the seller Channel (kept: required for order fulfillment flows)
6. `StockLocation` for the seller Channel (kept: required for stock/availability queries)
7. Update `SellerApplication` → `PROVISIONED`, link to the created entities

ShippingMethod and StockLocation are retained — the multi-vendor reference implementation creates both, and Vendure's fulfillment/inventory paths expect them.

---

## Alternatives considered

- **Provision first, verify later (Vendure example default):** rejected — creates unverified Channels and Administrators; cleanup burden and abuse surface.
- **Manual admin review before provisioning:** rejected — adds friction; review happens post-provision via suspend/reject if abuse appears.
- **Phone OTP as second factor at onboarding:** deferred — delivery not yet reliable; revisit later.
- **Keycloak/OIDC for seller verification:** rejected — external IdP solves staff SSO, not open public onboarding; native email OTP is sufficient.
- **Allowlist of consumer email providers (Google/Microsoft/Yahoo) for registration:** rejected — blocks legitimate business custom-domain emails (the primary seller persona) while disposable consumer accounts are trivially created; abuse is addressed by a disposable-domain blocklist instead.
- **SSO login (Google/Microsoft) for the seller dashboard:** deferred — Vendure's `ExternalAuthenticationService`/OAuth patterns target Shop API customer flows; Administrator login is native, and an Admin API SSO strategy adds identity-mapping complexity at provisioning time for marginal benefit. Revisit if sellers request it.

---

## Consequences

- The SellerMarketplacePlugin gains a `SellerApplication` entity and its mutations (`startSellerApplication`, `verifySellerApplicationOtp`, status query) on the Shop API, rate-limited.
- The `/verify-email` token page is replaced by an OTP entry form (token link kept as fallback).
- Unverified applications expire and are purged by a scheduled job — they never create Vendure entities.
- Admin dashboard needs seller suspend/delete with audit logging.
- `SellerProvisioningService` is reused, minus the provision-first ordering.
- The review email handler and `SELLER_REVIEW_RECIPIENTS` are retired and replaced by the ADR-009 provisioning notification (`SELLER_NOTIFICATION_RECIPIENTS`); suspend/reactivate lifecycle emails are driven by admin actions, not a review queue.

---

## Validation

- E2E: application → OTP email → verify → all six entities exist in one transaction.
- E2E: expired OTP attempts, wrong-code attempts, resend cooldown, rate limits.
- E2E: admin suspend/delete actions and their effects on seller Channel APIs.
- Test that no Seller/Channel/Administrator exists while status is `PENDING_OTP`.

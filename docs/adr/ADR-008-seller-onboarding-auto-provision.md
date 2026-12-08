# ADR-008 — Seller Onboarding: Verify-then-Provision, Email OTP, Auto-Provision

**Status:** Accepted  
**Date:** 4 December 2026  
**Owners:** Product / Architecture  
**Releases:** 1.0+  
**Amends:** ADR-001 (plugin ownership), ADR-002 (free onboarding)  
**Amended 7 December 2026:** category selection and taxonomy assignment (ADR-012, proposed); suspend/delete wording aligned with the code  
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

1. Seller submits an application form on the storefront (Shop API — `businessName`, `emailAddress`, optional `phone`, `captchaToken`; **no password** collected at step 1 to eliminate pre-hijack).
2. A `SellerApplication` record is created/refreshed with `businessName`, `email` (partial unique active index `UQ_seller_application_active_email`), `phone` (stored, not verified), `passwordHash: null`, an opaque 256-bit `publicToken` (HMAC-SHA256 hashed in `publicTokenHash`), HMAC-hashed 6-digit OTP, and status `PENDING_OTP`.
3. Email OTP is published encrypted (`AES-256-GCM` in `SellerApplicationOtpEvent`) via the EmailPlugin job queue; the worker decrypts it only when rendering the outgoing email.
4. Seller enters the 6-digit OTP together with their chosen dashboard password (`verifySellerApplicationOtp(code, publicToken, password)`), validated server-side via `DefaultPasswordValidationStrategy`. Failed attempts (`max 5`) and burns persist outside outer transaction rollback via `rawConnection.transaction`.
5. Server atomically claims `PENDING_OTP → PROVISIONING`, then auto-provisioning runs inside ONE `withTransaction` creating Seller (`ACTIVE`, `emailVerified: true`, `phoneVerified: false`), Channel, least-privilege Role, Administrator, ShippingMethod, StockLocation, Audit, and transitions to `PROVISIONED` (or `PROVISIONING_FAILED` on catch after full rollback).

```
PENDING_OTP ──correct OTP──► PROVISIONING ──single tx──► PROVISIONED
     │                             │
     │                             └──error/rollback──► PROVISIONING_FAILED (re-application allowed)
     ├──expired (TTL / hourly job)──► EXPIRED
     └──admin action────────────────► REJECTED
```
> **Note:** `SellerApplicationStatus.EMAIL_VERIFIED` exists in the enum and the legacy verification flow, but it is **not transitioned to** by the Phase 2 onboarding flow — verification proceeds directly from `PENDING_OTP` to `PROVISIONING` on successful OTP claim. It is reserved for future use.

### 2. Email OTP only

- Verification is email-OTP (6-digit code via `crypto.randomInt`, HMAC-SHA256 hashed, 10-min TTL, max 5 wrong attempts persisted across error throws, 60s resend cooldown, separate per-IP / per-email / per-`publicTokenHash` rate limits).
- Follows the Vendure verification pattern: tokens/OTPs HMAC-hashed server-side, `AES-256-GCM` encrypted in job event payloads, decrypted only in the email worker.
- **Phone OTP is deferred** (`requirePhoneVerification` defaults to `false` across `SellerReadinessPolicy` and `SellerVerificationService`). The phone number is collected for contact only and does not block activation, listing publication, postpaid enquiries, or admin reactivation in Release 1.0. Revisit in a later release.

### 3. Auto-provision (no manual review)

- On email verification, provisioning happens automatically. No `PENDING_REVIEW` state in the onboarding flow.
- Trust model is layered (DEC-024/027/028):
  - **Edge:** Cloudflare WAF + per-route rate limiting in front of `core.saa9vi.com` (OWASP managed ruleset on the Shop API path; tight limits on onboarding mutations). Oracle Cloud WAF is the alternative only if Cloudflare is dropped.
  - **Application, registration:** Google reCAPTCHA v3 token required on `startSellerApplication` (and later abuse-prone public mutations); verified **server-side** against `siteverify` with a minimum-score threshold (configurable, default ~0.5, tuned by observed traffic). The token is an input field verified inside the mutation — never a standalone public "verify" mutation, which an attacker could satisfy themselves.
  - **Application, email:** disposable-email-domain blocklist (custom domains allowed; no consumer-provider allowlist — business custom domains are the most legitimate registrations).
  - **Application, OTP:** expiry, attempt limits, resend cooldown, per-IP and per-email rate limits.
  - **Post-provision:** admin suspend/delete as the abuse backstop (ADR-008 §4), seller-provisioned ops notification (ADR-009).

### 4. Post-provision lifecycle and admin controls

- After provisioning, the seller lifecycle continues as before: `ACTIVE`, `SUSPENDED`, `REJECTED`. These values live in the **custom** field `Seller.customFields.status`; Vendure itself has no seller state machine.
- The **superadmin dashboard** must expose per-seller actions:
  - **Suspend** — sets `Seller.customFields.status = SUSPENDED` with a mandatory reason and a `SellerLifecycleAudit` row. *Implemented behaviour (verified 7 Dec 2026):* the status change and audit only; listings and payment entry are blocked because `SellerReadinessPolicy` / `singleSellerOrderProcess` read the status. It does **not** yet revoke Administrator sessions, disable the seller Role or block Admin API logins as ADR-001 §2 requires — tracked as a hardening gap.
  - **Delete** — *Not implemented.* Target: removes or soft-deletes the seller Channel, its Administrator, Role, ShippingMethod, StockLocation and dependent data, with confirmation and audit trail.
- Suspended sellers can be re-activated by admin action.
- No payment is involved in onboarding (consistent with ADR-002).

### 5. What provisioning creates (per Vendure multi-vendor pattern)

On claiming `PENDING_OTP → PROVISIONING`, in one atomic `withTransaction(superAdminCtx, ...)`:

1. `Seller` (`status: ACTIVE`, `emailVerified: true`, `phoneVerified: false`)
2. `Channel` (token, defaultLanguage, currency) tied to the Seller
3. Channel-scoped seller-owner `Role` (`SELLER_OWNER_BASE_PERMISSIONS`: CRUD on own products, assets, orders, shipping methods and seller enquiries; read on shipping/payment/stock/tax/zone/country; currently also the `*Catalog` umbrella and Collection/Facet write permissions, which **ADR-012 §6 removes before taxonomy assignment**; excludes `CreatePaymentMethod`/`UpdatePaymentMethod`/`DeletePaymentMethod` and all portal-only permissions such as `SuperAdmin`, channel CRUD, administrator CRUD, seller verification management, and postpaid dispute review)
4. `Administrator` + native password hash via `AdministratorService.create(..., { password: rawPassword })`
5. `ShippingMethod` for the seller Channel (kept: required for order fulfillment flows)
6. `StockLocation` for the seller Channel (kept: required for stock/availability queries)
7. *(Proposed, ADR-012)* Assign the selected seller categories' Facets (with their values) and Collections (ancestors first) to the Channel; store `categoryCodes` on the Seller
8. `SellerLifecycleAudit` entry (includes the assigned Facet/Collection IDs once step 7 lands)
9. Update `SellerApplication` → `PROVISIONED`, link `provisionedChannelId`
10. *(Proposed, ADR-013; outside the transaction)* Activate the seller's platform storefront host entry (host → Channel allow-list). Operators add the entry in Stage 0; other server instances may report the new Channel as "not found" for up to `channelCacheTtl` (30 s), so activation waits or retries
*(Target addition once `BigBlueButtonPlugin` is built: free trial room for the seller Channel — 45 min/day, `record=false`, per ADR-005.)*

ShippingMethod and StockLocation are retained — the multi-vendor reference implementation creates both, and Vendure's fulfillment/inventory paths expect them.

Notes verified against the code: the ShippingMethod is created in the default-Channel context and then assigned to the seller Channel, so it is visible in **both** (Vendure cannot remove entities from the default Channel); its calculator is `default-shipping-calculator` with `rate: 0`; the fulfillment handler is `mixed-goods-services` only if `MixedFulfillmentPlugin` is registered (it is not today), otherwise `manual-fulfillment`; the Channel is created with `trackInventory: false`. ADR-011 builds on these facts for physical goods.

---

## Alternatives considered

- **Provision first, verify later (Vendure example default):** rejected — creates unverified Channels and Administrators; cleanup burden and abuse surface.
- **Manual admin review before provisioning:** rejected — adds friction; review happens post-provision via suspend/reject if abuse appears.
- **Phone OTP as second factor at onboarding:** deferred — delivery not yet reliable; revisit later.
- **Keycloak/OIDC for seller verification:** rejected — external IdP solves staff SSO, not open public onboarding; native email OTP is sufficient.
- **Allowlist of consumer email providers (Google/Microsoft/Yahoo) for registration:** rejected — blocks legitimate business custom-domain emails (the primary seller persona) while disposable consumer accounts are trivially created; abuse is addressed by a disposable-domain blocklist instead.
- **SSO login (Google/Microsoft) for the seller dashboard:** implemented as a **login method only** (ADR-010), superseding the original deferral. Rationale: the seller dashboard has no "Forgot Password" flow for Administrators, so social login is also the seller's practical account-recovery path; once email-OTP verification and auto-provisioning complete, the seller can sign in via their reputable-provider account. SSO is never a registration or verification path (see ADR-008 §1–2).
- **reCAPTCHA exposed as a standalone public verify mutation (reference pattern):** rejected — an attacker can obtain and verify their own token; the token must be a required input on `startSellerApplication` and verified server-side as a precondition of that mutation.

---

## Consequences

- The `SellerMarketplacePlugin` implements `SellerApplication`, `startSellerApplication`, `verifySellerApplicationOtp`, `resendSellerApplicationOtp`, and `sellerApplicationStatus` on the Shop API, authenticated via opaque `publicToken` (`httpOnly` storefront cookie).
- Legacy `registerMarketplaceSeller` and `verifySellerEmailToken` remain disabled by default (`enableLegacySellerRegistration: false`); `enableSellerApplications` provides an operational kill switch.
- Storefront `/[locale]/become-a-seller` → `/[locale]/verify-otp` → `/[locale]/seller-welcome` implement the OTP + delayed-password flow.
- `applicationExpiryScheduledTask` (hourly cron) expires timed-out `PENDING_OTP` rows and purges `EXPIRED`/`REJECTED` rows older than `applicationRetentionDays` (30d default) — they never create Vendure entities.
- `SellerProvisioningService.provisionFromApplication` handles atomic verify-then-provision orchestration.
- Ops notification runs via `SellerProvisionedHandler` (`SELLER_NOTIFICATION_RECIPIENTS`) per ADR-009; the legacy `SellerReviewRequiredHandler` remains scheduled for final removal once legacy cleanup finishes.

---

## Validation & Current Status (Updated 6 Dec 2026)

- **Implemented & verified (automated Vitest tests + live smoke checks).** A static count on 7 Dec 2026 finds 38 `it(`/`test(` declarations in 10 spec files under `apps/server/src`; excluding the optional PostgreSQL `otp-concurrency.integration.spec.ts` (2 tests) that is the `36` tests across 9 files quoted in the e2e guide. The count was not re-executed in this documentation pass — run the command in `testing/seller-verification-e2e.md` and record the result as release evidence (ARCH-020):
  - Pre-hijack prevention (`passwordHash: null` on start, metadata overwrite + `publicToken` rotation on reuse, password set & policy-checked at OTP verify).
  - Persistent OTP lockout (`5` failed attempts persisted via `rawConnection.transaction`), `10`-min TTL, `60s` resend cooldown, encrypted OTP event payload (`AES-256-GCM`).
  - Anti-IDOR session check (`sellerApplicationStatus(publicToken: "1")` returns `null`), legacy mutation lock (`FORBIDDEN`), and atomic rollback (`PROVISIONING_FAILED`) verified in `seller-application-hardening.spec.ts`.
  - reCAPTCHA v3 server-side POST verification (`action === 'seller_register'`, timeout, configurable threshold & hostname allowlist).
- **Remaining:** `BigBlueButtonPlugin` free trial room creation inside `provisionFromApplication`, superadmin `deleteSeller` UI/cascade action, suspension session/Role revocation, ADR-012 category assignment step, and automated reCAPTCHA live-key staging E2E.

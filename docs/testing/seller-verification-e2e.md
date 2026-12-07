# Seller Onboarding & Hardening — Verification Guide

**Updated:** 7 December 2026 (category checks added)  
**Status:** Phase 2 ADR-008 OTP onboarding & security hardening **IMPLEMENTED & PASSING** (`36/36` automated Vitest tests across 9 files + live endpoint verification).  
*(Note: The Phase 1 legacy path tested on 5 Dec 2026 — `registerMarketplaceSeller` and `verifySellerEmailToken` — is now disabled by default via `enableLegacySellerRegistration: false`, and the Phase 1 phone-verification deadlock noted below was resolved by setting `requirePhoneVerification: false` by default per ADR-008.)*

---

## Automated Test Suite (Vitest — SQLite / Unit & Security)

Run from workspace root (excludes `otp-concurrency.integration.spec.ts`, which targets an optional local PostgreSQL instance):

```bash
npm --workspace=apps/server exec -- vitest run --exclude '**/otp-concurrency.integration.spec.ts'
```

Coverage includes (`apps/server/src/plugins/seller-marketplace/test/security/seller-application-hardening.spec.ts` and `test/unit/seller-readiness.policy.spec.ts`):
- Pre-hijack prevention (`startSellerApplication` collects no password; re-applying rotates `publicToken` and updates applicant metadata)
- Persistent OTP brute-force lockout (`5` wrong OTP attempts persisted via `rawConnection.transaction`, `otpHash` cleared on 5th miss)
- Session authorization (`publicToken` required; guessed numeric `applicationId` rejected / returns `null`)
- Atomic provisioning rollback & `PROVISIONING_FAILED` transition + `UQ_seller_application_active_email` partial unique index
- Server-side password complexity validation on `verifySellerApplicationOtp`
- Optional phone verification (`requirePhoneVerification: false` allows auto-provisioned sellers to publish/accept postpaid enquiries and reactivate)
- Legacy registration lock (`registerMarketplaceSeller` & `verifySellerEmailToken` reject with `FORBIDDEN`) + `enableSellerApplications` kill switch
- Seller owner permission least privilege (`ReadTaxCategory`, `ReadZone`, `ReadCountry` included; `CreatePaymentMethod`/`UpdatePaymentMethod` excluded)
- AES-256-GCM OTP encryption in `SellerApplicationOtpEvent` payloads

---

## Phase 2 Live Smoke Test (Dev Server)

When running `npm run dev` (Storefront `:3000`, Vendure internal `:3002` with local SQLite `vendure.sqlite` and default channel token `dz9zzxfkxn2ejnim09do`):

### 1. Confirm storefront routes and security headers
```bash
for p in /en /en/become-a-seller /en/verify-otp /en/seller-welcome; do
  echo "$p -> $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000$p)"
done
# All return 200 with X-Content-Type-Options: nosniff, Referrer-Policy, Permissions-Policy
```

### 2. Confirm legacy registration is blocked
```bash
curl -s http://127.0.0.1:3000/shop-api \
  -H 'Content-Type: application/json' \
  -H 'vendure-token: dz9zzxfkxn2ejnim09do' \
  -d '{"query":"mutation { registerMarketplaceSeller(input: { businessName: \"Test\", firstName: \"A\", lastName: \"B\", emailAddress: \"legacy@example.com\", contactPhone: \"+919999999999\", password: \"StrongPass9\" }) { sellerId } }"}'
# Expected: GraphQL FORBIDDEN error
```

### 3. Start seller application (step 1 — no password)
```bash
curl -s http://127.0.0.1:3000/shop-api \
  -H 'Content-Type: application/json' \
  -H 'vendure-token: dz9zzxfkxn2ejnim09do' \
  -d '{"query":"mutation { startSellerApplication(input: { businessName: \"Live Smoke School\", emailAddress: \"smoke@example.com\", captchaToken: \"dev-bypass\" }) { applicationId publicToken status otpExpiresAt } }"}'
# Expected: status = PENDING_OTP, publicToken returned (64-char hex), otpExpiresAt ~10 min out
```

### 4. Verify session isolation (anti-IDOR)
```bash
curl -s http://127.0.0.1:3000/shop-api \
  -H 'Content-Type: application/json' \
  -H 'vendure-token: dz9zzxfkxn2ejnim09do' \
  -d '{"query":"{ sellerApplicationStatus(publicToken: \"1\") { applicationId status } }"}'
# Expected: { "data": { "sellerApplicationStatus": null } }
```

### 5. Verify OTP & auto-provision (step 2 — sets dashboard password)
Read the dev OTP from server logs (`[DEV ONLY] Application <id> OTP: <6-digits>`) or `/mailbox`, then call:
```bash
curl -s http://127.0.0.1:3000/shop-api \
  -H 'Content-Type: application/json' \
  -H 'vendure-token: dz9zzxfkxn2ejnim09do' \
  -d '{"query":"mutation { verifySellerApplicationOtp(code: \"<6-DIGITS>\", publicToken: \"<PUBLIC_TOKEN>\", password: \"StrongPass9\") { applicationId status provisionedChannelCode } }"}'
# Expected: status = PROVISIONED, provisionedChannelCode = live-smoke-school
```

---

## Category assignment checks *(Proposed — ADR-012; run once implemented)*

1. `sellerCategories` (Shop API) lists only active categories and exposes no Collection/Facet IDs.
2. `startSellerApplication` with an unknown, inactive, duplicate or over-limit `categoryCodes` → `UserInputError`.
3. Re-apply while `PENDING_OTP` with different codes → stored codes are overwritten.
4. After `verifySellerApplicationOtp`: in the seller Channel, `facets` returns the category Facets with all values and `collections` returns the Collections (ancestors included); the same entities are still in the default Channel.
5. Rollback: temporarily deactivate a linked master Collection in a test DB → provisioning fails → status `PROVISIONING_FAILED`; no Seller/Channel/Role/Administrator remains.
6. Add a FacetValue to an assigned Facet → absent in the seller Channel until `syncChannel` (or the nightly reconcile) runs.
7. Seller Administrator: `createFacet`, `updateFacet`, `createCollection`, `updateCollection` → Forbidden; creating/editing own Product and attaching an assigned FacetValue → allowed; attaching a FacetValue not in the seller Channel → rejected (verify actual behaviour).
8. Listing policy: a seller whose categories allow only services cannot publish a `PHYSICAL_GOODS` listing.

---

## Historical Archive — Phase 1 Manual Test Log (5 Dec 2026)

*Retained for traceability. The Phase 1 flow below (`registerMarketplaceSeller` / `verifySellerEmailToken`) is now gated off in default configuration (`enableLegacySellerRegistration: false`) and superseded by Phase 2 above.*

- **5 Dec 2026 SES verification run (legacy endpoint):** confirmed DKIM/SPF/DMARC pass on `ap-south-1` SES (`noreply@saa9vi.com`), worker-side token decryption, branded email templates, and token reuse rejection.
- **Resolved Phase 1 blocker:** `SellerVerificationService.applyVerificationProgress()` and `approveSeller()` / `reactivateSeller()` previously deadlocked at `CONTACT_VERIFIED` while phone OTP was deferred. Resolved by introducing `requirePhoneVerification` (`false` by default in `SellerMarketplaceOptions`) and migrating public onboarding to ADR-008 email-OTP auto-provisioning (`PROVISIONED` → Seller `ACTIVE` with `emailVerified: true, phoneVerified: false`).

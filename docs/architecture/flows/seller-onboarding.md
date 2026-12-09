# Seller Onboarding Flow

**ADR-008** · Verify-then-provision · Email OTP only · Auto-provision · Hardened (6 Dec 2026) · Amended 7 Dec 2026 with the proposed category step (**ADR-012**; items marked *(Proposed)* are not implemented)

Reference patterns from Vendure docs:
- Customer verification: register, then verify with a token before the account is usable (Vendure stores the token as generated; the HMAC hashing and AES-256-GCM payload encryption used here are Saa9vi hardening, not Vendure behaviour) — see <https://docs.vendure.io/current/core/core-concepts/customers/>
- Multi-vendor provisioning: Seller → Channel → Role → Administrator (+ ShippingMethod, StockLocation) — see <https://docs.vendure.io/current/framework/how-to/multi-vendor-marketplaces/>

---

## Sequence

```
Seller (storefront)          Shop API / SellerMarketplacePlugin        Email worker (JobQueue)
      │                              │                                        │
      │  1. start application         │                                        │
      │     (businessName, email,     │  rate-limit (IP & email buckets)       │
      │      phone?, categoryCodes*,  │  *(Proposed)* validate categoryCodes   │
      │      captchaToken)            │  against active SellerCategory rows    │
      │                               │  verify reCAPTCHA v3 (POST + action)   │
      │     [NO password collected]   │  reject disposable email domain        │
      │ ────────────────────────────► │  create/refresh SellerApplication      │
      │                              │  status=PENDING_OTP, passwordHash=null  │
      │                              │  rotate 256-bit publicToken (HMAC hash) │
      │                              │  generate & HMAC-hash 6-digit OTP       │
      │                              │  publish encrypted OTP event ─────────► │
      │  storefront sets httpOnly     │                                        │  decrypt OTP (AES-256-GCM)
      │  cookie (publicToken)         │                                        │  send OTP email
      │                              │                                        │
      │  2. verify OTP + set password │                                        │
      │     (code, publicToken,       │  rate-limit (IP & tokenHash buckets)   │
      │      password)                │  validate password policy (min 8 + αnum) │
      │ ────────────────────────────► │  rawConnection tx: check TTL/attempts  │
      │                              │   (increment attempts; burn on 5th miss)│
      │                              │  atomic claim: PENDING_OTP→PROVISIONING │
      │                              │  ┌─ ONE withTransaction(superAdminCtx) ─┐ │
      │                              │  │ 1. Seller (ACTIVE, emailVerified)    │ │
      │                              │  │ 2. Channel (token, currency)         │ │
      │                              │  │ 3. seller-owner Role (least priv)    │ │
      │                              │  │ 4. Administrator (native pwd hash)   │ │
      │                              │  │ 5. ShippingMethod                    │ │
      │                              │  │ 6. StockLocation                     │ │
      │                              │  │ 6b.*(Proposed)* assign category      │ │
      │                              │  │    Facets + Collections to Channel   │ │
      │                              │  │ 7. SellerLifecycleAudit              │ │
      │                              │  └─ status=PROVISIONED ─────────────────┘ │
      │                              │  (catch -> rawConnection PROVISIONING_FAILED)
      │  3. login at dashboard        │                                        │
      │ ── Admin API (native auth) ──► │                                        │
```

*(Note: Free trial BBB room provisioning at activation time will join the provisioning transaction once `BigBlueButtonPlugin` lands.)*

---

## States

```
PENDING_OTP ──correct OTP──► PROVISIONING ──single tx──► PROVISIONED
     │                             │
     │                             └──error/rollback──► PROVISIONING_FAILED (re-application allowed)
     ├──expired (TTL / hourly job)──► EXPIRED
     └──admin action────────────────► REJECTED
```

*(Post-provision `Seller.customFields.status` lifecycle managed from superadmin dashboard: `ACTIVE / SUSPENDED / REJECTED` with audit trail. `requirePhoneVerification` defaults to `false` per ADR-008 so email-verified sellers are active and can be suspended and reactivated without phone verification. Database partial unique index `UQ_seller_application_active_email` enforces at most one active application per email across `PENDING_OTP`, `EMAIL_VERIFIED`, `PROVISIONING`, `PROVISIONED`.)*

---

## Security & OTP Controls

| Control | Implementation (`SellerApplicationService` / `SellerProvisioningService`) |
|---|---|
| Edge WAF | Cloudflare WAF (OWASP managed ruleset) + edge rate limiting on Shop API routes |
| Legacy endpoint gate | `registerMarketplaceSeller` and `verifySellerEmailToken` disabled by default (`enableLegacySellerRegistration: false`) |
| Kill switch | `enableSellerApplications` (`false` immediately blocks `start`, `verify`, `resend`) |
| Pre-hijack prevention | Password is NOT accepted on `startSellerApplication`; reusing an unverified `PENDING_OTP` / `PROVISIONING_FAILED` row overwrites `businessName`/`phone`, clears `passwordHash`, and rotates `publicToken` |
| Session token (anti-IDOR) | Opaque 256-bit `publicToken` stored HMAC-SHA256 hashed (`publicTokenHash`) on server and kept in an `httpOnly`, `SameSite=Lax` storefront cookie (`saa9vi_seller_app_token`); sequential `applicationId`s cannot authenticate operations |
| reCAPTCHA v3 | Verified server-side via POST form body to Google `siteverify` (`5s` timeout), checks `success`, `action === 'seller_register'`, optional `RECAPTCHA_ALLOWED_HOSTNAMES`, `remoteip`, and configurable `recaptchaMinScore` (`0.5` default) |
| Storage | OTPs and session tokens stored as scoped HMAC-SHA256 hashes (`OTP_HMAC_SECRET || COOKIE_SECRET`) and compared in constant time |
| Email payload encryption | `SellerApplicationOtpEvent` carries `encryptedOtp` (AES-256-GCM via `EMAIL_TOKEN_ENCRYPTION_KEY`); worker decrypts in `SellerApplicationOtpHandler.loadData()` |
| Expiry & attempt lockout | `10` min OTP TTL (`otpTtlMinutes`); max `5` wrong attempts; failed increments and OTP burn (`otpHash = null`) run in `rawConnection.transaction` so thrown `UserInputError`s never roll back the counter |
| Resend & rate limits | `60s` cooldown (`otpResendCooldownSeconds`); separate per-IP, per-email, and per-`publicTokenHash` rate-limit buckets; login brute-force monitoring via `LoginAttemptSecuritySubscriber` |
| Password policy | Enforced server-side via `DefaultPasswordValidationStrategy` (`minLength: 8`, `maxLength: 72`, letter + digit); raw password passed directly to `AdministratorService.create()` inside provisioning tx |
| Disposable domains | Applications from known temporary email domains rejected at `startSellerApplication` |
| Cleanup | `applicationExpiryScheduledTask` runs hourly (`30 * * * *`) to expire timed-out `PENDING_OTP` rows and purge `EXPIRED`/`REJECTED` rows past retention (`30` days default) |

---

## API surface (Shop API, public)

| Mutation / Query | Purpose |
|---|---|
| `startSellerApplication(input: StartSellerApplicationInput!)` | Takes `{ businessName, emailAddress, phone?, captchaToken }` (*Proposed:* plus `categoryCodes: [String!]!`, 1..`maxSellerCategories`); validates captcha/domain, creates/refreshes application, sends OTP email, returns `{ applicationId, publicToken, status, otpExpiresAt }` |
| `verifySellerApplicationOtp(code, publicToken, password)` | Validates password policy & OTP, atomically claims application, provisions Seller/Channel/Role/Admin + ShippingMethod + StockLocation, returns `{ applicationId, status: PROVISIONED, provisionedChannelCode }` |
| `resendSellerApplicationOtp(publicToken)` | Enforces 60s cooldown, rotates OTP & sends fresh email |
| `sellerApplicationStatus(publicToken)` | Returns sanitized application status (`null` if token invalid or not found) |
| `sellerCategories` *(Proposed, ADR-012)* | Public list of active categories (`code`, `name`, `description`) for the registration form. Never returns Collection/Facet IDs |

Legacy mutations (`registerMarketplaceSeller`, `verifySellerEmailToken`) remain in schema only when `enableLegacySellerRegistration: true` and reject with `FORBIDDEN` by default.

---

## Storefront pages (Implemented)

| Route | Page |
|---|---|
| `/[locale]/become-a-seller` | Seller application form (business name, email, optional phone, *(Proposed)* category multi-select, reCAPTCHA v3; sets `httpOnly` `saa9vi_seller_app_token` cookie; no password field) |
| `/[locale]/verify-otp` | 6-digit OTP verification + dashboard password creation & confirmation + resend button (no IDs in URL) |
| `/[locale]/seller-welcome` | Provisioning confirmation linking to `NEXT_PUBLIC_SELLER_DASHBOARD_URL \|\| '/dashboard'` |
| `/dashboard` (or `core.saa9vi.com/dashboard`) | Vendure React Dashboard login using the email & password set during verification |

---

## Seller category assignment *(Proposed — ADR-012)*

Why this step exists: the default Channel holds every entity assigned from any seller Channel, but a new seller Channel starts empty. Without assignment the seller cannot classify listings with the marketplace taxonomy and buyers cannot browse the seller's catalogue by category.

**What happens at provisioning (step 6b, inside the single transaction):**

1. Read `categoryCodes` from the `SellerApplication` and re-validate them against **active** `SellerCategory` rows.
2. Collect the union of the categories' Facets and Collections.
3. `FacetService.assignFacetsToChannel` — assigns each Facet **and all of its current FacetValues** to the new Channel.
4. `CollectionService.assignCollectionsToChannel` — ancestors before children; the shared root Collection belongs to the default Channel and is never re-assigned. Vendure enqueues a collection-filter recalculation job.
5. Write `categoryCodes` to `Seller.customFields.categoryCodes` and the assigned IDs to the `SellerLifecycleAudit` payload.
6. Any failure throws → whole provisioning rolls back → `PROVISIONING_FAILED`.

**Constraints that come from Vendure (verified):**

- Both calls require the source entities to be visible in the *active* Channel, so they run under the existing default-Channel super-admin context.
- Newly created FacetValues and Collections are assigned only to the creating Channel and the default Channel. A value added later to an already-assigned Facet is **not** in seller Channels until `SellerCategoryService.syncChannel` runs (propagation job + nightly reconcile).
- Entities cannot be removed from the default Channel; removing from a seller Channel can fail with an in-use error.
- The assigned Facets/Collections are the **same rows** the marketplace uses. Sellers therefore get read-only taxonomy access (ADR-012 §6); they classify products by attaching existing FacetValues.

**Listing consequence:** `ServiceListingPolicy` rejects a classification that none of the seller's categories allows (e.g. a coaching-only seller cannot list `PHYSICAL_GOODS`, ADR-011).

**Failure modes to test:** unknown/inactive code; deleted master Facet; category with a child Collection whose parent is not linked; duplicate codes; re-application changing codes while `PENDING_OTP`.

---

## Storefront host activation *(Proposed — ADR-013)*

After `PROVISIONED`, the seller needs a storefront host before buyers can cart and pay:

1. A platform host entry (`<seller-code>.<platform-domain>`) maps to the seller's Channel in the server-side allow-list (Stage 0: operator edits `SELLER_HOST_MAP_FILE`; later a `SellerDomain` entity).
2. Because other Vendure instances cache Channel lookups, including misses, for `channelCacheTtl` (default 30 s), activation waits or retries before the first smoke test.
3. Custom domains are added later, after DNS ownership verification and TLS.
4. Suspend, reject or delete disables the entry, so the host fails closed.

The marketplace storefront lists the seller's catalogue and sells it through the Default Channel cart and checkout (ADR-013); the seller host is optional and is not needed to buy from that seller.

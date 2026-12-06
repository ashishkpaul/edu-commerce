# Security Summary

**Reviewed Files**: 28
**Issues Resolved**: 14

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Pre-Registration Password & Account Hijack | `apps/server/src/plugins/seller-marketplace/onboarding/seller-application.service.ts` | 105 | Collecting the password before email verification allowed an unauthenticated caller to squat on an unverified email and block the legitimate owner. | High | Fixed | Removed `password` from `StartSellerApplicationInput`, set `passwordHash` to nullable, overwrote stale pending metadata on re-application, and deferred password capture to OTP verification (`verifyOtp`). |
| OTP Brute-Force & Transaction Rollback | `apps/server/src/plugins/seller-marketplace/onboarding/seller-application.service.ts` | 258 | `@Transaction()` on the verification mutation rolled back failed OTP attempt counters when `UserInputError` was thrown, letting brute-force attempts stay at 0. | High | Fixed | Removed `@Transaction()` on `verifySellerApplicationOtp`, ran OTP verification and atomic counter increments inside `rawConnection.transaction`, and burned `otpHash` once `otpAttempts >= 5`. |
| Predictable Session Identifier Exposure | `apps/server/src/plugins/seller-marketplace/api/shop-api/seller-application.resolver.ts` | 38 | Subsequent OTP verification, resend, and status lookups relied on a sequential numeric `applicationId` passed in URLs and requests. | High | Fixed | Replaced `applicationId` arguments with an opaque 256-bit `publicToken` stored HMAC-hashed (`publicTokenHash`) on the server and held in an `httpOnly` cookie by the storefront. |
| Split Provisioning Transactions & Partial State | `apps/server/src/plugins/seller-marketplace/onboarding/seller-provisioning.service.ts` | 381 | Provisioning updated application status outside the entity creation transaction, risking orphaned sellers/channels if a step failed. | High | Fixed | Executed Seller, Channel, Role, Administrator, ShippingMethod, StockLocation, LifecycleAudit, and `PROVISIONED` transition inside one atomic `withTransaction(superAdminCtx, ...)`, recording `PROVISIONING_FAILED` only on catch. |
| Server-Side Password Policy Bypass | `apps/server/src/plugins/seller-marketplace/onboarding/seller-application.service.ts` | 549 | Passwords verified client-side or hashed prior to provisioning bypassed Vendure's `passwordValidationStrategy`. | High | Fixed | Enforced `DefaultPasswordValidationStrategy` (`minLength: 8`, alphanumeric complexity) inside `verifyOtp` and passed the raw password directly to `AdministratorService.create` inside the provisioning transaction. |
| Verification Deadlock for Auto-Provisioned Sellers | `apps/server/src/plugins/seller-marketplace/onboarding/seller-readiness.policy.ts` | 32 | Store/portal checks unconditionally required `phoneVerified` even though ADR-008 provisions email-verified sellers without phone verification. | High | Fixed | Added `requirePhoneVerification` (default `false`), gating activation, reactivation, and readiness checks on email verification unless phone verification is explicitly required. |
| Legacy Unverified Registration Endpoint Active | `apps/server/src/plugins/seller-marketplace/api/shop-api/seller-registration.resolver.ts` | 33 | Public `registerMarketplaceSeller` could still provision a seller/channel/admin before contact verification. | High | Fixed | Gated `registerMarketplaceSeller` and `verifySellerEmailToken` behind `enableLegacySellerRegistration` (default `false`), alongside an `enableSellerApplications` operational kill switch. |
| Production Configuration & Query Hardening | `apps/server/src/vendure-config.ts` | 30 | Missing production fail-fast checks, unrestricted GraphQL query depth/introspection, unsafe fallback dev payment handler, and insecure `assetUrlPrefix`/cookie flags. | High | Fixed | Added `validateRequiredProdEnv()`, `HardenPlugin`, `IS_DEV`-gated `GraphiqlPlugin`/`McpPlugin`/`dummyPaymentHandler`, strict `CORS_ORIGINS`, `csrfPrevention: !IS_DEV`, and `httpOnly`/`sameSite: 'lax'`/`secure` cookie flags. |
| Plaintext OTP in Queued Job Events | `apps/server/src/contracts/events/seller-events.ts` | 66 | `SellerApplicationOtpEvent` carried `rawOtp` in event/job payloads rather than ciphertext. | Medium | Fixed | Replaced `rawOtp` with AES-256-GCM `encryptedOtp` using `encryptVerificationToken`/`decryptVerificationToken`. |
| Excess & Missing Seller Role Permissions | `apps/server/src/plugins/seller-marketplace/onboarding/seller-provisioning.service.ts` | 99 | Seller owners had `CreatePaymentMethod`/`UpdatePaymentMethod` but lacked `ReadTaxCategory`, `ReadZone`, and `ReadCountry` required by the seller dashboard. | Medium | Fixed | Removed `CreatePaymentMethod`/`UpdatePaymentMethod` from `SELLER_OWNER_BASE_PERMISSIONS` and granted `ReadTaxCategory`, `ReadZone`, and `ReadCountry`. |
| Unbounded OTP & Expired Application Accumulation | `apps/server/src/plugins/seller-marketplace/onboarding/seller-verification.service.ts` | 407 | Expired `PENDING_OTP` applications and historical `EXPIRED`/`REJECTED` rows accumulated indefinitely. | Medium | Fixed | Added `expireAndPurgeSellerApplications()` and registered an hourly scheduled cleanup task (`applicationExpiryScheduledTask`). |
| Client IP Collapsing & Captcha Validation Gaps | `apps/storefront/src/platform/vendure/api.ts` | 41 | Storefront SSR actions omitted the visitor IP header (`X-Forwarded-For`) and `verifyCaptcha` sent the secret in query parameters without action, hostname, or timeout enforcement. | Medium | Fixed | Forwarded `cf-connecting-ip`/`x-forwarded-for`/`x-real-ip` headers to Vendure and rewrote `verifyCaptcha` to use POST form encoding, 5s `AbortSignal.timeout`, action check (`seller_register`), optional hostname allowlist, and configurable score threshold. |
| Storefront Cookie, Link & Image SSRF Flags | `apps/storefront/next.config.ts` | 15 | `dangerouslyAllowLocalIP: true` was enabled unconditionally, security headers were missing, and seller dashboard links pointed to an external SaaS URL. | Medium | Fixed | Scoped `dangerouslyAllowLocalIP` to `NODE_ENV !== 'production'`, added `X-Content-Type-Options`/`Referrer-Policy`/`Permissions-Policy`, stored `publicToken` in an `httpOnly` cookie, blocked `'dev-bypass'` in production UI, and used configurable `NEXT_PUBLIC_SELLER_DASHBOARD_URL`. |
| Silent Startup Failures in Worker & Server Boot | `apps/server/src/index.ts` | 13 | Bootstrap failures logged an error without exiting non-zero, masking fatal configuration/migration failures. | Low | Fixed | Attached explicit error logging and `process.exit(1)` on failed server and worker bootstrap. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Opaque Session & Token Hashing | `apps/server/src/plugins/seller-marketplace/onboarding/contact-token.service.ts` | Uses HMAC-SHA256 with a server secret (`OTP_HMAC_SECRET` / `COOKIE_SECRET`) and constant-time equality checks for all OTPs and session tokens. |
| Partial Uniqueness at Database Level | `apps/server/src/plugins/seller-marketplace/entities/seller-application.entity.ts` | Partial unique index `UQ_seller_application_active_email` blocks concurrent active applications per email while permitting re-application after expiry or rejection. |
| Production Credential Guard | `apps/server/src/vendure-config.ts` | `validateRequiredProdEnv()` refuses production startup if signing keys, captcha keys, database credentials, asset prefix, or CORS origins are missing or still set to placeholders. |
| Dependency Audit | `bun.lock` | Checked via `bun audit`; flagged advisories are limited to upstream transitive development/framework libraries (`@graphql-tools/utils`, `@hono/node-server`, `@modelcontextprotocol/*`, `glob`, `csv-parse`) with no hardcoded secrets or direct vulnerable imports. |

---

## PoC Verification

### Unauthenticated Account Squatting on Pending Seller Email

#### Summary
| Field | Value |
|---|---|
| Issue Type | Pre-Registration Password Capture & Account Squatting |
| Impact | High |
| Affected File | `apps/server/src/plugins/seller-marketplace/onboarding/seller-application.service.ts:105` |
| Test Scenario | An attacker submits `startSellerApplication` for `Founder@Example.com` with business name `"Attacker Placeholder Name"`, then the legitimate founder submits `startSellerApplication` for `founder@example.com` with `"Legit Academy"` and verifies with `"StrongPass9"`. |

#### How It Was Fixed
Removed password collection from step 1 (`StartSellerApplicationInput`), kept `passwordHash: null`, overwrote applicant metadata cleanly when reusing an unverified `PENDING_OTP` record, rotated the `publicTokenHash`, and deferred password validation and setting exclusively to `verifyOtp`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Attacker invokes `startSellerApplication` for `Founder@Example.com` (`seller-application.service.ts:105`) | Creates `PENDING_OTP` row with `passwordHash: null` and returns token A |
| 2 | Legitimate founder invokes `startSellerApplication` for `founder@example.com` (`seller-application.service.ts:172`) | Overwrites `businessName`/`phone`, rotates `publicTokenHash` to token B, issues new OTP |
| 3 | Attacker tries `verifySellerApplicationOtp` using token A (`seller-application.service.ts:261`) | Rejected; `publicTokenHash` matches only token B |
| 4 | Legitimate founder calls `verifySellerApplicationOtp` with token B, real OTP, and `"StrongPass9"` (`seller-application.service.ts:410`) | Password hashed via `AdministratorService.create`; account provisioned |

#### Conclusion
**Fix Verified** - An unauthenticated party can no longer pre-set a password or retain session control over an unverified seller email address.

---

### OTP Brute-Force Counter Rollback Bypass

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Persistent Attempt Lockout |
| Impact | High |
| Affected File | `apps/server/src/plugins/seller-marketplace/onboarding/seller-application.service.ts:258` |
| Test Scenario | Submit five wrong 6-digit OTPs (`"000000"`) against an active `PENDING_OTP` application followed by a sixth request carrying the genuine 6-digit OTP. |

#### How It Was Fixed
Removed `@Transaction()` from `verifySellerApplicationOtp` and executed OTP comparison, atomic attempt increment, and `otpHash` invalidation inside `connection.rawConnection.transaction` before throwing `UserInputError`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Wrong code arrives at `SellerApplicationService.verifyOtp` (`seller-application.service.ts:340`) | Enters non-rolled-back `rawConnection.transaction` |
| 2 | Atomic `UPDATE` increments `"otpAttempts"` (`seller-application.service.ts:343`) | Counter persists (`1`..`5`); on attempt `5`, `otpHash` is cleared to `null` |
| 3 | Returns `{ ok: false }` and throws `UserInputError` outside transaction (`seller-application.service.ts:401`) | Database lock/counter changes stay committed |
| 4 | 6th request presents the genuine 6-digit OTP (`seller-application.service.ts:295`) | Fails because `otpHash` is `null` |

#### Conclusion
**Fix Verified** - Failed OTP verification attempts persist across thrown validation errors and permanently invalidate the active code after five wrong tries.

---

### Sequential IDOR on Verification & Resend Mutations

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Session Authorization Token |
| Impact | High |
| Affected File | `apps/server/src/plugins/seller-marketplace/api/shop-api/seller-application.resolver.ts:38` |
| Test Scenario | An unauthenticated caller supplies `"1"` (sequential application ID) or an expired session token to `sellerApplicationStatus`, `resendSellerApplicationOtp`, or `verifySellerApplicationOtp`. |

#### How It Was Fixed
Replaced `applicationId` arguments on public application queries/mutations with an unguessable 256-bit `publicToken` stored HMAC-hashed in the database (`publicTokenHash`) and kept exclusively in an `httpOnly` cookie in the storefront (`/verify-otp` URL carries no IDs).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request with `"1"` arrives at `sellerApplicationStatus` / `resendSellerApplicationOtp` / `verifySellerApplicationOtp` (`seller-application.resolver.ts:38`) | Resolver forwards argument as `publicToken` |
| 2 | `SellerApplicationService` computes `hmacHash(trimmedToken, 'PUBLIC_TOKEN')` (`seller-application.service.ts:234`) | Does not query by numeric primary key `id` |
| 3 | Lookup queries `{ where: { publicTokenHash } }` (`seller-application.service.ts:261`) | Returns `null` or throws generic `"Application session not found."` |

#### Conclusion
**Fix Verified** - Sequential `applicationId` enumeration cannot inspect, resend, or verify another applicant's onboarding session.

---

### Partial Provisioning Commit & Legacy Registration Bypass

#### Summary
| Field | Value |
|---|---|
| Issue Type | Non-Atomic Provisioning & Unverified Legacy Registration |
| Impact | High |
| Affected File | `apps/server/src/plugins/seller-marketplace/onboarding/seller-provisioning.service.ts:381` |
| Test Scenario | (A) Provisioning fails during `shippingMethodService.create` while activating a verified application; (B) Caller invokes legacy `registerMarketplaceSeller` mutation directly on `/shop-api`. |

#### How It Was Fixed
Wrapped every entity creation and the `PROVISIONED` transition inside one `connection.withTransaction(superAdminCtx, ...)`, recording `PROVISIONING_FAILED` only in the `catch` handler after rollback; gated `registerMarketplaceSeller` and `verifySellerEmailToken` behind `enableLegacySellerRegistration: false`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `provisionFromApplication` creates Seller, Channel, Role, Administrator inside `withTransaction` (`seller-provisioning.service.ts:381`) | Database transaction open (`commitCount = 0`) |
| 2 | `shippingMethodService.create` throws error (`seller-provisioning.service.ts:466`) | Outer `withTransaction` rolls back all entities (`rollbackCount = 1`) |
| 3 | `catch` block executes `markProvisioningFailed` on `rawConnection` (`seller-provisioning.service.ts:521`) | Application transitions safely to `PROVISIONING_FAILED` with zero orphaned entities |
| 4 | Direct request to `registerMarketplaceSeller` reaches resolver (`seller-registration.resolver.ts:33`) | `enableLegacySellerRegistration === false` throws `ForbiddenError` |

#### Conclusion
**Fix Verified** - Provisioning failures leave zero partial Seller/Channel/Administrator records and legacy unverified registration cannot be invoked.

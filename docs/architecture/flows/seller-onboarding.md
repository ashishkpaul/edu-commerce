# Seller Onboarding Flow

**ADR-008** · Verify-then-provision · Email OTP only · Auto-provision

Reference patterns from Vendure docs:
- Customer verification: hashed `verificationToken`, raw value only in email payload, verified via `verifyCustomerEmail` — see <https://docs.vendure.io/current/framework/core-concepts/customers/>
- Multi-vendor provisioning: Seller → Channel → Role → Administrator (+ ShippingMethod, StockLocation) — see <https://docs.vendure.io/current/framework/how-to/multi-vendor-marketplaces/>

---

## Sequence

```
Seller (storefront)          Shop API / SellerMarketplacePlugin        Email worker (JobQueue)
      │                              │                                        │
      │  1. submit application        │                                        │
      │     (name, email, phone,      │  verify reCAPTCHA v3 token            │
      │      password, captchaToken)  │  reject disposable email domain       │
      │                              │  create SellerApplication              │
      │      password)                │  status=PENDING_OTP                    │
      │ ────────────────────────────► │  hash 6-digit OTP                      │
      │                              │  enqueue email job ──────────────────► │
      │                              │                                        │  send OTP email
      │                              │                                        │  (raw OTP only here)
      │  2. enter OTP                │                                        │
      │ ────────────────────────────► │  compare hashes                       │
      │                              │  status=EMAIL_VERIFIED                 │
      │                              │  ┌─ provisioning transaction ─────────┐ │
      │                              │  │ 1. Seller                          │ │
      │                              │  │ 2. Channel (token, currency)       │ │
      │                              │  │ 3. seller-owner Role               │ │
      │                              │  │ 4. Administrator + credentials    │ │
      │                              │  │ 5. ShippingMethod                  │ │
      │                              │  │ 6. StockLocation                   │ │
      │                              │  │ 7. Free trial room (45m/day)      │ │
      │                              │  └─ status=PROVISIONED ───────────────┘ │
      │  3. login at dashboard        │                                        │
      │ ── Admin API (native auth) ──► │                                        │
```

---

## States

```
PENDING_OTP ──correct OTP──► EMAIL_VERIFIED ──transaction──► PROVISIONED
     │                                                            │
     └──expired──► EXPIRED          REJECTED ◄── admin action   │
                                            └── re-activate ──► ACTIVE
```

Post-provision lifecycle (superadmin dashboard): `ACTIVE / SUSPENDED / REJECTED` with audit trail. Suspend blocks listings, payments, and BBB operations. Delete removes the Channel, Administrator, Role, ShippingMethod, StockLocation and dependent data (with confirmation).

---

## OTP security rules (Vendure verification pattern)

| Control | Rule |
|---|---|
| Edge WAF | Cloudflare WAF (OWASP managed ruleset) + rate limiting on Shop API routes; tightest limits on onboarding mutations |
| reCAPTCHA v3 | Token required on `startSellerApplication`; verified server-side against `siteverify` with minimum-score threshold (configurable, default ~0.5) — never a standalone public verify mutation |
| Storage | OTP stored hashed (never plaintext) |
| Email payload | Raw OTP only inside the email job, decrypted in the worker |
| Expiry | Short window (e.g. 10 minutes) |
| Attempts | Limited wrong-code attempts per application |
| Resend | Cooldown; new OTP invalidates the old one |
| Rate limit | Per-IP and per-email on `startSellerApplication` and `verifySellerApplicationOtp` |
| Disposable domains | Applications from known disposable/temporary email domains are rejected at `startSellerApplication` (maintained blocklist; custom domains allowed) |
| Cleanup | Scheduled job purges EXPIRED applications — they never create Vendure entities |

---

## API surface (Shop API, public)

| Mutation / query | Purpose |
|---|---|
| `startSellerApplication(input)` | Create/refresh application, send OTP |
| `verifySellerApplicationOtp(code)` | Verify, auto-provision, return seller Channel info |
| `sellerApplicationStatus` | Poll application state |

The seller logs into the dashboard via the standard Admin API `login` mutation using the credentials chosen in the application — no separate auth system, no Keycloak. Once provisioned and ACTIVE, sellers may also use Google social login on the dashboard (ADR-010): email must match exactly one Administrator; never creates an account; native password login always remains available.

---

## Storefront pages

| Route | Page |
|---|---|
| `/[locale]/sell` | Landing → application form |
| `/[locale]/sell/apply` | Application form (step 1) |
| `/[locale]/sell/verify` | OTP entry (step 2) — replaces `/verify-email` (token link kept as fallback) |
| `/[locale]/sell/status` | Application status / "check your email" |
| `core.saa9vi.com/dashboard` | Seller admin (Vendure React Dashboard) after provisioning |

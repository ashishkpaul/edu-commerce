# Storefront Routes Inventory

Storefront: Next.js App Router, `apps/storefront`. All public routes are locale-prefixed. Domain: `storefront.saa9vi.com`.

## Buyer (existing)

| Route | Purpose |
|---|---|
| `/[locale]` | Home / marketplace landing |
| `/[locale]/collection/[slug]` | Collection page |
| `/[locale]/product/[slug]` | Product/service detail |
| `/[locale]/search` | Search results |
| `/[locale]/cart` | Cart |
| `/[locale]/checkout` | Checkout |
| `/[locale]/order-confirmation/[code]` | Order confirmation |
| `/[locale]/sign-in` | Customer sign-in |
| `/[locale]/register` | Customer registration |
| `/[locale]/verify` | Customer email verification result |
| `/[locale]/verify-pending` | Verification pending notice |
| `/[locale]/verify-email` | Customer email verification |
| `/[locale]/forgot-password` | Password reset request |
| `/[locale]/reset-password` | Password reset form |
| `/[locale]/account/*` | Profile, addresses, orders, verify-email |

## Seller onboarding (Phase 2 target — see `architecture/flows/seller-onboarding.md`)

| Route | Status | Purpose |
|---|---|---|
| `/[locale]/sell` | To build | Seller landing → application form |
| `/[locale]/sell/apply` | To build | Application form (business name, email, phone, password) |
| `/[locale]/sell/verify` | To build | Email OTP entry — **replaces `/[locale]/verify-email`** (current seller verify-email page is being retired with the token flow) |
| `/[locale]/sell/status` | To build | Application status / resend OTP |

### Suggested layout

```
src/features/seller-application/
├── graphql.ts                  # startSellerApplication, verifySellerApplicationOtp, status query
├── actions/
│   ├── start-application.ts
│   ├── verify-otp.ts
│   └── resend-otp.ts
└── routes/
    ├── apply/page.tsx
    ├── verify/page.tsx
    └── status/page.tsx
```

Wire routes under `src/app/[locale]/sell/…` re-exporting from the feature module (same pattern as the existing `seller-verification` feature).

## Other surfaces

| Surface | URL | Notes |
|---|---|---|
| Vendure Admin Dashboard | `core.saa9vi.com/dashboard` | Seller + superadmin access (Admin API) |
| Shop GraphQL API | `core.saa9vi.com/shop-api` | Channel token: `l0p9ufcq83id3qhfy5w` (default channel) |
| Admin GraphQL API | `core.saa9vi.com/admin-api` | Session-bound |

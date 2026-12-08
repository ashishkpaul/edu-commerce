# Storefront Routes Inventory

Storefront: Next.js 16 App Router (`apps/storefront`). All public routes are locale-prefixed (`/[locale]/...`, e.g., `/en/...`, `/de/...`). Production domain: `storefront.saa9vi.com`.

## Buyer routes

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
| `/[locale]/verify-email` | Customer / legacy email verification page |
| `/[locale]/forgot-password` | Password reset request |
| `/[locale]/reset-password` | Password reset form |
| `/[locale]/account/*` | Profile, addresses, orders, verify-email |

## Seller onboarding routes (Phase 2 — Implemented)

See `architecture/flows/seller-onboarding.md` for full backend behavior.

| Route | Status | Purpose |
|---|---|---|
| `/[locale]/become-a-seller` | Implemented *(category selector Proposed, ADR-012)* | Application form (`businessName`, `emailAddress`, optional `phone`, *(Proposed)* `categoryCodes` multi-select loaded from the public `sellerCategories` query, reCAPTCHA v3 via `next/script`). Sets `httpOnly` `saa9vi_seller_app_token` cookie (`SameSite=Lax`, `Secure` on HTTPS). No password collected in step 1. |
| `/[locale]/verify-otp` | Implemented | 6-digit email OTP entry, dashboard password creation/confirmation, and resend action. Reads session token exclusively from the `httpOnly` cookie inside `<Suspense>` (no IDs in query params). |
| `/[locale]/seller-welcome` | Implemented | Activation confirmation screen linking to `NEXT_PUBLIC_SELLER_DASHBOARD_URL \|\| '/dashboard'`. |

### Feature layout (`apps/storefront/src/features/seller-registration/`)

```
src/features/seller-registration/
├── graphql.ts                                      # startSellerApplication, verifySellerApplicationOtp, resendSellerApplicationOtp
├── actions.ts                                      # Server Actions + httpOnly cookie management + safe error sanitization
└── routes/
    ├── become-a-seller/
    │   ├── page.tsx
    │   └── seller-registration-form.tsx
    ├── verify-otp/
    │   ├── page.tsx
    │   └── seller-otp-form.tsx
    └── seller-welcome/
        └── page.tsx
```

Route entry points under `src/app/[locale]/become-a-seller/page.tsx`, `src/app/[locale]/verify-otp/page.tsx`, and `src/app/[locale]/seller-welcome/page.tsx` re-export from `src/features/seller-registration/routes/*`.

## Storefront modes and hosts *(Proposed — ADR-013, not implemented)*

One codebase, two deployments selected by `STOREFRONT_MODE`:

| Route group | `marketplace` (Default Channel) | `seller` (Channel from host) |
|---|---|---|
| Home, search, collections, product pages | Yes, multi-seller | Yes, that seller's catalogue only |
| `/[locale]/become-a-seller`, seller-application status | Yes | No |
| `/[locale]/cart`, `/[locale]/checkout`, `/[locale]/account/*`, orders, reviews | **Yes** — multi-seller cart and one checkout in the Default Channel (`OrderSellerStrategy`, gate M-CHECKOUT, payment design open) | Yes, that seller only |
| `/shop-api`, `/admin-api`, `/dashboard`, `/mailbox`, `/graphiql` rewrites | Admin-side paths removed in production; `/shop-api` only if a browser use is verified | **None** (Nginx also returns 404) |
| Unknown / unmapped / suspended host | n/a | 404 / "store unavailable"; no Vendure call |

Rules: the browser never sends or chooses a Channel token (header or `?vendure-token=` is stripped); cached reads and tags carry the Channel; auth cookies are host-only, `httpOnly`, `secure`, `sameSite=lax`. Host mapping, cache partitioning and the G-STORE release gate are specified in [ADR-013](../adr/ADR-013-storefront-deployment-and-channel-resolution.md).

## Proposed routes and behaviour (ADR-011 / ADR-012 — not implemented)

| Item | Purpose |
|---|---|
| Category multi-select on `/[locale]/become-a-seller` | Sends `categoryCodes`; options from `sellerCategories`; no Collection/Facet IDs in the browser |
| `/[locale]/collection/[slug]` | Unchanged route; navigation must be built from platform-owned top-level Collections only |
| Seller-Channel cart and checkout | `/[locale]/cart` and `/[locale]/checkout` exist **only on seller hosts**, where the request host selects the seller Channel (ADR-013). Today every call uses one process-wide token (`src/platform/vendure/api.ts`) |
| Shipping step on `/[locale]/checkout` | Address + eligible shipping methods, required when the cart has a `PHYSICAL_GOODS` line |
| `/[locale]/account/orders` | Shows Fulfillment state and `trackingCode` (`Shipped` / `Delivered`) |

## Security & proxy behaviors (`apps/storefront`)

- **Next.js rewrites (`next.config.ts`)**: In combined dev/single-origin deployments, `/shop-api`, `/admin-api`, `/dashboard`, `/assets`, `/mailbox`, `/graphiql`, and `/health` rewrite to `http://127.0.0.1:${VENDURE_INTERNAL_PORT || 3002}`.
- **Image domain & SSRF controls**: `images.dangerouslyAllowLocalIP` is restricted to `NODE_ENV !== 'production'`; `images.remotePatterns` includes `core.saa9vi.com`, `api.saa9vi.com`, `storefront.saa9vi.com`, optional `NEXT_PUBLIC_ASSET_HOST`, `localhost`, and `127.0.0.1`.
- **Response headers**: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()` are applied to all routes (intentionally omitting `X-Frame-Options` where embedded previews require framing).
- **Client IP forwarding (`src/platform/vendure/api.ts`)**: `mutate()` and `mutateWithFile()` forward `cf-connecting-ip` / `x-forwarded-for` / `x-real-ip` as `X-Forwarded-For` to Vendure (dynamic request paths only; cached `query()` calls never touch `next/headers`). `mutateWithFile()` also sends `Apollo-Require-Preflight: true` for CSRF protection.

## Other surfaces

| Surface | URL | Notes |
|---|---|---|
| Vendure Admin Dashboard | `${NEXT_PUBLIC_SELLER_DASHBOARD_URL \|\| '/dashboard'}` (prod: `https://core.saa9vi.com/dashboard`) | Seller + superadmin access (Admin API) |
| Shop GraphQL API | `/shop-api` (prod: `https://core.saa9vi.com/shop-api`) | Channel token via `VENDURE_CHANNEL_TOKEN` (`dz9zzxfkxn2ejnim09do` in local SQLite dev) |
| Admin GraphQL API | `/admin-api` (prod: `https://core.saa9vi.com/admin-api`) | Session-bound (`cookie` / `bearer`) |

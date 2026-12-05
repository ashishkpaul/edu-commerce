# Operations Runbook

## Access points

| Surface | URL | Backend |
|---|---|---|
| Storefront | `https://storefront.saa9vi.com` | Next.js (dev :3001) |
| Vendure server + dashboard | `https://core.saa9vi.com` | Vendure (dev :3000) |
| Dashboard (direct dev) | `https://core.saa9vi.com/dashboard` | proxied to Vite :5173 |

## Dashboard proxy (Cloudflare tunnel) — 2026-12-04

**Problem:** DashboardPlugin proxies `/dashboard` to the Vite dev server (:5173) with a 1-second health check. When Vite is busy, the plugin flaps to stale built files, serving HTML for module requests (MIME errors) and breaking the dashboard.

**Fix:** route dashboard traffic directly to Vite in the Cloudflare tunnel instead of through the Vendure server:

```
Cloudflare tunnel config:
  core.saa9vi.com/^/dashboard  →  http://localhost:5173
```

Everything else (`/shop-api`, `/admin-api`, `/health`) stays on :3000. In production, use the built dashboard assets (no Vite, no flapping).

## Health checks

```bash
curl http://localhost:3000/health                  # Vendure server
curl -I http://localhost:5173/                     # Vite dev server (dashboard)
curl -H "vendure-token: l0p9ufcq83id3qhfy5w" \
  -H 'Content-Type: application/json' \
  -d '{"query":"{ activeChannel { id code } }"}' \
  http://localhost:3000/shop-api                  # shop API + channel token
```

## Environment variables

**Rule (from the reference payments design):** platform secrets are resolved from the process environment only — never passed as handler/config args, which Vendure persists in the database and exposes via Admin API.

### Server (`apps/server/.env`)

| Variable | Purpose | Status |
|---|---|---|
| `DATABASE_URL` / DB host/user/pass | PostgreSQL connection | required |
| `DASHBOARD_PUBLIC_HOST` | Public dashboard URL (was mangled in a Keycloak comment line — fixed) | required |
| `STOREFRONT_URL` | Base URL used in email links | required |
| `SELLER_NOTIFICATION_RECIPIENTS` | Ops mailing list for seller-provisioned notifications (renamed from `SELLER_REVIEW_RECIPIENTS` per ADR-009) | required before launch |
| `RAZORPAY_KEY_ID` | Platform Razorpay public key (browser-safe) | planned (1.1) |
| `RAZORPAY_KEY_SECRET` | Platform Razorpay secret (server-only) | planned (1.1) |
| `RAZORPAY_WEBHOOK_SECRET` | Webhook signature verification | planned (1.1) |
| `RAZORPAY_PAYMENTS_WEBHOOK_SECRET` | One-time checkout webhook (falls back to the above) | planned (1.1) |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` / `TWILIO_FROM_NUMBER` | Phone OTP dispatcher | **commented out — phone OTP deferred (ADR-008)** |
| `GOOGLE_OAUTH_CLIENT_ID` | Google Identity Services client ID for Admin social login (ADR-010); read in vendure-config, plugin enabled only when set | planned (after Phase 2) |
| `RECAPTCHA_SITE_KEY` | Google reCAPTCHA v3 site key (public, storefront) | planned (with Phase 2) |
| `RECAPTCHA_SECRET_KEY` | Google reCAPTCHA v3 secret (server-side siteverify) | planned (with Phase 2) |

### Storefront (`apps/storefront/.env.local`)

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_VENDURE_PUBLIC_URL` | `https://core.saa9vi.com` |
| `VENDURE_CHANNEL_TOKEN` | `l0p9ufcq83id3qhfy5w` (default channel — NOT `__default_channel__`) |

### Per-seller channel tokens

Each provisioned seller Channel has its own token (generated at provisioning). Keep a registry in the settings store; never hardcode.

## Known-good state

- 3 channels: `default` (token `l0p9ufcq83id3qhfy5w`), `acme-marketplace`, `acme-seller-2`
- `allowedDevOrigins: ['storefront.saa9vi.com']` in `next.config.ts`

## Pre-launch checklist

- [ ] Configure Cloudflare WAF (OWASP managed ruleset) on `core.saa9vi.com`, with per-route rate limits: onboarding mutations tightest, then auth, then general Shop API reads
- [ ] Close public `/mailbox` access (dev email viewer)
- [ ] Resolve boot-log HardenPlugin warnings: CORS reflect-any-origin, CSRF off, default superadmin credentials
- [ ] Remove the old `SELLER_REVIEW_RECIPIENTS` variable and review-email handler after Phase 2 migration (replaced by ADR-009 provisioning notification)
- [ ] Change superadmin password from `superadmin`
- [ ] No dev secrets in production env
- [ ] Verify email delivery (SMTP/production transport) end-to-end

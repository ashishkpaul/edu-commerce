# Saa9vi Central Transactional Email Subsystem

## Overview

A centralized, reusable transactional email subsystem for Saa9vi built on Vendure's `EmailPlugin` and `EmailEventHandler` API (written against v3.8.3; the installed version is 3.9.0 and the email plugin's API was not changed by the upgrade).

## Directory Structure

```
apps/server/src/email/
├── configuration/
│   ├── email.config.ts       - Central email config from env vars
│   ├── email.transport.ts    - SMTP/file transport factory
│   ├── email.handlers.ts     - Central handler registry
│   ├── email.template-loader.ts - Channel-aware template loader
│   └── email.options.ts      - TypeScript interfaces
├── handlers/
│   ├── index.ts
│   ├── vendure/
│   │   └── index.ts          - Re-exports defaultEmailHandlers
│   ├── marketplace/
│   │   ├── index.ts
│   │   ├── seller/
│   │   │   ├── seller-registration.handler.ts
│   │   │   ├── seller-email-verification.handler.ts
│   │   │   ├── seller-application-otp.handler.ts
│   │   │   ├── seller-provisioned.handler.ts
│   │   │   ├── seller-approved.handler.ts
│   │   │   ├── seller-rejected.handler.ts
│   │   │   ├── seller-suspended.handler.ts
│   │   │   └── seller-reactivated.handler.ts
│   │   ├── buyer/
│   │   │   └── service-enquiry.handler.ts
│   │   └── admin/
│   │       └── index.ts
│   └── index.ts
├── templates/
│   ├── index.ts
│   ├── partials/
│   │   ├── header.hbs
│   │   └── footer.hbs
│   ├── seller-registration/
│   │   └── body.hbs
│   ├── seller-email-verification/
│   │   └── body.hbs
│   ├── seller-approved/
│   │   └── body.hbs
│   ├── seller-rejected/
│   │   └── body.hbs
│   └── service-enquiry/
│       └── body.hbs
├── index.ts
└── README.md
```

## Configuration

Environment variables:

| Variable | Description | Default |
|---|---|---|
| `EMAIL_TRANSPORT` | `file` or `smtp` | `file` (dev), `smtp` (prod) |
| `SMTP_HOST` | SMTP host | (required for smtp) |
| `SMTP_PORT` | SMTP port | `2525` |
| `SMTP_SECURE` | Use TLS | `false` |
| `SMTP_USER` | SMTP username | (optional in dev) |
| `SMTP_PASS` | SMTP password | (optional in dev) |
| `EMAIL_FROM_ADDRESS` | From address | `"Saa9vi" <noreply@saa9vi.com>` |
| `STOREFRONT_URL` | Storefront URL | `http://localhost:3001` |
| `DASHBOARD_URL` | Dashboard URL | `http://localhost:3000/dashboard` |

### Local Development with smtp4dev

```
EMAIL_TRANSPORT=smtp
SMTP_HOST=127.0.0.1
SMTP_PORT=2525
SMTP_SECURE=false
```

### Production

SMTP is required in production. Missing `SMTP_HOST`, `SMTP_USER`, or `SMTP_PASS` causes a startup error.

## Template Resolution

Templates are resolved using a fallback chain:

1. Channel-specific: `static/email/templates/<channelCode>/<type>/body.hbs`
2. Marketplace: `src/email/templates/<type>/body.hbs`
3. Platform default: `static/email/templates/<type>/body.hbs`

Channel codes are validated (alphanumeric, dashes, underscores only) and path traversal is prevented.

## Email Flows

| Flow | Event | Handler | Template |
|---|---|---|---|
| Seller registration | `SellerRegistrationEvent` | `SellerRegistrationHandler` | `seller-registration` |
| Email verification | `SellerEmailVerificationEvent` | `SellerEmailVerificationHandler` | `seller-email-verification` |
| Seller approval | `SellerApprovedEvent` | `SellerApprovedHandler` | `seller-approved` |
| Seller rejection | `SellerRejectedEvent` | `SellerRejectedHandler` | `seller-rejected` |
| Seller provisioned (ops) | `SellerProvisionedEvent` | `SellerProvisionedHandler` | `seller-provisioned` |
| Seller suspended | `SellerSuspendedEvent` | `SellerSuspendedHandler` | `seller-suspended` |
| Seller reactivated | `SellerReactivatedEvent` | `SellerReactivatedHandler` | `seller-reactivated` |
| New service enquiry | `ServiceEnquiryCreatedEvent` | `NewServiceEnquiryHandler` | `service-enquiry` |

## Security

- Raw verification tokens are never logged, persisted in plaintext, or returned via GraphQL
- Buyer enquiry tokens are stored as SHA-256 hashes (single-use, with expiry); seller application public tokens and OTPs are stored as HMAC-SHA256 hashes (ADR-008)
- Channel codes are validated before template path resolution
- No OTPs or secrets in email template variables

## SMS / Phone OTP

Phone OTP delivery is intentionally separate from SMTP. A future SMS provider
should be integrated via the `notificationDispatcher` adapter boundary in
`SellerMarketplacePluginOptions`. No SMS implementation is included in this subsystem.
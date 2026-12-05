# Saa9vi (lcos)

A multi-seller education services marketplace built with [Vendure 3.8.2](https://www.vendure.io/) and [Next.js](https://nextjs.org/docs).

Sellers register free, verify their email, and get an auto-provisioned Channel ([ADR-008](docs/adr/ADR-008-seller-onboarding-auto-provision.md)). Buyers discover prepaid and postpaid education services; live sessions run on BigBlueButton. Zero commission, no mandatory subscriptions ([ADR-002](docs/adr/ADR-002-free-marketplace.md)).

## Project Structure

Monorepo using npm workspaces:

```
lcos/
├── apps/
│   ├── server/       # Vendure backend (GraphQL APIs, worker, Admin Dashboard, SellerMarketplacePlugin)
│   └── storefront/   # Next.js storefront (buyer + seller onboarding pages)
├── docs/             # Architecture, ADRs, flows, runbook, AI implementation guide
│   ├── architecture/ARCHITECTURE.md
│   ├── adr/ADR-001 … ADR-009
│   ├── implementation/AI-GUIDE.md
│   ├── ops/RUNBOOK.md
│   └── storefront/ROUTES.md
└── package.json      # Root workspace configuration
```

Start here: [`docs/README.md`](docs/README.md) · canonical architecture: [`docs/architecture/ARCHITECTURE.md`](docs/architecture/ARCHITECTURE.md) · decisions: [`docs/governance/DECISION-REGISTER.md`](docs/governance/DECISION-REGISTER.md)

## Getting Started

### Development

Start both the server and storefront in development mode:

```bash
npm run dev
```

Or run them individually:

```bash
# Start only the server
npm run dev:server

# Start only the storefront
npm run dev:storefront
```

### Access Points

| Surface | Local | Public (Cloudflare tunnel) |
|---|---|---|
| Vendure Dashboard | http://localhost:3000/dashboard | https://core.saa9vi.com/dashboard |
| Shop GraphQL API | http://localhost:3000/shop-api | https://core.saa9vi.com/shop-api |
| Admin GraphQL API | http://localhost:3000/admin-api | https://core.saa9vi.com/admin-api |
| Storefront | http://localhost:3001 | https://storefront.saa9vi.com |
| Dev email mailbox | http://localhost:3000/mailbox | (dev only — never expose) |

Environment variables live in `apps/server/.env` and `apps/storefront/.env.local` (both gitignored). Full inventory: [`docs/ops/RUNBOOK.md`](docs/ops/RUNBOOK.md).

### Admin Credentials

Use these credentials to log in to the Vendure Dashboard (development default):

- **Username**: superadmin
- **Password**: superadmin

Change the password before any public deployment. In production with `NODE_ENV=production`, Vendure refuses to start with the default password (see [apps/server/README.md](apps/server/README.md)).

## Production Build

Build all packages:

```bash
npm run build
```

Start the production server:

```bash
npm run start
```

Pre-launch checklist (CORS, CSRF, mailbox closure, secrets): [`docs/ops/RUNBOOK.md`](docs/ops/RUNBOOK.md#pre-launch-checklist).

## Roadmap

| Release | Scope |
|---|---|
| **1.0** | Email-verified seller application → auto-provisioned Seller/Channel; admin suspend/delete; listings; single-seller prepaid checkout; ServiceEnquiry; favorites; reviews; one moderator-only BBB free room (45 min/day, no recording, dashboard-configurable caps) |
| **1.1** | Persistent rooms, prepaid grants, server pools, recordings, buyer-confirmed postpaid reviews |
| **1.2** | Dashboard operations UX, trainer workspace, history/attendance, alerts, SLOs |

Implementation status and per-task AI prompts: [`docs/implementation/AI-GUIDE.md`](docs/implementation/AI-GUIDE.md).

## Learn More

- [Vendure Documentation](https://docs.vendure.io) · [LLM-friendly index](https://docs.vendure.io/llms.txt)
- [Next.js Documentation](https://nextjs.org/docs)
- [Vendure Discord Community](https://vendure.io/community)
- [BigBlueButton API](https://docs.bigbluebutton.org/development/api/)

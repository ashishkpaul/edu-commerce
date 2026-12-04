# Saa9vi Documentation

**Version:** 1.1 · **Last updated:** 4 December 2026

## Document map

| Document | Purpose |
|---|---|
| `architecture/ARCHITECTURE.md` | Canonical architecture, invariants, plugins, commerce model, releases |
| `architecture/flows/seller-onboarding.md` | Seller onboarding end-to-end (application → OTP → auto-provision → dashboard) |
| `governance/DECISION-REGISTER.md` | Accepted decisions, conditional gates, open items, ADR index |
| `adr/` | ADR-001 … ADR-009 |
| `storefront/ROUTES.md` | Storefront route inventory (existing + Phase 2 seller pages) |
| `implementation/AI-GUIDE.md` | Step-by-step instructions for completing Phases 1–3 with AI coding agents (prompt templates, acceptance criteria, review checklist) |
| `ops/RUNBOOK.md` | Access points, dashboard proxy, env/secrets inventory, pre-launch checklist |

## Status conventions

- **Accepted:** approved and in effect
- **Conditional:** design selected; blocked pending spike/validation
- **Open gate:** requires owner decision before release
- **Deferred:** intentionally postponed (e.g. phone OTP)

## Governance

1. `architecture/ARCHITECTURE.md` is the canonical architecture reference
2. Material changes require a new ADR or explicit supersession
3. Implementation PRs must link to the relevant ADR
4. Release = `Planned → Implemented → Tested → Production` (PR lists are not completion evidence)
5. ADRs are numbered sequentially; next available: 010

## Quick links

- Vendure: <https://docs.vendure.io>
- Vendure docs index (LLM-friendly): <https://docs.vendure.io/llms.txt>
- Multi-vendor example: <https://github.com/vendurehq/vendure/tree/master/packages/dev-server/example-plugins/multivendor-plugin>
- BBB API: <https://docs.bigbluebutton.org/development/api/>
- Razorpay payments plugin (reference only, do not copy): <https://github.com/ashishkpaul/saa9vi.com/tree/main/src/plugins/payments>

# Saa9vi Documentation

**Version:** 1.3 · **Last updated:** 25 December 2026

## Document map

| Document | Purpose |
|---|---|
| `architecture/ARCHITECTURE.md` | Canonical architecture, invariants, plugins, commerce model, releases |
| `architecture/VENDURE-ALIGNMENT.md` | Which parts are Vendure-native, extension-point, custom or project policy; claims corrected against Vendure source |
| `architecture/ORDER-BY-CODE-ACCESS-NOTE.md` | Proposal (documentation only): security assessment of `orderByCode` anonymous access and the two-hour window, evidence from test B3.10c, options O0–O4 and owner decisions; nothing approved |
| `architecture/flows/seller-onboarding.md` | Seller onboarding end-to-end (application → OTP → auto-provision → dashboard) |
| `governance/DECISION-REGISTER.md` | Accepted decisions, conditional gates, open items, ADR index |
| `governance/PAYMENT-OPTIONS-COMPARISON-DEC-100.md` | Comparison of marketplace payment options (seller Razorpay, seller QR / COD, Razorpay Route); no option chosen |
| `governance/ADR-018-SIGNOFF-PACK.md` | The four Finance/Legal questions that gate delivery fees and rider pay |
| `governance/CA-REVIEW-BRIEF-DEC-099.md` | Question list for the CA on three marketplace payment scenarios (seller Razorpay, seller QR / COD, Route): Section 52, the income-tax e-commerce provision, the ₹5 fee, GST, invoicing, refunds, reconciliation |
| `adr/` | ADR-001 … ADR-024, next number ADR-025 (index in `adr/README.md`; ADR-011 physical goods, ADR-012 seller categories and ADR-018 platform delivery fees (deferred, with a Finance/Legal [sign-off pack](governance/ADR-018-SIGNOFF-PACK.md)) are **Proposed**; ADR-013 storefront deployment, ADR-014 optional portal revenue services, ADR-015 seller compliance, ADR-016 delivery promise and ADR-017 automated fulfilment, ADR-019 production runtime infrastructure and ADR-020 fulfilment dispatch plugin are **Accepted** as directions with open gates; ADR-021 and ADR-022 are Accepted or Accepted (direction); ADR-023 fee bearer is **Proposed**, see the index for each status) |
| `adr/ADR-024-saa9vi-shipping-strategy.md` | Saa9vi Shipping strategy: local direct delivery, local fleet partners and national/international courier integrations; commercial terms remain gated |
| `storefront/ROUTES.md` | Storefront route inventory (existing + Phase 2 seller pages) |
| `implementation/PLUGIN-ROADMAP.md` | Every plugin the project needs, its state, dependencies, blockers and build order |
| `implementation/LOGIN-BEFORE-CHECKOUT-PLAN.md` | Implementation plan and verification record for ADR-021 Amendment 1 (login before checkout, Accepted 28 Dec 2026): server and storefront steps, tests, risks, owner questions. Implementation is merged (#104, #105); production release is not yet authorised |
| `implementation/FULFILMENT-DISPATCH-FOUNDATION-PLAN.md` | Proposal (documentation only, no code authorised): plan for the disabled-by-default `FulfilmentDispatchPlugin` foundation and Fulfillment veto (PR A and PR B), with tests, risks and owner questions; limited A/B scope approved in principle (DEC-101 Amendment 1, 28 Dec 2026); coding needs the owner's explicit approval of the amended plan |
| `implementation/FULFILMENT-DISPATCH-ROADMAP.md` | Proposal (documentation only, no code authorised): order of work PR A to PR D, the driver-repository workstream, the fake-driver completion criterion for the Saa9vi side, and the pilot gates that stay open |
| `implementation/DRIVER-SERVICE-CONTRACT-AMENDMENT.md` | Saa9vi owner-approved integration direction for the driver service: proposed ADR-012 Saa9vi profile, service-to-service dispatch API, cancellation semantics, event and handover contracts, worker-marker proof requirements; driver-repository acceptance remains pending |
| `implementation/AI-GUIDE.md` | Step-by-step instructions for completing Phases 1–3 with AI coding agents (prompt templates, acceptance criteria, review checklist) |
| `testing/VENDURE-PLUGIN-TESTING.md` | Proposed Vendure-first procedure and test standard for custom plugins on Vendure 3.9.0; baseline not yet verified by an automated run |
| `testing/PR-B-BASELINE-TEST-PLAN.md` | Proposal (documentation only, nothing approved): detailed test cases, fixtures, assertions, commands and pass/fail criteria for the marketplace baseline suites (PR B) on the e2e harness; migration gate listed separately |
| `testing/seller-verification-e2e.md` | Onboarding verification guide: automated suite, live smoke test, category-assignment checks |
| `implementation/PAYMENT-METHOD-MITIGATION-PLAN.md` | Design directions approved by the owner 29 Dec 2026 (documentation only, no implementation authorised): staged plan for the owner-chosen PaymentMethod mitigation (eligibility checker, detection report, operating rule), open design points and gates |
| `security/PAYMENT-METHOD-CHANNEL-ISOLATION.md` | Finding (documentation and a finding-recording test only, no mitigation chosen): a PaymentMethod created while a seller Channel is active is also in Default and eligible at marketplace checkout; seller-Channel delete only unassigns; options and the owner decision needed |
| `implementation/REVIEW-CONTEXT-SCRIPT-PLAN.md` | Proposal (documentation only, nothing authorised): plan for a local, offline, read-only review-context script (records map, existing-test discovery, tripwires, output format), stages and open points |
| `guides/SERVICE-ENQUIRIES.md` | Service Enquiries guide for Customers, sellers and portal operators, with a status label for every feature (implemented, gated or not implemented) and the gaps that block the end-to-end flow |
| `ops/RUNBOOK.md` | Access points, dashboard proxy, env/secrets inventory, pre-launch checklist |
| `ops/ASSET-STORAGE.md` | S3-compatible asset storage on OCI: live check, copy of existing assets, Cloudflare `/assets` rules, cutover, rollback, credential rotation, recovery |

## Status conventions

- **Accepted:** approved and in effect
- **Conditional:** design selected; blocked pending spike/validation
- **Open gate:** requires owner decision before release
- **Deferred:** intentionally postponed (e.g. phone OTP)
- **Proposed:** written and under review; does not authorise implementation (ADR-011, ADR-012)
- **Implemented / Planned / Not started:** code status as verified against the repository on the stated date, kept separate from decision status

## Governance

1. `architecture/ARCHITECTURE.md` is the canonical architecture reference
2. Material changes require a new ADR or explicit supersession
3. Implementation PRs must link to the relevant ADR
4. Release = `Planned → Implemented → Tested → Production` (PR lists are not completion evidence)
5. ADRs are numbered sequentially; next available: 025 (the index in `adr/README.md` is authoritative)

## Quick links

- Vendure: <https://docs.vendure.io>
- Vendure docs index (LLM-friendly): <https://docs.vendure.io/llms.txt>
- Multi-vendor example: <https://github.com/vendurehq/vendure/tree/master/packages/dev-server/example-plugins/multivendor-plugin>
- BBB API: <https://docs.bigbluebutton.org/development/api/>
- Razorpay payments plugin (reference only, do not copy): <https://github.com/ashishkpaul/saa9vi.com/tree/main/src/plugins/payments>

# Saa9vi Documentation and ADR Baseline

**Baseline date:** 2 December 2026  
**Baseline version:** 1.0  
**Source architecture:** `implementation_plan-01.md` — *Saa9vi Education System — Unified Production Plan v1.1 (Releases 1.0 to 1.2)*  
**Scope:** Unified architecture decisions and ADR drafts covering Releases 1.0, 1.1 and 1.2.

## Purpose

This is a fresh, repository-ready documentation baseline for Saa9vi. It consolidates the approved product and architecture direction into one canonical architecture document and a small set of focused ADRs. It is intended to prevent decisions from being repeatedly reopened and to keep implementation aligned with the agreed Vendure and BigBlueButton boundaries.

This package is documentation only. It does not implement code, create a Git branch, create a pull request, or modify GitHub.

## Document map

| Path | Purpose |
|---|---|
| `architecture/UNIFIED-ARCHITECTURE-BASELINE.md` | Canonical architecture: product boundary, commerce flows, plugins, ownership, security, BBB, roles and Dashboard. |
| `architecture/RELEASE-BASELINE.md` | Release 1.0–1.2 scope, dependencies, exclusions, gates and delivery order. |
| `governance/DECISION-REGISTER.md` | Accepted decisions, conditional decisions, open gates and supersession notes. |
| `adr/README.md` | ADR index and ratification instructions. |
| `adr/ADR-DRAFT-001-native-vendure-seller-channel-tenancy.md` | Native Seller/Channel boundary and four-plugin structure. |
| `adr/ADR-DRAFT-002-seller-provisioning-verification.md` | Transactional native seller provisioning and activation policy. |
| `adr/ADR-DRAFT-003-service-commerce-prepaid-postpaid.md` | Prepaid, postpaid and single-seller checkout. |
| `adr/ADR-DRAFT-004-razorpay-merchant-isolation.md` | Seller/platform merchant separation, secrets, webhooks and Option B spike. |
| `adr/ADR-DRAFT-005-buyer-engagement-and-enquiry.md` | Service enquiries, favorites and verified/buyer-confirmed reviews. |
| `adr/ADR-DRAFT-006-bbb-free-access-meetings-and-usage.md` | Trainer preview, free 1:1, meeting/attendee/moderator semantics and usage. |
| `adr/ADR-DRAFT-007-bbb-rooms-grants-pools-and-recordings.md` | Paid room grants, persistent rooms, server pools and recording security. |
| `adr/ADR-DRAFT-008-dashboard-operations-and-pilos-reference.md` | React Dashboard workspaces, permissions and PILOS functional reference. |

## Status conventions

- **Accepted direction:** explicitly agreed in the product/architecture discussion and used as the baseline.
- **Conditional:** design selected, but implementation cannot proceed until the stated spike or validation passes.
- **Open gate:** value or policy requires an owner decision before the relevant release gate.
- **Deferred:** intentionally excluded from the specified release; not an implicit future commitment.

The ADR draft filenames use temporary `ADR-DRAFT-*` identifiers. Assign final sequential ADR numbers only after checking the repository's current ADR index. This avoids colliding with existing ADRs (including the historical fixed-fee decision currently referred to as ADR-058).

## Governance rules

1. `UNIFIED-ARCHITECTURE-BASELINE.md` is the canonical architecture reference.
2. Release-specific plans add implementation detail; they do not silently change accepted architecture decisions.
3. A material change requires a new ADR or an explicit superseding ADR. Do not edit accepted historical decisions in place without recording supersession.
4. Every ADR must identify its status, owner, validation evidence and affected releases.
5. Implementation PRs must link to the relevant ADR and acceptance tests.
6. A release is complete only when its production exit gates are supported by evidence; a planned PR list is not evidence of completion.
7. Vendure examples and community plugins are patterns, not dependencies. Pin API behavior to the exact version in the repository lockfile.

## Important historical decision

The previous architecture recorded a fixed monthly seller service subscription in ADR-058. The current accepted product direction removes a mandatory recurring Channel subscription. Seller onboarding and marketplace participation are free; paid group-room infrastructure is a separate prepaid, fixed-term add-on. The repository ADR index must be checked and ADR-058 must be explicitly superseded or amended through the repository's normal decision process. This baseline does not silently rewrite ADR-058.

## References

- Vendure documentation: <https://docs.vendure.io/llms.txt>
- Vendure multi-vendor example: <https://github.com/vendurehq/vendure/tree/master/packages/dev-server/example-plugins/multivendor-plugin>
- Vendure Digital Products example: <https://github.com/vendurehq/vendure/tree/master/packages/dev-server/example-plugins/digital-products>
- Vendure Wishlist example: <https://github.com/vendurehq/vendure/tree/master/packages/dev-server/example-plugins/wishlist-plugin>
- Pinelab plugin patterns: <https://github.com/Pinelab-studio/pinelab-vendure-plugins/tree/main/packages>
- Seller verification reference: <https://github.com/avendure/VendurePlugin-seller-verification>
- PILOS functional reference: <https://github.com/THM-Health/PILOS/blob/develop/README.md>
- BigBlueButton API: <https://docs.bigbluebutton.org/development/api/>

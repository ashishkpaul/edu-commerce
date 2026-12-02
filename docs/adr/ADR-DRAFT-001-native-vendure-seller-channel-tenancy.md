# ADR-DRAFT-001 — Native Vendure Seller/Channel Tenancy and Plugin Boundaries

- **Status:** Accepted direction; repository ratification pending.
- **Date:** 2 December 2026.
- **Decision owners:** Product / Architecture.
- **Affected releases:** 1.0, 1.1, 1.2.
- **Supersedes:** Any proposal to introduce a separate Saa9vi Tenant identity/model; does not silently supersede historical ADR files.

## Context

Saa9vi is a multi-seller education services marketplace built on Vendure. The prior designs considered a separate Tenant entity/plugin and tenant ID. Vendure already provides Seller, Channel, Administrator and Role primitives, including Channel-scoped Roles. A duplicate tenant identity would create synchronization and authorization ambiguity.

However, Vendure ChannelAware relations and the Default Channel do not automatically provide complete seller-data isolation. The Default Channel can be used for marketplace discovery across seller catalogues, so private seller-owned records need explicit ownership scoping and resolver authorization.

## Decision

1. Use one native Vendure Seller associated with one seller Channel for the initial Saa9vi model.
2. Use native Administrators and Channel-scoped Roles for seller administrators and moderators who need Admin API access.
3. Do not introduce a `Tenant` entity, `TenantPlugin`, `tenantId`, parallel tenant membership table or independent tenant IAM directory.
4. Implement `ChannelAware` where appropriate, but treat it as a data association mechanism—not a complete security boundary.
5. Every seller-owned custom entity must have an authoritative owner Channel relationship directly or via an immutable parent relationship.
6. Derive the active seller Channel from `RequestContext` for seller operations. Never trust a browser-provided Channel ID as proof of ownership.
7. Enforce object ownership and custom permissions in every resolver/service, including nested reads, exports, mutations and background jobs.
8. Test private entity isolation from the Default Channel and across multiple seller Channels.
9. Use four focused plugins: `SellerMarketplacePlugin`, `RazorpayCommercePlugin`, `BuyerEngagementPlugin`, `BigBlueButtonPlugin`.
10. Plugins communicate through public application services and versioned domain events. No plugin directly writes another plugin's tables.

## Plugin ownership

| Plugin | Ownership |
|---|---|
| `SellerMarketplacePlugin` | Seller provisioning/verification workflow, listings, single-seller order validation, `ServiceEnquiry` and completion reporting |
| `RazorpayCommercePlugin` | Seller/platform payment handlers, secret credential handling, webhook inbox/reconciliation, platform infrastructure Order initiation |
| `BuyerEngagementPlugin` | Favorites, review eligibility, moderation and buyer-facing review state |
| `BigBlueButtonPlugin` | Rooms, grants, sessions, meetings, moderator/attendee intervals, servers/pools, recordings, assets, usage and operations APIs |

## Alternatives considered

- **Separate TenantPlugin/Tenant entity:** rejected because it duplicates native Seller/Channel ownership.
- **Channel ID as the only security check:** rejected because client input and Default Channel context do not prove object ownership.
- **One monolithic Saa9vi plugin:** rejected because it would combine commerce, payments, engagement and live infrastructure into a tightly coupled module.
- **Separate microservices for all plugins:** rejected for the initial architecture; no measured scale/security requirement justifies additional distributed boundaries.

## Consequences

- Vendure native Seller/Channel/Role primitives remain the identity and tenancy foundation.
- Custom entities need deliberate Channel ownership and isolation tests.
- Seller provisioning is still an application workflow if self-registration is enabled; the absence of a TenantPlugin does not remove the need to create native Seller, Channel, Role and Administrator entities.
- Default Channel marketplace queries must not expose private BBB, enquiry, billing or attendance data.
- Plugin event contracts and ownership boundaries must be documented and tested.

## Validation required

- Verify `ChannelService.create()` and automatic role assignment behavior against the exact Vendure version in the repository lockfile.
- Test Default Channel reads and seller-to-seller ID guessing for every private custom entity.
- Test effective Role permissions for Administrators with multiple assigned Roles.
- Test that no `tenantId` or duplicate Tenant membership model is introduced.

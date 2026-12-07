# ADR-001 — Seller/Channel Tenancy and Plugin Boundaries

**Status:** Accepted  
**Date:** 2 December 2026  
**Owners:** Product / Architecture  
**Releases:** 1.0–1.2

---

## Context

Saa9vi is a multi-seller marketplace. Vendure provides Seller, Channel, Administrator, and Role primitives. A duplicate Tenant entity would create synchronization and authorization ambiguity. However, ChannelAware relations and the Default Channel do not automatically provide complete seller-data isolation.

---

## Decision

1. One native Vendure Seller maps to one seller Channel
2. Use native Administrators and Channel-scoped Roles for seller access
3. No Tenant entity, TenantPlugin, or `tenantId`
4. ChannelAware is data association, not complete security boundary
5. Every seller-owned entity has authoritative Channel ownership + permission checks
6. Derive active Channel from RequestContext; never trust client-supplied Channel ID
7. Test isolation from Default Channel and across seller Channels
8. Four focused plugins with explicit ownership:

| Plugin | Owns | Implementation status |
|---|---|---|
| SellerMarketplacePlugin | `SellerApplication` + email-OTP onboarding, seller provisioning, verification, lifecycle (suspend/delete), listings, single-seller checkout validation, ServiceEnquiry | Implemented (ADR-008 — OTP onboarding, auto-provisioning, expiry/purge job, lifecycle audit) |
| RazorpayCommercePlugin | Payment handlers, secrets, webhooks, platform Orders | Planned |
| BuyerEngagementPlugin | Favorites, reviews, moderation | Planned |
| BigBlueButtonPlugin | Rooms, grants, meetings, servers, recordings | Planned |

9. Plugins communicate via public services and versioned events; no cross-plugin table writes

---

## Alternatives considered

- **TenantPlugin:** rejected — duplicates native Seller/Channel
- **Channel ID as only security check:** rejected — doesn't prove ownership
- **Monolithic plugin:** rejected — tight coupling
- **Microservices:** rejected — no measured scale requirement

---

## Consequences

- Vendure primitives remain identity/tenancy foundation
- Custom entities need deliberate Channel ownership tests
- Plugin event contracts must be documented and tested

---

## Validation

- Verify `ChannelService.create()` behavior for exact Vendure version
- Test Default Channel reads and cross-Channel ID guessing
- Test effective Role permissions for Administrators with multiple Roles

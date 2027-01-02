# ADR-001 — Seller/Channel Tenancy and Plugin Boundaries

**Status:** Accepted  
**Date:** 2 December 2026 (amended 7 December 2026 — concrete Channel policy, plugin status; clarified 22 December 2026 — Default Channel as platform context, DEC-097)  
**Owners:** Product / Architecture  
**Releases:** 1.0–1.2

> **Scope note:** this is the edu-commerce ADR-001 (Seller/Channel tenancy and plugin boundaries). The separate `saa9vi-driver-platform` repository has its own ADR-001 (the facts-only boundary) with its own numbering; references to "ADR-001" for the driver platform name that repository explicitly.

---

## Context

Saa9vi is a multi-seller marketplace. Vendure provides native `Seller`, `Channel`, `Administrator`, and `Role` primitives. A duplicate Tenant entity would create synchronization and authorization ambiguity. However, `ChannelAware` relations and the Default Channel do not automatically provide complete seller-data isolation.

Vendure's native model is **many Channels per Seller**, not a strict one-to-one mapping: `Channel.seller` is an optional `ManyToOne` and `Seller.channels` is `OneToMany`. A Channel token selects the active Channel through `RequestContext`, but Channel availability and a user's effective permissions are separate concerns — checking `ctx.channelId` alone is not sufficient authorization proof. **A Channel token is a selector, not a credential:** it may be known to the storefront and to buyers; authorization always comes from the session user's permissions on the target Channel and from server-side ownership checks.

---

## Decision

1. Use native Vendure `Seller` and `Channel` entities. Each marketplace seller is represented by the native Vendure `Seller`; seller Channels are native Vendure `Channel` entities with the Channel's `seller` relation set appropriately. A Seller may own multiple Channels in Vendure. **Saa9vi policy (1.x): exactly one primary seller Channel per Seller**, created only by `SellerProvisioningService` and recorded in `Seller.customFields.primaryChannelId`. This is an application rule, not a database constraint: nothing in Vendure prevents an operator from creating a second Channel for a Seller in the stock Dashboard, so that action is forbidden by runbook and a reconcile check for Sellers with more than one Channel is required. Code relying on the rule: `findSellerChannel`, `SellerReadinessPolicy`, and the payment boundary `singleSellerOrderProcess` (which requires exactly one non-default seller Channel per product). Supporting several Channels per Seller needs a superseding ADR.
2. Use native Administrators, Channel-scoped Roles, and permission checks for seller access.
   - Each seller receives one channel-scoped `Role` per seller Channel (least privilege).
   - Roles are assigned to seller Channels via `Role.channelIds`.
   - Administrators receive their Roles via `Administrator.roleIds`.
   - SuperAdmin is never assigned to seller staff.
   - Effective permissions (across multiple Roles and Channels) are the unit of test — checking only Role-to-Channel relationships is insufficient.
   - Suspension or deletion must revoke active sessions, remove/disable seller Roles, disable API access, and block checkout/listing mutations, while preserving historical Orders and invoices. Old links become inaccessible. *(Status 7 Dec 2026, **superseded by the 18 Dec 2026 re-check that follows**: suspension set `Seller.customFields.status` and audited; listing/payment blocking worked through the readiness policy; session revocation and Role disabling were not implemented; delete was not implemented.)* *(Re-checked against the code 18 Dec 2026, DEC-083: suspension now deletes the sessions of every user holding a Role scoped only to the seller's Channels and detaches those Roles, recording them in the `SellerLifecycleAudit` metadata; reactivation restores them; delete exists and refuses a seller with dependent records. The 7 Dec status text above is out of date; read this note as current. A Role that also covers another Channel is not detached.)*
   - Seller Roles hold **no write access to the shared Facet/Collection taxonomy** (ADR-012 §6).
3. No Tenant entity, TenantPlugin, or `tenantId`.
4. `ChannelAware` is data association, not a complete security boundary.
5. Distinguish four rules for seller-owned data:
   - **Channel association** — the entity belongs to one or more Channels (`ChannelAware` pattern).
   - **Seller association** — the entity belongs to a particular Seller (non-ambiguous ownership relation, ideally Channel/Seller).
   - **Authorization** — the caller holds the required permission on the target Channel.
   - **Relational ownership** — e.g. an order line belongs to a Seller Channel.
   - **Tenant isolation** — cross-Seller reads and writes are impossible in normal application flows; Channel association alone is insufficient.
6. Derive active Channel from the validated Vendure `RequestContext` (`ctx.channelId`); never accept an unauthenticated or unsanitized client-supplied Channel ID as ownership proof. Any seller-owned mutation or read must additionally verify authoritative ownership and the caller's effective permission on the target Channel.
7. Test isolation from Default Channel, cross-Channel ID guessing, cross-Seller reads and writes, suspended Seller access, and multi-Role Administrators.
8. Focused plugins with explicit ownership (four at acceptance; the target is now seven, see the note below the table):

Target layout (**project policy**). Repository status on 7 Dec 2026: only `SellerMarketplacePlugin` is implemented; `CustomerAvatarPlugin` (registered) and `MixedFulfillmentPlugin` (unregistered) existed outside this list; `MixedFulfillmentPlugin` was deleted on 12 Dec 2026 (DEC-064) — see ARCHITECTURE §4.

| Plugin | Owns | Implementation status |
|---|---|---|
| SellerMarketplacePlugin | `SellerApplication` + email-OTP onboarding, seller provisioning, verification, lifecycle (suspend/delete), listings, `SellerCategory` taxonomy mapping (ADR-012), single-seller checkout validation, ServiceEnquiry | Implemented (ADR-008 — OTP onboarding, auto-provisioning, expiry/purge job, lifecycle audit) |
| RazorpayCommercePlugin | Payment handlers, secrets, webhooks, platform Orders | Partly implemented (webhook inbox and recovery, DEC-069; checked against the code 18 Dec 2026) |
| FavoritesPlugin | Private Favorites (the wishlist) | Implemented |
| ReviewsPlugin | Reviews, moderation | Implemented |
| BigBlueButtonPlugin | Rooms, grants, meetings, servers, recordings | Partly implemented: servers, free room, allowance, queued meeting creation and the Dashboard (DEC-077 to DEC-080); join, completion webhook and recordings not built (checked against the code 18 Dec 2026) |

*Updated 12 Dec 2026:* later ADRs add `PortalServicesPlugin` (ADR-014), `FulfilmentDispatchPlugin` (ADR-017, ADR-020) and `AdminSocialAuthPlugin` (ADR-010). The authoritative list, order of work and blockers are in [PLUGIN-ROADMAP §1](../implementation/PLUGIN-ROADMAP.md). The ownership rule (no plugin writes another's tables) is unchanged.

9. Plugins expose services and events through documented project contracts and avoid direct writes to entities owned by another plugin. This is a **project-specific plugin-isolation policy**, not a Vendure core rule — Vendure plugins may share core entities and services, and "public services and versioned events" is stronger than Vendure's built-in conventions require.
10. **Default Channel (clarification, 22 Dec 2026, DEC-097).** The Default Channel is the platform-wide administrative context, not an ordinary seller Channel; seller Channels are individual seller contexts. Vendure's Default Channel holds every *channel-aware* entity, so it does not by itself expose custom entities that are not channel-aware (such as `SellerPickupProfile`): those need an explicit permission checked in the resolver. Seller-facing operations derive the Seller from the active Channel; platform operations name a Seller but require a portal-only permission. Platform-wide visibility does not imply platform-wide mutation. This clarifies how the Default Channel is used; Channel = the Seller's commerce boundary and the rule "no Tenant entity, TenantPlugin or `tenantId`" (items 1 and 3) are unchanged. Detail and developer rules: [ARCHITECTURE §3](../architecture/ARCHITECTURE.md).

---

## Alternatives considered

- **TenantPlugin:** rejected — duplicates native Seller/Channel
- **Channel ID as only security check:** rejected — doesn't prove ownership or Seller authority
- **One-to-one Seller/Channel invariant:** rejected as a database mandate — Vendure's native model supports many Channels per Seller; enforced only where the application requires it
- **Monolithic plugin:** rejected — tight coupling
- **Microservices:** rejected — no measured scale requirement
- **"No cross-plugin table writes" as Vendure rule:** rejected — it is a project policy, not Vendure core behavior

---

## Consequences

- Vendure primitives remain identity/tenancy foundation
- Custom entities need deliberate Channel/Seller ownership and authorization tests
- Plugin event contracts must be documented and tested
- Suspension/deletion behavior must be specified at the entity and session level

---

## Validation

- Verify `ChannelService.create()` behavior: supports `sellerId`, automatically assigns the new Channel to SuperAdmin and Customer roles, emits a `ChannelEvent`, requires valid default language and currency setup.
- Test Default Channel reads and cross-Channel ID guessing.
- Test effective Role permissions for Administrators with multiple Roles and Channels.
- Test cross-Seller reads/writes, suspended Seller access (session revocation, Role removal, API disablement), and preservation of historical Orders/invoices.
- Test that old links for deleted/suspended Sellers become inaccessible.
- Test that a Seller with more than one Channel is detected by the reconcile check, and that the payment boundary rejects a product that resolves to more than one non-default seller Channel.

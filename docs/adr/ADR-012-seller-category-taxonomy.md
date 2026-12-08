# ADR-012 — Seller Category Taxonomy: Collections and Facets Assigned at Provisioning

**Status:** Proposed  
**Date:** 7 December 2026  
**Owners:** Product / Marketplace / Architecture  
**Releases:** 1.0 (registration + provisioning) · 1.1 (propagation and self-service gaps)  
**Extends:** [ADR-008](ADR-008-seller-onboarding-auto-provision.md) · **Related:** [ADR-001](ADR-001-seller-channel-tenancy.md), [ADR-011](ADR-011-physical-goods.md)

---

## Context

The **default Channel** is the marketplace storefront and contains every entity assigned from the seller Channels. Each seller Channel is a separate commerce boundary. A newly provisioned seller Channel (ADR-008) is empty: it has no Collections or Facets, so a seller cannot classify listings consistently and buyers cannot browse by category across sellers.

The requirement: **at registration the seller chooses a category (or a small number of categories), and provisioning assigns the matching Collections and Facets to the seller's Channel.**

### What the repository does today (verified 7 Dec 2026)

- `SellerProvisioningService.provisionFromApplication()` creates Seller, Channel, Role, Administrator, ShippingMethod, StockLocation and audit row in one `withTransaction(superAdminCtx)`. **No category, Collection or Facet step exists.**
- `SellerApplication` and `StartSellerApplicationInput` carry no category.
- The provisioned `seller-owner` Role (`SELLER_OWNER_BASE_PERMISSIONS`) includes the umbrella permissions `CreateCatalog`, `UpdateCatalog`, `DeleteCatalog` **and** `Create/Update/DeleteCollection`, `CreateFacet`, `UpdateFacet`. In Vendure's Admin resolvers, facet and collection mutations are gated by `@Allow(<Verb>Catalog, <Verb>Facet|<Verb>Collection)` — **either** permission is enough, so the Catalog umbrella alone already allows writing Facets and Collections in the seller's Channel. Today this is harmless because no Facet or Collection is assigned to seller Channels; this ADR changes that.

### What Vendure does (verified against core `master`)

| Behaviour | Source | Consequence |
|---|---|---|
| `FacetService.assignFacetsToChannel` assigns the Facet **and all its current FacetValues** to the target Channel | `facet.service.ts` | One call per Facet is enough for existing values |
| `CollectionService.assignCollectionsToChannel` assigns Collections, their assets, and enqueues an apply-filters job | `collection.service.ts` | Collection contents are recalculated; asynchronous |
| Both require the source entities to be **visible in the active Channel** (`findByIdsInChannel(..., ctx.channelId)`) and the caller to hold an update permission on the **target** Channel | same | Run from the default Channel context with the SuperAdmin context already used by provisioning |
| Creating a Facet, FacetValue or Collection calls `assignToCurrentChannel`: it is assigned to the active Channel **and the default Channel only** | `channel.service.ts` | A FacetValue added later to an already-assigned Facet is **not** propagated to seller Channels |
| A single root Collection is shared by all Channels and belongs to the default Channel; `topLevelOnly` means "parent is the root" | `collection.service.ts` | Assign a Collection's ancestors before its children so the tree stays consistent in the seller Channel |
| Items cannot be removed from the default Channel; `removeFacetsFromChannel` can return an in-use error | `facet.service.ts`, `collection.service.ts` | Removal after listings exist needs a check and a defined owner |
| `updateFacet` / Collection updates succeed for any entity assigned to the active Channel when the caller holds the Update permission on it | `facet.service.ts` | **An assigned master Facet is the same row for every seller.** A seller with `UpdateFacet` could rename shared values for the whole marketplace |
| `TaxCategory`, `TaxRate`, `Zone` are not ChannelAware | entities | Not part of this taxonomy |
| `Facet.isPrivate` and `Collection.isPrivate` exist | entities | Available for internal-only classification |

The last row of the second table is a security finding, not a nicety, and it drives decision 6.

---

## Decision

### 1. Two layers, one source of truth each

| Layer | What it is | Owner | Storage |
|---|---|---|---|
| **Seller category** | What kind of seller this is (chosen at registration) | Platform | New `SellerCategory` entity; list of codes on `SellerApplication` and on `Seller.customFields.categoryCodes` |
| **Catalog taxonomy** | The native Collections and Facets that sellers and buyers use to classify and browse listings | Platform (curated), created in the default Channel | Native Vendure `Collection` / `Facet` / `FacetValue` |

A `SellerCategory` is the **mapping** between the two. It does not replace native entities.

### 2. `SellerCategory` entity (SellerMarketplacePlugin)

Platform-level, not ChannelAware (it is configuration, not seller data):

- `code` (unique, immutable slug), `name`, `description`, `position`, `active`
- `allowedClassifications` — subset of `ServiceClassification` this category may list (ties to ADR-003 / ADR-011; e.g. a books category allows only `PHYSICAL_GOODS`)
- `collections` — `ManyToMany` to native `Collection`
- `facets` — `ManyToMany` to native `Facet`

Managed by superadmin in the Dashboard (permission `ManageSellerCategories`). The ADR fixes the *mechanism*; category names are a product decision. Illustrative seed set (for product to confirm or replace):

| Code | Allowed classifications |
|---|---|
| `tutoring-coaching` | `PREPAID_SERVICE`, `POSTPAID_SERVICE` |
| `test-preparation` | `PREPAID_SERVICE`, `POSTPAID_SERVICE` |
| `skill-courses` | `PREPAID_SERVICE`, `POSTPAID_SERVICE` (`DIGITAL_DOWNLOAD` once supported) |
| `books-stationery` | `PHYSICAL_GOODS` |
| `uniforms-apparel` | `PHYSICAL_GOODS` |
| `learning-kits-devices` | `PHYSICAL_GOODS` |

Seeding is done through the superadmin Dashboard page or an idempotent bootstrap script reviewed in a PR. Never by manual DB edits.

### 3. Registration

- `startSellerApplication` input gains `categoryCodes: [String!]!` (minimum 1, maximum `maxSellerCategories`, default 3).
- A new public Shop API query `sellerCategories` returns active categories (`code`, `name`, `description`) for the form. No Collection/Facet IDs are exposed.
- The server validates every code against **active** `SellerCategory` rows; unknown or inactive codes are rejected. Client-supplied category data is never used to select Collections or Facets directly.
- `SellerApplication` stores `categoryCodes`. Reusing an unverified `PENDING_OTP` / `PROVISIONING_FAILED` row **overwrites** them, like `businessName`.
- Storefront `/[locale]/become-a-seller` gets a category multi-select; no category data is placed in the URL or cookie beyond the existing application token.

### 4. Provisioning (inside the existing single transaction)

After the Channel exists (step 2) and before the audit row, add a step inside the same `withTransaction(superAdminCtx)` — the context is the **default Channel**, which satisfies the source-visibility rule:

1. Resolve the union of Facets and Collections of the selected active categories.
2. `FacetService.assignFacetsToChannel(txCtx, { channelId, facetIds })`.
3. `CollectionService.assignCollectionsToChannel(txCtx, { channelId, collectionIds })`, **ancestors first**.
4. Write `categoryCodes` to `Seller.customFields.categoryCodes`.
5. Record assigned Facet and Collection IDs in the `SellerLifecycleAudit` payload.

Failure (missing/deleted master entity, inactive category) **throws**, rolling the whole provisioning back to `PROVISIONING_FAILED` (existing behaviour). Re-application is allowed. Links are validated when a `SellerCategory` is saved so this is an operational error, not a normal path.

Verification required before relying on it (not assumed): that the apply-filters job enqueued by `assignCollectionsToChannel` is dispatched only after the provisioning transaction commits.

### 5. Propagation of later changes (the gap Vendure does not fill)

Because new FacetValues and Collections are **not** auto-assigned to seller Channels:

- `SellerCategoryService.syncChannel(channelId)` — idempotent: re-runs steps 4.1–4.3 for one seller.
- A job `PropagateSellerCategoryJob(categoryCode)` fans out to every Channel whose seller lists that code, one Channel per job item. It is enqueued when a category's links change and on `FacetValueEvent` / `CollectionEvent` for entities linked to a category.
- A nightly reconcile scheduled task (alongside `applicationExpiryScheduledTask`) calls `syncChannel` for drifted sellers. Drift is logged, not silently fixed without an audit entry.

### 6. Taxonomy is platform-owned; sellers do not edit it

- Vendure gates each Facet/Collection mutation with `@Allow(<Verb>Catalog, <Verb>Facet|<Verb>Collection)` (verified in `facet.resolver.ts` and `collection.resolver.ts`), so removing only the granular permissions would **not** stop writes. The `seller-owner` Role therefore **drops** `CreateCatalog`, `UpdateCatalog`, `DeleteCatalog`, `CreateCollection`, `UpdateCollection`, `DeleteCollection`, `CreateFacet`, `UpdateFacet` and keeps `ReadCatalog`, `ReadCollection`, `ReadFacet` plus the granular Product and Asset permissions (`Create/Update/DeleteProduct`, `Create/Update/DeleteAsset`). Product, variant, option-group and asset mutations accept the granular permission as an alternative, so sellers keep full control of their own listings.
- Sellers classify listings by attaching **existing** FacetValues to their Products.
- Reason: assigned master entities are shared rows (see table above); Vendure has no per-entity permission, so removing write permission is the only safe control without overriding core resolvers.
- Consequence: the default Channel's Facet/Collection namespace stays platform-curated, so storefront navigation built from top-level Collections is not polluted by seller-created entries.
- Seller-private taxonomy (if ever needed) requires a separate ADR with an ownership guard.
- Roles already provisioned must be corrected by an idempotent reconcile task using `RoleService.update`, not by manual DB edits. The new permission set is covered by a Role-permission test that asserts the effective union for an Administrator holding the seller Role.

### 7. Category changes after registration

- Adding a category: superadmin mutation `updateSellerCategories(sellerId, categoryCodes)` (`ManageSellerCategories`) → `syncChannel`. Sellers cannot change categories from the Dashboard in 1.x; a seller *request* flow is deferred.
- Removing a category: superadmin only; uses `removeFacetsFromChannel` / `removeCollectionsFromChannel` and **refuses** while any Product in the Channel uses the entity; the in-use result is surfaced, not swallowed.
- Existing sellers (provisioned before this ADR) are backfilled by the same mutation; a platform `uncategorised` category is not created.

### 8. Interaction with listing policy

`ServiceListingPolicy` rejects a classification that is not allowed by **any** of the seller's categories. This is how ADR-011 prevents a coaching seller from publishing physical goods and vice versa.

### 9. Listing-facet policy (seller product classification UX)

Category assignment defines which Facets and Collections a seller Channel contains, but it does not determine which FacetValues are mandatory or suggested for a specific product listing. A separate listing-facet policy bridges the two layers:

**Facet custom fields (platform-managed):**
- `suggestOnProductDetail` (`boolean`): always show this Facet in the product form suggestion panel.
- `suggestOnProductDetailIf` (`FacetValue[]`): show this Facet only when any of the listed FacetValues is already selected on the product.
- These fields are set by platform admins (`ManageSellerCategories`); sellers have no write access.

**Dashboard UX (advisory):**
- The seller Dashboard product page shows a suggestion panel (a custom dashboard block) driven by the above fields.
- It displays relevant Facets for the category, warns on missing mandatory ones, and replaces only the values for the edited Facet while preserving unrelated selections.
- This may be implemented using the Pinelab facet-suggestions plugin as an **implementation reference** (not a required dependency) or an equivalent Saa9vi dashboard block. The plugin itself does not enforce authorisation, ownership, or mandatory-facet constraints; those remain server-side responsibilities.

**Server-side enforcement (authoritative):**
- The Dashboard suggestion panel is advisory. `ServiceListingPolicy` / `ServiceProductValidator` enforce the authoritative rules.
- A product submission is rejected if mandatory facets (defined by the platform) are missing or if any selected FacetValue is not visible in the seller's Channel.
- A seller may attach only FacetValues visible and assigned to their seller Channel. Vendure does not automatically enforce this; server-side checks are required.
- Cross-seller and cross-category FacetValue guessing must be rejected.

**Category propagation and suggestion consistency:**
- When `syncChannel` assigns new Facets to a seller Channel, the corresponding suggestion configuration (facet custom fields) is propagated as part of the same sync. Removing a Facet removes its suggestions.

Example policy for a category:
```
Category: skill-courses
  Always suggested: Course level, Language
  Suggested if "test-preparation" FacetValue selected: Exam type
  Suggested if "school-courses" FacetValue selected: Target grade
```

---

## Alternatives considered

- **Clone Facets and Collections per seller:** rejected — breaks cross-seller filtering in the default Channel, multiplies rows, and makes taxonomy changes unmanageable.
- **Let sellers create their own Facets and Collections (current Role):** rejected for the shared master set — a seller could edit a shared row; and seller-created entries are also assigned to the default Channel, polluting marketplace navigation.
- **Mapping via custom fields on Collection/Facet:** rejected — querying list-typed custom fields is awkward, and the classification link would have nowhere to live.
- **Facet-only category (no new entity):** rejected — needs Collection assignment and `allowedClassifications`.
- **Free-text category at registration:** rejected — cannot drive assignment.
- **Auto-assign everything to every seller:** rejected — defeats the point of category-specific onboarding.

---

## Consequences

- One new entity with two join tables, one `SellerApplication` column, one Seller custom field, one Shop query, one input field, one provisioning step, one propagation job, two admin mutations, one new permission, two Facet custom fields (`suggestOnProductDetail`, `suggestOnProductDetailIf`), one Dashboard block. Migrations through `npx vendure migrate` only.
- The seller Role gets narrower: sellers lose Catalog-umbrella, Facet and Collection write access. This is a visible behaviour change and must be communicated; the Dashboard must be smoke-tested with the reduced Role (product create/edit, assets, variants, option groups).
- The provisioning transaction gets slightly longer and now depends on the taxonomy being healthy.
- Propagation is our code, not Vendure's: it needs tests and monitoring.
- The Dashboard suggestion panel is advisory: mandatory-facet and allowed-FacetValue constraints are enforced server-side, not by the Dashboard component.

---

## Validation

- Unit: category code validation (unknown, inactive, duplicate, over-limit); application re-use overwrites codes.
- Integration (provisioning): after `verifySellerApplicationOtp`, the seller Channel contains the category's Facets (with all values) and Collections (ancestors included); the default Channel still contains them.
- Integration: a missing master entity rolls provisioning back to `PROVISIONING_FAILED` with no Seller/Channel/Role/Administrator left behind.
- Integration: adding a FacetValue to an assigned Facet is **absent** from the seller Channel until `syncChannel` runs, then present.
- Security: a seller Administrator calling `createFacet`, `updateFacet`, `updateFacetValues`, `createCollection`, `updateCollection` or `deleteCollection` is **Forbidden** (including via the `*Catalog` umbrella); a seller can still create, update and delete their own Products, variants, option groups and assets.
- Security: a seller can attach only FacetValues visible in their own Channel to their Products (verify; do not assume Vendure enforces it).
- Security: a seller attempt to attach a FacetValue from a different seller's Channel or a non-assigned Facet is rejected server-side.
- Storefront: seller Channel storefront shows only assigned Collections; default Channel shows all.
- Verify the commit-then-dispatch behaviour of the apply-filters job (decision 4).
- Listing-facet: a product submission with a missing mandatory facet (as defined by `suggestOnProductDetail` and listing policy) is rejected by `ServiceListingPolicy`; Dashboard warning alone is not sufficient.
- Listing-facet: conditional facets appear only after the matching dependency FacetValue is selected; removing the dependency removes the conditional facet suggestion.
- Listing-facet: a seller submitting without mandatory facets is rejected; a seller with stale FacetValues after a category/listing-type change gets them cleared.
- Listing-facet: `syncChannel` updates suggestion configuration consistently with assigned Facets; a removed category removes its suggestion custom-field values.

## Open gates

| Gate | Owner |
|---|---|
| Final category list and names | Product |
| Maximum categories per seller | Product |
| Seller-initiated category change request flow | Product |
| Whether any seller-private taxonomy is needed | Product/Architecture |
| Mandatory vs optional facet policy per category (which facets are required, which are advisory) | Product |
| Facet-suggestion Dashboard block: build in-house or adapt Pinelab facet-suggestions plugin (verify Vendure 3.8.2 compatibility) | Engineering |

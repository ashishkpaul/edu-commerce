# ADR-004 — Buyer Engagement: ServiceEnquiry, Favorites, and Reviews

**Status:** Accepted (amended 11 December 2026: logged-in reviewers only, see "Who may review"; amended 14 December 2026: favorites detail, see "Favorites"; amended 15 December 2026: reviews implemented, see "Reviews: implementation")  
**Date:** 2 December 2026  
**Owners:** Product / Marketplace / Privacy  
**Releases:** 1.0–1.1

---

## Context

Buyer engagement has three distinct purposes: privately saving listings, asking sellers to make contact, and reviewing after completed interaction. These must not be conflated.

---

## Decision

### Favorites

- Private buyer bookmarks
- No seller notification
- No purchase intent or review eligibility

**Detail added 14 December 2026 (DEC-070).** This is the wishlist. The storefront may label it "Wishlist"; the code and the docs call it Favorites, and there is one feature and one table, not two.

- Owned by `FavoritesPlugin` (`apps/server/src/plugins/buyer-engagement/favorites`, DEC-075). It is not part of `SellerMarketplacePlugin`, and it shares nothing with `ReviewsPlugin`.
- One row per Customer and Product, enforced by a unique index. It is Product-level, not variant-level, because goods and services are both Products (ADR-003) and a variant is chosen at purchase.
- Logged-in Customers only. The Customer comes from the session (`ctx.activeUserId`), never from an argument. Shop API only: no Admin API field and no seller Role permission.
- The entity is **not** Channel-aware. Favorites are a private buyer record, so no Channel scoping can expose them to a seller, and the plugin makes no Channel-aware query over them.
- Add and remove are idempotent (adding twice or concurrently leaves one row); the list is paged; a Customer has a maximum number of favorites (plugin option, default 500).
- The list hides Products that are disabled, deleted or not visible in the active Channel. The row is kept, so the Product reappears if it returns.
- Nothing aggregates favorites: no "N buyers saved this" counts, no seller report, no event the seller plugin listens to.
- Favorites are removed when the Customer is deleted. Vendure soft-deletes Customers, so the plugin removes the rows on the Customer `deleted` event; a database cascade alone would not fire.
- **Not decided, so not built:** guest favorites kept in the browser and merged on login, and buyer notifications (price drop, back in stock). Each needs its own decision.

### ServiceEnquiry

- Canonical entity owned by SellerMarketplacePlugin
- Server derives seller Channel from Product/listing (not browser input)
- Persist before notification; notification via durable job
- States: `NEW → ACKNOWLEDGED → CONTACTED → CONVERTED | CLOSED`
- `CONVERTED` = buyer and seller agreed; does not prove external payment
- Stores only required contact fields, consent version, timestamps, audit

### Review eligibility

**General rule:**
- Review eligibility is evaluated per purchased order line and quantity, not per aggregate Order state.
- A review requires a settled eligible purchase and evidence that the purchased quantity was delivered or completed.
- Vendure's `Delivered` state is a workflow state transition, not independent proof of delivery. The release must specify who or what may set it and what evidence is required.

**Prepaid services:**
- Eligibility after service-specific completion evidence. A physical shipment's `Delivered` state is usually not the right completion signal for a lesson, tutoring session, or other service.
- **Decided 16 Dec 2026 (DEC-076): a prepaid service is reviewable once the buyer has attended a live session of the order line.** The session provider (the planned `BigBlueButtonPlugin`) publishes `ServiceSessionAttendedEvent` (`src/contracts`, payload version 1: attendance id, Customer, seller Order line, Product, Channel, session reference, seconds attended). `ReviewsPlugin` stores it in its own table `review_attendance_evidence` and sums the seconds per Customer and order line. The buyer needs at least 10 minutes in total (`REVIEWS_MIN_ATTENDED_SECONDS`, default 600), so joining and leaving does not count. A `Delivered` Fulfillment is not attendance, a seller report is not attendance, and another Customer's attendance never counts. Payment must still be `Settled`. The label is "Verified Purchase" because the payment is visible to Saa9vi.
- Until the session provider exists nothing publishes the event, so prepaid services report `NOT_ATTENDED`.

**Prepaid physical goods ([ADR-011](ADR-011-physical-goods.md) — Proposed):**
- Eligibility when:
  1. The relevant payment is settled and the line is not cancelled.
  2. The full purchased quantity of the OrderLine is covered by FulfillmentLines whose Fulfillment is in `Delivered`.
  3. For a multi-seller aggregate checkout (ADR-013), evaluate the split seller Order/line, not the aggregate Order state. Fulfillments are created on seller Orders, whose OrderLines are copies of the aggregate's with different IDs, so reviews must reference the seller Order line.
- Decide whether seller/admin confirmation via `manual-fulfillment` is sufficient, or whether Saa9vi requires carrier tracking integration/webhook or buyer confirmation. A tracking code alone is not delivery proof. (ADR-017 proposes recorded delivery-evidence levels per fulfilment lane.)
- Vendure's `manual-fulfillment` handler records a tracking code and shipping method but does not interact with external carriers. Admin/staff manually transition Shipped → Delivered from the Dashboard.
- Label: **"Verified Purchase"** — payment is Saa9vi-visible.

**Postpaid:**
- Eligibility after seller reports completion + buyer confirms via single-use expiring token
- Seller cannot confirm on buyer's behalf
- Disputed completion not review-eligible until resolved
- One enquiry → at most one review eligibility
- Label: **"Buyer-confirmed service completion — payment not verified by Saa9vi"**
- Never display "Verified Purchase" for postpaid

### Who may review (amended 11 December 2026, DEC-060)

- **Only a logged-in storefront customer can create, edit or delete a review.** The review mutations require an authenticated Customer session (`@Allow(Permission.Authenticated)` plus a check that `ctx.activeUserId` resolves to a Customer); an anonymous call fails and writes nothing. Reading approved reviews and their aggregate rating stays public.
- **The same rule covers products and services.** The review targets the listing (Product) the buyer purchased or enquired about. Eligibility differs by listing type, as above; the login requirement does not.
- **Email-link reviews are not allowed.** A review request email may take the buyer to the storefront, where they must log in; a token alone never submits a review.
- **Postpaid:** the confirmation token only proves completion (above). The review is submitted by a logged-in Customer whose id equals `ServiceEnquiry.buyerCustomerId`. An enquiry made as a guest (`buyerCustomerId` null) is not review-eligible until the buyer logs in and claims it (see Open gates).
- One review per eligible order line (or per eligible completed enquiry), enforced by a unique database index. The review's Channel is derived server-side from the listing's seller Channel, never from client input.

### Plugin ownership

- SellerMarketplacePlugin: ServiceEnquiry lifecycle
- ReviewsPlugin: Review eligibility, moderation, buyer-facing labels
- FavoritesPlugin: private Favorites (the wishlist)
- Both live under `apps/server/src/plugins/buyer-engagement/` as two independent Vendure plugins (DEC-075). Neither imports the other, and neither imports another custom plugin.
- Communication via versioned `ServiceEnquiry*` events

### Reviews: implementation (15 December 2026, DEC-072, DEC-074)

Reviews live in `ReviewsPlugin` (`apps/server/src/plugins/buyer-engagement/reviews`), separate from `FavoritesPlugin`. What the rules above became in code:

- **Data.** `product_review` is Channel-aware and keeps a scalar `channelId`. `channelId` is the listing's seller Channel, taken from the purchased order line or the completed enquiry; the review is also assigned to the Default Channel, so a seller sees its own reviews and the operator sees all of them. Exactly one of `orderLineId` and `serviceEnquiryId` is set, and each has a unique index, so a second review (or a concurrent one) fails in the database. `product_review_report` has one row per buyer and review. `product_review_audit` is append-only and holds ids and states only.
- **Server decides.** The Customer comes from the session. The Product, Channel and evidence kind come from the eligibility verdict. The author name is a snapshot such as "Asha K.". None of them is an input field.
- **Goods** (per order line, on the split seller Order): the Order is placed and not cancelled, a payment of the Order or its aggregate is `Settled`, and `Delivered` Fulfillments cover the full remaining quantity with evidence at or above the minimum for their handler (ADR-017 section 5: the manual lane accepts `SELLER_REPORTED`, providers need `CARRIER_REPORTED`, the local hub needs `VERIFIED_HANDOVER`, `ADMIN_OVERRIDE` is never accepted). `Shipped`, and an Order in `Delivered`, are not evidence. An unknown handler with no evidence record fails closed.
- **Prepaid services** (DEC-076) need an attended live session: at least `REVIEWS_MIN_ATTENDED_SECONDS` (default 600) in total over the order line's sessions, recorded from `ServiceSessionAttendedEvent`. Delivery is not attendance.
- **Digital downloads** are not reviewable yet: their fulfillment handler records no delivery evidence, so switching them on in `REVIEWS_FULFILLMENT_BACKED_CLASSIFICATIONS` would still reject every download. The rule is open.
- **Refunds** (DEC-076): a line refunded in full is not reviewable (`LINE_REFUNDED`), whatever its delivery or attendance. A full refund is refund lines covering the line's quantity (on the seller line, or its unambiguous counterpart on the buyer's aggregate Order), or refunds that add up to the whole payment. `Pending` and `Settled` refunds count, a `Failed` one does not. A partly refunded line stays reviewable. A review already published is not withdrawn when a refund happens later; moderation handles that.
- **Postpaid** reads the authoritative `ServiceEnquiry` by entity name at submit time: status `REVIEW_ELIGIBLE`, `buyerConfirmedAt` set, `buyerCustomerId` equal to the session Customer. A disputed enquiry is not eligible; a guest enquiry reports "not found". The label is the postpaid disclosure above and never "Verified Purchase".
- **Reason codes.** Eligibility always returns a code (`ELIGIBLE`, `NOT_DELIVERED`, `PARTIALLY_DELIVERED`, `DELIVERY_EVIDENCE_INSUFFICIENT`, `CLASSIFICATION_NOT_REVIEWABLE`, `COMPLETION_DISPUTED`, `NOT_ATTENDED`, `ATTENDANCE_TOO_SHORT`, `LINE_REFUNDED`, `ALREADY_REVIEWED`, and so on), so the storefront can say why a review is not available. Another Customer's order line and a missing one both return `TARGET_NOT_FOUND`.
- **Moderation.** A review starts `PENDING`. States are `PENDING`, `APPROVED`, `REJECTED` and `REPORTED`. Only `APPROVED` reviews are public and counted. An author edit returns a review to `PENDING`. A seller Role moderates and replies in its own Channel only (a review of another Channel is "not found"), may add one public reply to an approved review, and cannot change a review the operator decided on. Rejecting needs a reason that the buyer never sees.
- **Aggregates.** `Product.reviewSummary` (count, average, distribution) is computed from approved reviews only, cached per Channel and Product, and cleared by tag after every change that can affect it. The default cache is per process, so another process can serve the old value until `summaryCacheTtlSeconds` (default 60).
- **Events.** `ReviewSubmittedEvent` and `ReviewApprovedEvent` (version 1, in `src/contracts`) carry identifiers only. Nothing in this plugin imports another custom plugin, and the seller plugin grants the review permissions to seller roles by name.
- **Customer deletion.** Reviews are anonymised by default (`REVIEWS_CUSTOMER_DELETION_POLICY=DELETE` removes them). Retention is a Legal decision (DEC-074 item 3, still open). The other review policy choices (seller moderation, report threshold, edit and reject rules) were accepted by the owner on 20 December 2026. The open retention rule blocks only opening review submission to real customers; public display of approved reviews stays as this ADR states. A server-side gate (`REVIEWS_SUBMISSION_OPEN`, closed by default in production, DEC-095) enforces it.

---

## Alternatives considered

- **Favorite notifies seller:** rejected — private bookmarks
- **Enquiry creates Order:** rejected — not a purchase
- **Enquiry alone = review eligibility:** rejected — doesn't prove service
- **Seller self-confirms completion:** rejected — buyer must confirm

---

## Consequences

- One enquiry record with clear ownership
- Buyer privacy improved; seller receives only necessary info
- Postpaid review wording must not imply payment verification

---

## Open gates

- Consent/notice version and retention for enquiry contacts
- Postpaid confirmation token expiry
- Dispute resolution procedure
- Minor/guardian workflows legal review
- **Physical goods review:** decide whether seller/admin `Delivered` transition via `manual-fulfillment` is sufficient for review eligibility, or whether a carrier-webhook-confirmed `Delivered` or buyer confirmation is required (ADR-011 §8). *Implementation default (DEC-072):* ADR-017 section 5 decides the minimum evidence per lane and closes this gate; the code follows it and `minimumEvidenceByHandler` can tighten it
- **Guest enquiry claim:** whether a guest enquiry can become review-eligible after the buyer logs in and proves the same verified email, and how long that claim stays open (the default until decided: not eligible; implemented, a guest enquiry reports "not found")
- **Prepaid service completion:** define the service-specific completion record (seller-reported completion + buyer confirm/dispute, or other workflow), who sets it, and how it is stored in Vendure (ADR-004 open). *Implementation default (DEC-072):* prepaid services and downloads are not reviewable until this is decided

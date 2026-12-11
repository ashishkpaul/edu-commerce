# ADR-004 — Buyer Engagement: ServiceEnquiry, Favorites, and Reviews

**Status:** Accepted (amended 11 December 2026: logged-in reviewers only, see "Who may review")  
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
- Define the completion workflow: session scheduled/completed, seller reports completion, buyer confirms or disputes it, and what Vendure entity records it.
- If you represent service delivery with a Vendure Fulfillment, document what `Delivered` means for that service, who is allowed to set it, and what evidence is required.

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
- BuyerEngagementPlugin: Review eligibility, moderation, buyer-facing labels
- Communication via versioned `ServiceEnquiry*` events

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
- **Physical goods review:** decide whether seller/admin `Delivered` transition via `manual-fulfillment` is sufficient for review eligibility, or whether a carrier-webhook-confirmed `Delivered` or buyer confirmation is required (ADR-011 §8)
- **Guest enquiry claim:** whether a guest enquiry can become review-eligible after the buyer logs in and proves the same verified email, and how long that claim stays open (the default until decided: not eligible)
- **Prepaid service completion:** define the service-specific completion record (seller-reported completion + buyer confirm/dispute, or other workflow), who sets it, and how it is stored in Vendure (ADR-004 open)

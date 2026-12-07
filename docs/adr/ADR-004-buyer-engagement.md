# ADR-004 — Buyer Engagement: ServiceEnquiry, Favorites, and Reviews

**Status:** Accepted  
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

**Prepaid (services):**
- Eligibility after verifiable fulfillment/completion

**Prepaid (physical goods, [ADR-011](ADR-011-physical-goods.md) — Proposed):**
- Eligibility after a Fulfillment of the Order reaches `Delivered`
- Payment is Saa9vi-visible, so the "Verified Purchase" label is permitted

**Postpaid:**
- Eligibility after seller reports completion + buyer confirms via single-use expiring token
- Seller cannot confirm on buyer's behalf
- Disputed completion not review-eligible until resolved
- One enquiry → at most one review eligibility
- Label: **"Buyer-confirmed service completion — payment not verified by Saa9vi"**
- Never display "Verified Purchase" for postpaid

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

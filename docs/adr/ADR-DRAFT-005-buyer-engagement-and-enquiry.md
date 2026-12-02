# ADR-DRAFT-005 — Buyer Engagement: Service Enquiries, Favorites and Reviews

- **Status:** Accepted direction; exact evidence/consent details remain policy gates.
- **Date:** 2 December 2026.
- **Decision owners:** Product / Marketplace / Privacy.
- **Affected releases:** 1.0 and 1.1.

## Context

Buyer engagement has three distinct purposes: privately saving a listing, explicitly asking a seller to make contact, and reviewing a service after a completed interaction. These actions must not be conflated.

## Decision

### Favorites

- Favorites/wishlist are private buyer bookmarks.
- Favoriting does not create a lead, enquiry or seller notification.
- Favorites do not prove purchase intent, service use or review eligibility.

### Service enquiry

- `ServiceEnquiry` is the canonical entity, owned by `SellerMarketplacePlugin`.
- The server resolves the owner Channel through the Product/listing relationship; browser-provided seller IDs/emails/Channel IDs are not authoritative.
- Persist the enquiry before dispatching email notification.
- Notification uses a durable job and is retryable/idempotent.
- Suggested states: `NEW -> ACKNOWLEDGED -> CONTACTED -> CONVERTED | CLOSED`.
- `CONVERTED` means buyer and seller agreed to proceed; it does not prove external payment.
- The enquiry stores only contact fields required for follow-up, message, consent/notice version, timestamps, status and audit history.

### Review eligibility

- Prepaid review eligibility is created only after verifiable service fulfillment/session completion.
- Postpaid review eligibility is introduced only after seller reports service completion and the buyer confirms through a single-use, expiring token sent to the original enquiry contact.
- Seller cannot confirm completion on behalf of the buyer.
- A disputed completion is not review-eligible until resolved by the approved process.
- One enquiry creates at most one postpaid review eligibility.
- Postpaid review display must state: **“Buyer-confirmed service completion — payment not verified by Saa9vi.”**
- Never display “Verified Purchase” or verified payment for a postpaid service settled externally.

### Plugin ownership

- `SellerMarketplacePlugin` owns `ServiceEnquiry` and its source state transitions.
- `BuyerEngagementPlugin` owns review eligibility, review submission/moderation and buyer-facing labels.
- Plugins communicate through versioned `ServiceEnquiry*` events; no cross-plugin table writes.

## Alternatives considered

- **Favorite notifies seller:** rejected; favorites are private and should not create unsolicited leads.
- **Enquiry creates an Order:** rejected; postpaid interest is not a purchase.
- **Enquiry alone qualifies for review:** rejected; it does not prove a service took place.
- **Seller self-confirms buyer completion:** rejected; confirmation must come from the buyer contact on the original enquiry.

## Consequences

- There is one enquiry record and clear ownership.
- Buyer privacy is improved; seller receives only the information necessary to respond.
- Postpaid review wording must not imply payment verification.
- Token expiry, single-use, rate limiting and dispute handling require tests.

## Open gates

- Exact consent/notice version and retention period for enquiry contacts.
- Postpaid completion confirmation token expiry.
- Dispute review procedure and responsible portal role.
- Legal review of buyer contact and minor/guardian workflows.

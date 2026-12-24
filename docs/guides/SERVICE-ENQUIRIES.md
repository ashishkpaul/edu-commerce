# Service Enquiries — Guide for Customers, Sellers and Portal Operators

**Checked against the repository:** 24 December 2026 (`main` at d9db481, Vendure 3.9.0).
**Authority:** [ADR-003](../adr/ADR-003-service-commerce.md), [ADR-004](../adr/ADR-004-buyer-engagement.md), ARCH-008, DEC-006, DEC-008, DEC-072, DEC-095 and the `SellerMarketplacePlugin` code (`enquiries/`, `api/`, `dashboard/pages/service-enquiries/`, `dashboard/pages/postpaid-disputes/`).
**Purpose:** explains the intended workflow and, for each part, whether it can be used today. It is a reference, not a release announcement; the status labels below decide what may be promised to users.

## Terms

- **Portal operator:** Saa9vi staff who run the marketplace (the Default Channel administrators).
- **Seller:** a marketplace seller with its own Channel and Dashboard login.
- **Customer:** the seller's buyer (a Vendure Customer, or a guest with no account). Code and APIs say "buyer" (`buyerName`, `buyerCustomerId`); this guide says Customer.

## Status labels

| Label | Meaning |
|---|---|
| **Implemented** | In the code and usable without any further setting |
| **Implemented, gated** | The backend exists, but a configuration setting or an open decision stops it being used |
| **Not implemented** | No working code, or the path does not complete end to end |

## 1. What a Service Enquiry is

A `ServiceEnquiry` is the record for a **postpaid service** (`POSTPAID_SERVICE` listing). A Customer expresses interest, the seller follows up, and **payment is agreed and settled directly between Customer and seller, outside Saa9vi**.

It is not for physical-product availability questions, and not for seller onboarding or portal-admin contact.

| Listing classification | Behaviour |
|---|---|
| `POSTPAID_SERVICE` | Enquiry-based contact (this guide) |
| `PREPAID_SERVICE` | Normal prepaid cart and checkout; not an enquiry |
| `PHYSICAL_GOODS` | Not part of this feature. Held behind the proposed ADR-011 (DEC-030/032) and the `canListPhysicalGoods` readiness check |
| `DIGITAL_DOWNLOAD` | Not supported in Release 1.0 (rejected until secure delivery exists) |

**Settlement notice.** Each postpaid listing carries a public `postpaidNotice` field, defaulting to: *"Payment is agreed and settled directly between buyer and seller outside Saa9vi. Saa9vi does not collect or verify external postpaid payments."* The seller can edit the text per listing. It is shown wherever a storefront displays the field; no storefront page displays it yet.

Rules that always hold (ARCH-008, ADR-003):

- An enquiry never creates an Order, Payment or Fulfillment.
- The seller Channel is derived on the server from the listing, never from browser input.
- A postpaid listing is blocked from cart and checkout; the only path is an enquiry.
- Saa9vi does not collect, verify or take a commission on postpaid payments.

## 2. Status by feature

| Feature | Status | Notes |
|---|---|---|
| Submit an enquiry (`submitServiceEnquiry`, public Shop API, guests allowed) | **Implemented** (API) | Rate-limited, validated on the server |
| Enquiry form on the storefront listing page | **Not implemented** | No storefront code calls the enquiry API. Customers cannot submit an enquiry from the storefront today |
| Email to the seller on a new enquiry | **Implemented** | Needs the seller's contact email and a working email transport. The Customer gets no confirmation email |
| "My enquiries" list (`myServiceEnquiries`, logged-in Customer) | **Implemented** (API) | No storefront page for it |
| Seller Dashboard: list, detail, acknowledge, contacted, converted, close, audit notes | **Implemented** | Marketplace → Service Enquiries |
| Seller reports completion; Customer confirms or disputes; portal resolves disputes | **Implemented, gated** | Off until `enablePostpaidCompletionWorkflow` is turned on (default `false`; `vendure-config.ts` does not set it) |
| Customer receives the completion confirmation link | **Not implemented** | See section 4: nothing sends the link |
| Storefront page where a Customer opens the link to inspect, confirm or dispute | **Not implemented** | The three Shop API calls exist (`inspectPostpaidCompletionToken`, `confirmPostpaidCompletion`, `disputePostpaidCompletion`); no storefront page uses them |
| Expiry job closing enquiries whose confirmation link expired | **Implemented** | Runs hourly at minute 15; only has an effect once the workflow is enabled |
| Review eligibility after a confirmed completion | **Implemented, gated** | Needs the completion workflow, and reviews stay closed in production (`REVIEWS_SUBMISSION_OPEN`, DEC-095, Legal retention gate in DEC-074 item 3) |
| Guest enquiry claimed after login so it can become review-eligible | **Not implemented** | Open ADR-004 gate. A guest enquiry is not review-eligible and the review path reports "not found" |
| Portal "Postpaid Disputes" queue (Dashboard) | **Implemented, gated** | Lists disputes across sellers; empty until the completion workflow is on |

## 3. Customer guide

### 3.1 Submitting an enquiry — API implemented, storefront form not implemented

The intended steps: open a postpaid service listing, fill in name, email, optional phone and a message, and submit. No account is needed; a logged-in Customer's enquiry is linked to the account, a guest's is not (`buyerCustomerId` stays empty). The seller is emailed the enquiry code (for example `ENQ-3F2A9C1B`).

The mutation is `submitServiceEnquiry(input: SubmitServiceEnquiryInput!)` with `productId` and `productVariantId` (optional), `buyerName`, `buyerEmail`, `buyerPhone` (optional) and `message`. The server validates the listing and variant and takes the seller and Channel from the listing. A successful call creates an `ENQ-…` code and snapshots the listing's pricing display mode and indicative price (section 5.5).

The mutation exists, but until a storefront form is built this can only be exercised through the API.

An enquiry is refused when:

| Reason | Meaning |
|---|---|
| Listing is not `POSTPAID_SERVICE` | Prepaid items go to the cart |
| Listing or variant is disabled | The seller paused it |
| Seller is not verified and active | The seller cannot take enquiries yet |
| Rate limit | Default 10 submissions per 10 minutes per IP and per email, and 30 per product; wait and retry |

### 3.2 Tracking enquiries — API implemented

A logged-in Customer can list their own enquiries through `myServiceEnquiries(skip, take)` (default 25 per page, at most 100). A guest has no list. Statuses are shown in section 7.

### 3.3 Confirming a completed service — implemented, gated; delivery of the link not implemented

Intended flow once the completion workflow is on: when the seller reports the service complete, the Customer is given a single-use confirmation link (valid 30 days by default) and can:

- **Confirm** → the enquiry becomes `REVIEW_ELIGIBLE`.
- **Dispute** (category and reason) → the enquiry becomes `UNDER_REVIEW` for portal staff; no review is possible unless the portal resolves it that way.

The inspect call returns the review label **"Buyer-confirmed service completion — payment not verified by Saa9vi"**, which a review earned this way carries; it is never "Verified Purchase". Confirmation proves the Customer confirmed the service was completed. It does not prove payment was made.

**Gaps:** no code delivers the link to the Customer, and no storefront page exists to open it (section 4). Until both are built, a Customer has no way to reach the confirm or dispute step even when the workflow is switched on.

A guest enquiry cannot become review-eligible (open ADR-004 gate).

## 4. Known gaps that block the end-to-end flow

1. **No storefront enquiry form** (section 3.1).
2. **The buyer confirmation link is never delivered.** When a seller reports completion, the server creates the token and queues a notification job, but the job only writes a log line, and no email handler for the completion event is registered (only the seller's new-enquiry email is). The raw token is not shown to the seller either. Re-reporting is not a workaround: a `COMPLETION_REPORTED` enquiry cannot be reported again, and an expired one is closed for good.
3. **No storefront page** to open the link, inspect the completion report and confirm or dispute it.
4. **No Customer receipt email** when an enquiry is submitted.
5. **Guest claim** (ADR-004 open gate).

These are documentation findings only; this guide proposes no code change. Closing them needs its own plan and owner approval. **Recommendation: keep `enablePostpaidCompletionWorkflow` off in production until items 2 and 3 are built and verified end to end.**

## 5. Seller guide (Dashboard)

### 5.1 Where it lives

- **Menu:** Marketplace → Service Enquiries (`/dashboard/marketplace/enquiries`); each enquiry has a detail page.
- **Scope:** the list shows only the active seller Channel's enquiries. On the **Default Channel the list is empty by design**; portal staff use Postpaid Disputes instead.
- "0 of 0" normally means no Customer has submitted an enquiry yet (which, today, can only happen through the API).

### 5.2 The list

| Element | Behaviour |
|---|---|
| Columns | Code (opens the enquiry), Status, Pricing, Indicative price, Buyer, Email, Phone, created time; columns can be hidden or reordered |
| Default order | Newest first |
| Search | Code, buyer name or email |
| Filter | A Status filter and the column filters; paging with a rows-per-page choice. Sorting, searching and filtering run on the server |
| Channel switch | The page reloads for the new Channel (DEC-092), so one seller's rows never show under another |

### 5.3 Actions

| From status | Action | Result | Needs |
|---|---|---|---|
| `NEW` | Acknowledge (optional internal note) | `ACKNOWLEDGED` | `ManageSellerEnquiries` |
| `NEW`, `ACKNOWLEDGED` | Mark contacted | `CONTACTED` | `ManageSellerEnquiries` |
| `ACKNOWLEDGED`, `CONTACTED` | Mark converted | `CONVERTED` (agreement reached; says nothing about payment) | `ManageSellerEnquiries` |
| `ACKNOWLEDGED`, `CONTACTED`, `CONVERTED` | Report completion and request Customer confirmation (optional summary) | `COMPLETION_REPORTED`, token issued | `ReportPostpaidCompletion` **and** the workflow setting on (gated) |
| Any status except `CLOSED` and `REVIEW_SUBMITTED` | Close | `CLOSED` (final) | `ManageSellerEnquiries` |

The server's state machine has the final say: a button can appear for a status the server then refuses (for example Close on `BUYER_CONFIRMED`), and the page shows the server's message. Notes are internal audit notes (`ServiceEnquiryAudit`: actor, from and to status, time); Customers never see them.

### 5.4 Prerequisites

- The seller is `ACTIVE` with a verified contact email (`canAcceptPostpaidEnquiries`).
- The listing's `serviceClassification` is `POSTPAID_SERVICE`.
- New sellers get the enquiry permissions when provisioned. **Existing seller Roles need one `reconcileSellerOwnerRoles` run after deployment** ([RUNBOOK](../ops/RUNBOOK.md)).

### 5.5 Pricing snapshot

Each enquiry stores the listing's pricing display mode (`FIXED`, `FROM`, `INDICATIVE` or `ON_REQUEST`) and its indicative price text as they were when the enquiry was submitted. It records what the listing showed. It is not a Customer-proposed price, a quotation or the agreed amount, and no quotation or final-price record exists in this feature.

## 6. Portal operator guide

### 6.1 Postpaid Disputes — implemented, gated

- Marketplace → Postpaid Disputes. Needs `ReviewPostpaidCompletionDisputes`, which is never granted to seller Roles.
- Lists disputed enquiries (`UNDER_REVIEW`, and `BUYER_DISPUTED`) across all seller Channels, with a detail page.
- **Resolve dispute** needs resolution notes and one choice:
  - approve review eligibility → `REVIEW_ELIGIBLE`;
  - do not approve → `CLOSED`.
- The record keeps category, reason, resolver, time and notes.
- The queue stays empty until the completion workflow is enabled and a Customer can reach the dispute step (section 4).

### 6.2 Read APIs

`serviceEnquiries`, `serviceEnquiry` and `serviceEnquiryAudits` are Channel-scoped (empty or refused on the Default Channel by design). `disputedPostpaidEnquiries` is the cross-seller portal view.

## 7. Lifecycle

```
NEW ──► ACKNOWLEDGED ──► CONTACTED ──► CONVERTED
 │            │              │             │
 └────────────┴──────────────┴─────────────┴──► CLOSED (final)

Completion workflow (gated):
ACKNOWLEDGED / CONTACTED / CONVERTED ──report──► COMPLETION_REPORTED
COMPLETION_REPORTED ──Customer confirms──► REVIEW_ELIGIBLE ──review submitted──► REVIEW_SUBMITTED
COMPLETION_REPORTED ──Customer disputes──► UNDER_REVIEW ──portal resolves──► REVIEW_ELIGIBLE | CLOSED
COMPLETION_REPORTED ──link expires (hourly job)──► CLOSED
```

`CLOSED` and `REVIEW_SUBMITTED` are final. Every change is audited, and `ServiceEnquiryStateMachine` rejects anything else. `BUYER_CONFIRMED` and `BUYER_DISPUTED` exist as statuses but the current confirm and dispute paths go straight to `REVIEW_ELIGIBLE` and `UNDER_REVIEW`.

## 8. Settings

| Setting | Default | Effect |
|---|---|---|
| `enablePostpaidCompletionWorkflow` (plugin option) | `false` | Report-completion, confirm, dispute and dispute-resolution calls are refused until it is enabled |
| `REVIEWS_SUBMISSION_OPEN` | Closed in production | Customers cannot submit reviews (DEC-095); the enquiry workflow itself is unaffected |
| `buyerConfirmationTtlDays` | 30 | Life of the confirmation link before the hourly job closes the enquiry |
| `rateLimits.enquirySubmission` | 10 per 10 minutes | Per IP and per email; the per-product limit is three times this (30) |
| `rateLimits.confirmationAttempt` | 10 per 15 minutes | Confirm, dispute and link inspection |

## 9. Troubleshooting

- **Empty list:** no enquiry yet, or the Default Channel is selected.
- **No Report completion button:** the workflow setting is off, the seller lacks `ReportPostpaidCompletion`, or the status does not allow it.
- **A Customer's confirmation link does not work, or never arrived:** the link is not delivered today (section 4). An expired link cannot be re-issued; the enquiry is closed.
- **An enquiry was closed unexpectedly:** the hourly job closes `COMPLETION_REPORTED` enquiries whose link has expired.
- **A seller seeing another seller's enquiries:** not possible; every lookup filters on the active Channel and a foreign id reads as "not found".

## 10. Readiness checklist (before calling the feature production-ready)

- [ ] Storefront enquiry form calls `submitServiceEnquiry` and shows a clear result.
- [ ] A seller receives the new-enquiry email, and the seller can manage the enquiry in the right Channel.
- [ ] Customer receipt email, if it is introduced.
- [ ] Completion link delivery implemented, and a storefront page lets the Customer inspect, confirm or dispute.
- [ ] Token expiry and the closed-enquiry behaviour tested end to end.
- [ ] Guest claim built before guest enquiries are treated as review-eligible.
- [ ] `enablePostpaidCompletionWorkflow` stays off until the delivery path passes end-to-end testing.

## 11. Scope note

Within the approved 1.0/1.1 scope (ADR-003, ADR-004). It touches no payment routing and no gated ADR (011, 012, 018, 022, 023). Enabling the completion workflow or building the missing delivery path is a separate decision.

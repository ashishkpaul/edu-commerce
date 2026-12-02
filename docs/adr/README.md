# Saa9vi Architecture Decision Records — Baseline Set

These ADR drafts are derived from the agreed Unified Production Plan v1.1 and the preceding architecture discussions. They are organized by decision topic, not assigned repository sequence numbers.

**Important:** Do not copy `ADR-DRAFT-00x` into the repository as a final number. First inspect `docs/adr/README.md` and all existing ADR filenames, including accepted, proposed and superseded records. Preserve historical IDs. Then assign the next available numbers and update links/index references.

## ADR index

| Draft | Decision | Status | Releases |
|---|---|---|---|
| [001](ADR-DRAFT-001-native-vendure-seller-channel-tenancy.md) | Native Seller/Channel tenancy and four plugin boundaries | Accepted direction | 1.0–1.2 |
| [002](ADR-DRAFT-002-seller-provisioning-verification.md) | Native Seller provisioning, verification and activation | Accepted direction; policy gates open | 1.0 |
| [003](ADR-DRAFT-003-service-commerce-prepaid-postpaid.md) | Prepaid/postpaid service commerce and single-seller checkout | Accepted direction | 1.0 |
| [004](ADR-DRAFT-004-razorpay-merchant-isolation.md) | Seller/platform Razorpay separation and Option B grant purchase | Accepted separation; Option B conditional on spike | 1.0–1.1 |
| [005](ADR-DRAFT-005-buyer-engagement-and-enquiry.md) | ServiceEnquiry, favorites and review eligibility | Accepted direction; some verification details open | 1.0–1.1 |
| [006](ADR-DRAFT-006-bbb-free-access-meetings-and-usage.md) | Preview, free 1:1, moderator/attendee and usage accounting | Accepted direction; thresholds require load testing | 1.0 |
| [007](ADR-DRAFT-007-bbb-rooms-grants-pools-and-recordings.md) | Persistent rooms, prepaid grants, pools and recording | Accepted direction; commercial/security gates open | 1.1 |
| [008](ADR-DRAFT-008-dashboard-operations-and-pilos-reference.md) | Dashboard workspaces and PILOS reference policy | Accepted direction; UX specifics open | 1.2 |

## ADR format and lifecycle

Each ADR should contain:
- Status (`Proposed`, `Accepted`, `Superseded`, `Rejected`);
- Context and problem;
- Decision;
- Alternatives considered;
- Consequences;
- Release impact;
- Validation/acceptance evidence;
- Supersedes/superseded-by references where applicable.

A decision marked **Accepted direction** in this package reflects the product/architecture agreement. The repository ADR should be marked `Accepted` only after the project owner confirms the final wording and the ADR index has been updated.

## Historical ADR-058

The prior project decision recorded as ADR-058 accepted a fixed monthly seller service subscription. The present baseline explicitly rejects a mandatory recurring Channel subscription and instead allows optional prepaid fixed-term BBB room grants. This is a material commercial change. Create a separate superseding ADR (or a formal amendment in the repository's accepted ADR process) that references ADR-058. Do not replace or rewrite the old ADR file without preserving its historical decision and rationale.

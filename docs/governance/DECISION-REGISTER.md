# Saa9vi Architecture Decision Register

**Baseline date:** 2 December 2026  
**Authority:** `../architecture/UNIFIED-ARCHITECTURE-BASELINE.md` and the ADRs in `../adr/`.

## 1. Accepted architecture/product direction

| ID | Decision | Source ADR | Scope |
|---|---|---|---|
| DEC-001 | Native Vendure Seller + Channel is the seller boundary; no parallel Tenant model | ADR-DRAFT-001 | All releases |
| DEC-002 | Four focused plugins with explicit ownership and acyclic event contracts | ADR-DRAFT-001 | All releases |
| DEC-003 | Seller registration and marketplace participation are free; zero commission | ADR-DRAFT-009 | All releases |
| DEC-004 | No mandatory recurring Channel subscription or TenantSubscriptionPlugin | ADR-DRAFT-009 | All releases |
| DEC-005 | Prepaid seller service checkout uses seller's Razorpay merchant | ADR-DRAFT-003 / 004 | 1.0+ |
| DEC-006 | Postpaid interest is a `ServiceEnquiry`, with external settlement and no Order/Payment | ADR-DRAFT-003 / 005 | 1.0+ |
| DEC-007 | One seller Channel per Order in initial commerce design | ADR-DRAFT-003 | 1.0+ |
| DEC-008 | Favorites are private; reviews require completion evidence | ADR-DRAFT-005 | 1.0+ |
| DEC-009 | Moderator and Attendee are separate roles in BBB records and interfaces | ADR-DRAFT-006 | All BBB releases |
| DEC-010 | Trainer preview and 180-minute monthly Channel free 1:1 allowance | ADR-DRAFT-006 | 1.0+ |
| DEC-011 | Usage is recorded before any future attendee-usage billing decision | ADR-DRAFT-006 | All BBB releases |
| DEC-012 | Persistent group rooms use fixed-term prepaid grants, not subscriptions | ADR-DRAFT-007 / 009 | 1.1+ |
| DEC-013 | BBB meeting-to-server affinity is immutable; no active meeting migration | ADR-DRAFT-007 | 1.1+ |
| DEC-014 | Recording is consent-gated; minor/unknown recording eligibility disables recording for the whole meeting | ADR-DRAFT-007 | 1.1+ |
| DEC-015 | Protected recording playback is mandatory; no unrestricted public raw recording links | ADR-DRAFT-007 | 1.1+ |
| DEC-016 | PILOS is a functional/UI reference only; Vendure React Dashboard remains Saa9vi administration surface | ADR-DRAFT-008 | 1.2+ |

## 2. Conditional decisions

| Decision | Selected direction | Required proof before implementation |
|---|---|---|
| Platform room-grant purchase identity | Option B: custom Admin API initiation, platform billing Customer, platform Channel Order/PaymentMethod, Saa9vi Razorpay merchant | Complete technical spike for Customer mapping, Channel context, no target Channel spoofing, billing-data privacy, idempotent grant issuance and refund handling |
| Seller secret configuration | Prefer `secret: true` PaymentMethod handler args where per-Channel write-only semantics are supported; otherwise private Channel custom fields with permission | Verify exact Vendure version, redaction, Admin UI writes, `ReadSecret`, Shop API non-exposure, key backup/restore |
| Trainer as Vendure Administrator | Restricted Channel-scoped Role plus room/session assignment | Effective unioned permissions tested across every Role assigned to the Administrator; verify no broader Role grants unwanted access |

## 3. Open release gates

| Gate | Owner | Release |
|---|---|---|
| Public registration vs staff-created seller accounts; contact verification and review policy | Product / Operations | 1.0 |
| Trainer preview daily start cap and global free-tier budgets | Operations | 1.0 |
| 1:1 polling interval, join grace, duration ceiling and end buffer | Engineering / Operations | 1.0 |
| Child/guardian consent, Data Fiduciary roles, notices and retention | Legal Counsel | 1.0 |
| Room grant term, INR price, tax/SAC, invoice issuer, refund and chargeback | Finance / Legal / Product | 1.1 |
| Five-room ceiling and 100 attendee + 5 moderator capacity | Engineering / Operations / Product | 1.1 |
| Recording consent, protected playback, 30-day retention and deletion | Security / Legal / Product | 1.1 |
| Room asset limits, MIME allowlist, storage quota and post-expiry retention | Security / Operations | 1.2 |
| Dashboard SLOs, metrics sample cadence and retention | Engineering / Operations | 1.2 |

## 4. Historical supersession

The current product decision rejects the fixed monthly seller subscription previously recorded as ADR-058. The repository must:

1. verify the exact ADR-058 content and status;
2. assign the final repository number for `ADR-DRAFT-009`;
3. update ADR-058 to reference the new superseding ADR through the repository's normal process (do not erase its historical record);
4. update the ADR index and any decision references.

## 5. Implementation governance

- The canonical architecture is `../architecture/UNIFIED-ARCHITECTURE-BASELINE.md`.
- Release detail is `../architecture/RELEASE-BASELINE.md` plus the detailed release-specific plans.
- Each implementation PR references its accepted ADR and states test evidence.
- Conditional decisions block dependent implementation UI/code until proof is attached.
- Release status is `Planned -> Implemented -> Tested -> Production`.

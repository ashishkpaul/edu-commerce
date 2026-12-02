# ADR-DRAFT-009 — Free Seller Entry, Zero Commission and Optional Prepaid Infrastructure Grants

- **Status:** Accepted product direction; repository supersession process pending.
- **Date:** 2 December 2026.
- **Decision owners:** Product / Finance / Architecture.
- **Affected releases:** 1.0–1.2 and later.
- **Supersedes:** Historical fixed monthly seller service subscription decision currently referred to as ADR-058; verify the repository index and exact ADR-058 wording before final numbering/merge.

## Context

An earlier Saa9vi decision accepted a fixed monthly seller service subscription. The product direction has since changed: mandatory recurring Channel fees would create a registration barrier for tutors, trainers and small academies. Saa9vi intends to grow marketplace participation first and monetize additional infrastructure requirements separately.

## Decision

1. Seller registration is free.
2. Marketplace listing and participation are free.
3. Saa9vi charges zero commission on seller-to-buyer prepaid or postpaid service transactions.
4. Prepaid service payments go directly to the seller's own Razorpay merchant through the seller's Channel PaymentMethod.
5. Postpaid service payments are agreed and settled directly between the seller and buyer outside Saa9vi.
6. BBB trainer preview and the 180-minute monthly free 1:1 allowance are free entry capabilities under the approved BBB policy.
7. Optional group-room/infrastructure capacity may be sold by Saa9vi to a seller as a prepaid, fixed-term, non-auto-renewing grant (subject to pricing/term/tax/refund approval).
8. No mandatory recurring Channel subscription, tenant subscription lifecycle, automatic room renewal or attendee-hour billing is introduced by this baseline.
9. Optional infrastructure purchases are Saa9vi's own sales and use Saa9vi's merchant account, not seller credentials and not commission on seller commerce.

## Alternatives considered

- **Retain mandatory fixed monthly seller fee:** rejected for the current product direction because it introduces a barrier before a seller has demand.
- **Charge commission on prepaid/postpaid seller sales:** rejected; zero-commission model is a core product constraint.
- **Bill attendee-hours from launch:** rejected; usage should be measured first; no approved tariff or billing definition exists.
- **Auto-renew room subscriptions:** rejected for initial optional grants; purchases are explicit and non-auto-renewing.

## Consequences

- Existing ADR-058 must remain in history and be explicitly marked superseded through the repository's ADR process.
- Release plans must not add a mandatory Channel subscription or `TenantSubscriptionPlugin`.
- Optional room grants need a platform Order/payment path and clear expiry/refund terms.
- Saa9vi must establish infrastructure cost controls for free preview/1:1 usage.

## Open gates

- Room grant price and term.
- Tax/SAC, invoice issuer and refund/chargeback policy.
- Whether complimentary/promotional grants are allowed and who may issue them.

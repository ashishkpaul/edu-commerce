# ADR-DRAFT-004 — Razorpay Merchant Isolation and Platform Infrastructure Purchases

- **Status:** Accepted merchant separation; Option B selected conditionally pending technical spike.
- **Date:** 2 December 2026.
- **Decision owners:** Architecture / Payments / Security / Finance.
- **Affected releases:** 1.0 and 1.1.

## Context

Saa9vi has two distinct Razorpay merchant relationships:

1. Buyer pays seller for a prepaid education service.
2. Seller pays Saa9vi for optional BBB infrastructure capacity (room grants).

Postpaid seller-buyer payments occur outside Saa9vi. The two Razorpay merchants and their credentials must never be mixed.

## Decision

### Seller customer payments

- Use a seller-Channel-associated PaymentMethod and `RazorpaySellerPaymentHandler`.
- Resolve merchant credentials from the trusted Order Channel/PaymentMethod.
- Store secrets using Vendure secret configurable-operation arguments (`secret: true`) where the exact version, Channel configuration and write-only permissions meet requirements; otherwise use a private Channel custom-field pattern with explicit permission and proven encryption/redaction.
- Verify raw-body webhook signature using the seller's webhook secret.
- Route candidate Channel selection using an opaque Channel token. The token is a selector, not authentication.
- Persist webhook events before async processing. Handle duplicate, retry and out-of-order events idempotently.

### Saa9vi infrastructure purchases

- Use a separate `RazorpayPlatformPaymentHandler` with Saa9vi's platform merchant credentials.
- Do not use seller Razorpay credentials for room grants.
- Platform-owned infrastructure products and platform Orders belong to a Saa9vi-owned platform Channel.
- A grant is provisioned only after verified payment state; a browser redirect never provisions a grant.

### Option B purchase identity

Selected design, subject to spike validation:

1. Channel Administrator initiates purchase through custom Admin API.
2. Backend derives seller Channel from `RequestContext`.
3. Backend maps that Channel to a server-generated platform billing Customer, using a narrow `SellerBillingProfile` mapping if needed.
4. Platform Order and PaymentMethod execute in platform Channel context.
5. Saa9vi Razorpay merchant receives payment.
6. Verified payment event provisions one idempotent `BbbRoomGrant`.

Before building purchase UI, prove:

- billing Customer belongs to platform sales Channel;
- stable mapping to the intended seller Channel;
- platform Order and PaymentMethod use platform Channel context;
- caller cannot spoof target Channel;
- billing Customer data is not exposed across sellers;
- duplicate calls/webhooks cannot create duplicate grants;
- refunds/chargebacks have an explicit grant state response.

## Alternatives considered

- **One Razorpay merchant for all seller and platform payments:** rejected; mixes merchant ownership and payment records.
- **Platform collects seller customer money and remits it:** rejected for initial zero-commission model.
- **Use seller merchant for room grants:** rejected; the infrastructure service is sold by Saa9vi.
- **Assume Administrator is a Customer:** rejected; Vendure Administrator and Customer are separate identities.

## Consequences

- Seller and platform PaymentMethods/configuration must remain separate.
- Option B requires a proven Admin-to-platform Order identity bridge.
- Grant purchase UI is blocked until the spike passes.
- Secret redaction, encryption-key restore and webhook replay tests are mandatory.

## Open gates

- Exact platform billing Customer mapping implementation.
- Live mode readiness and account setup.
- Room grant price, term, invoice/tax treatment, refund and chargeback policy.

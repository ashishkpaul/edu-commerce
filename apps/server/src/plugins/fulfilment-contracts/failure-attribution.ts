/**
 * Who a delivery failure counts against (ADR-017 section 6, ADR-015 section 4).
 * Lateness before the Fulfillment exists is the seller's; failures after it (no rider, provider outage,
 * failed attempts) are the provider's and never count against the seller's reliability metrics.
 */
export enum FailureAttribution {
    SELLER = 'SELLER',
    PROVIDER = 'PROVIDER',
}

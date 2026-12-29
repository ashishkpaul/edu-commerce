/**
 * `fulfilment-contracts`: the events and enums shared by `FulfilmentDispatchPlugin` and
 * `SellerMarketplacePlugin` (ADR-020 section 3). It must stay dependency-free: it imports nothing outside
 * this folder, and neither plugin may be imported from here. An architecture spec enforces both.
 */
export { DeliveryEvidenceLevel } from './delivery-evidence-level';
export { FailureAttribution } from './failure-attribution';
export { DeliveryOutcomeEvent, DeliveryOutcome } from './delivery-outcome.event';

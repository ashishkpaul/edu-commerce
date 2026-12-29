import { DeliveryEvidenceLevel } from './delivery-evidence-level';
import { FailureAttribution } from './failure-attribution';

export type DeliveryOutcome = 'DELIVERED' | 'FAILED';

/**
 * The outcome of a delivery, shared between the dispatch plugin (which will publish it) and the seller
 * marketplace plugin (which will subscribe, for reliability and readiness). Both import this folder and
 * neither imports the other (ADR-020 section 3).
 *
 * Deliberately a plain class with no framework import: this folder has no dependencies. The dispatch plugin
 * wraps it in a Vendure event when the first publisher exists. Identifiers only, no personal data.
 * The shape is provisional until that publisher is built; nothing publishes or consumes it yet.
 */
export class DeliveryOutcomeEvent {
    constructor(
        public readonly fulfillmentId: string | number,
        public readonly orderId: string | number,
        public readonly outcome: DeliveryOutcome,
        public readonly occurredAt: Date,
        /** Set when `outcome` is `DELIVERED`. */
        public readonly evidenceLevel?: DeliveryEvidenceLevel,
        /** Set when `outcome` is `FAILED`. */
        public readonly failureAttribution?: FailureAttribution,
    ) {}
}

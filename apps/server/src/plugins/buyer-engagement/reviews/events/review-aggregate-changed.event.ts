import { ID, RequestContext, VendureEvent } from '@vendure/core';

/**
 * Internal to this plugin (not a cross-plugin contract). Published whenever a change could alter a
 * Product's public rating: a review became or stopped being `APPROVED`, was edited, or was removed.
 * A subscriber clears the cached summary. Vendure delivers an event published inside a transaction
 * only after it commits, so the cache is never refilled from rows that are about to roll back.
 */
export class ReviewAggregateChangedEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly productId: ID,
    ) {
        super();
    }
}

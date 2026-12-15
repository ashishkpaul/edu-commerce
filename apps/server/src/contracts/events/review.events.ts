import { RequestContext, VendureEvent } from '@vendure/core';

import { ReviewContractPayload } from '../dto/event-payloads';

/**
 * Published when a Customer creates a review, or edits one so that it goes back to moderation.
 * Version 1 of the payload. Consumers must reload the review by id (see `BaseContractEventPayload`).
 */
export class ReviewSubmittedEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: ReviewContractPayload,
    ) {
        super();
    }
}

/** Published when a review becomes `APPROVED` (first approval, a dismissed report, or a reversed rejection). */
export class ReviewApprovedEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: ReviewContractPayload,
    ) {
        super();
    }
}

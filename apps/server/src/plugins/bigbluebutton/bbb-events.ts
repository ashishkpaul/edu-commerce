import { ID, RequestContext, VendureEvent } from '@vendure/core';

/**
 * Published by the reservation after its transaction, so the provisioning job is queued only once the meeting
 * row is durable (PLUGIN-ROADMAP B2). Vendure holds the delivery of an event until the publishing
 * transaction has committed. Carries an id only (ADR-019 job rules).
 */
export class BbbMeetingReservedEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly meetingId: ID,
    ) {
        super();
    }
}

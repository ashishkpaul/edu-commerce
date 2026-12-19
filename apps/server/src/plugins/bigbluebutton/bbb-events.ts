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

/**
 * Published after a meeting was completed and its usage settled (Task 14.5). Carries ids only. Published once per
 * meeting: the completion function publishes it only when it actually changed something.
 */
export class BbbMeetingCompletedEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly meetingId: ID,
        public readonly channelId: ID,
        public readonly billedSeconds: number,
    ) {
        super();
    }
}

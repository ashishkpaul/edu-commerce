import { RequestContext, VendureEvent } from '@vendure/core';

import { ServiceSessionAttendanceContractPayload } from '../dto/event-payloads';

/**
 * Published by the session provider (the planned BigBlueButtonPlugin) when a buyer has attended a live
 * session of a prepaid service they bought. `ReviewsPlugin` records it as review evidence (ADR-004, DEC-076).
 */
export class ServiceSessionAttendedEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: ServiceSessionAttendanceContractPayload,
    ) {
        super();
    }
}

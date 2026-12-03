import { RequestContext, VendureEvent } from '@vendure/core';

import {
    ServiceEnquiryContractPayload,
    ServiceEnquiryDisputeContractPayload,
} from '../dto/event-payloads';

export class ServiceEnquiryCreatedEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: ServiceEnquiryContractPayload,
    ) {
        super();
    }
}

export class ServiceEnquiryCompletionReportedEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: ServiceEnquiryContractPayload,
    ) {
        super();
    }
}

export class ServiceEnquiryBuyerConfirmedEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: ServiceEnquiryContractPayload,
    ) {
        super();
    }
}

export class ServiceEnquiryBuyerDisputedEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: ServiceEnquiryDisputeContractPayload,
    ) {
        super();
    }
}

import { ID } from '@vendure/common/lib/shared-types';
import { RequestContext, VendureEvent } from '@vendure/core';

import {
    MarketplaceAggregateOrdersCreatedPayload,
    RazorpayInboxExhaustedPayload,
    RazorpayReconciliationDriftPayload,
    RazorpaySettlementHeldPayload,
} from '../dto/razorpay-event-payloads';

export class RazorpayReconciliationDriftEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: RazorpayReconciliationDriftPayload,
    ) {
        super();
    }
}

export class MarketplaceAggregateOrdersCreatedEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: MarketplaceAggregateOrdersCreatedPayload,
    ) {
        super();
    }
}

export class RazorpaySettlementHeldEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: RazorpaySettlementHeldPayload,
    ) {
        super();
    }
}

export class RazorpayInboxExhaustedEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: RazorpayInboxExhaustedPayload,
    ) {
        super();
    }
}
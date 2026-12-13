import { ID } from '@vendure/common/lib/shared-types';
import { BaseContractEventPayload } from './event-payloads';

/**
 * Payload for RazorpayReconciliationDriftEvent.
 * Published when a platform settlement batch drift is detected during reconciliation.
 */
export interface RazorpayReconciliationDriftPayload extends BaseContractEventPayload {
    readonly batchId: ID;
    readonly settlementId: string;
    readonly channelId: ID;
    readonly driftAmountMinorUnits: number;
    readonly status: string;
}

/**
 * Payload for MarketplaceAggregateOrdersCreatedEvent.
 * Published when marketplace aggregate orders are created, triggering split settlement.
 */
export interface MarketplaceAggregateOrdersCreatedPayload extends BaseContractEventPayload {
    readonly aggregateOrderId: ID;
    readonly sellerOrderIds: ID[];
    readonly aggregateOrderCode: string;
}

/**
 * Payload for RazorpaySettlementHeldEvent.
 * Published when an aggregate order settlement is held due to invariant mismatch.
 */
export interface RazorpaySettlementHeldPayload extends BaseContractEventPayload {
    readonly aggregateOrderId: ID;
    readonly aggregateOrderCode: string;
    readonly channelId: ID;
    readonly aggregateTotalMinorUnits: number;
    readonly sellerOrdersTotalMinorUnits: number;
    readonly nettedFeeMinorUnits: number;
    readonly reasonCode: string;
}

/**
 * Payload for RazorpayInboxExhaustedEvent.
 * Published when a webhook inbox row exceeds max processing attempts.
 */
export interface RazorpayInboxExhaustedPayload extends BaseContractEventPayload {
    readonly inboxId: ID;
    readonly razorpayEventId: string;
    readonly eventType: string;
    readonly channelId: ID;
    readonly attempts: number;
    readonly reasonCode: string;
}
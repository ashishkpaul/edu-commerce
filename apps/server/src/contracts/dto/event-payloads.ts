import { ID } from '@vendure/core';

/**
 * Base metadata carried by every cross-plugin domain event.
 * Never place raw secrets, join URLs, webhook bodies, or unnecessary PII in payloads;
 * consumers must reload authoritative records by ID and re-check current state.
 */
export interface BaseContractEventPayload {
    readonly eventId: string;
    readonly occurredAt: string;
    readonly correlationKey: string;
}

export interface ServiceEnquiryContractPayload extends BaseContractEventPayload {
    readonly enquiryId: ID;
    readonly enquiryCode: string;
    readonly sellerId: ID;
    readonly channelId: ID;
    readonly productId: ID;
    readonly productVariantId?: ID | null;
    readonly buyerCustomerId?: ID | null;
    /** Storefront URL for links in email templates */
    readonly storefrontUrl?: string;
    /** Channel code for template resolution */
    readonly channelCode?: string | null;
    /** Seller contact email for notification delivery */
    readonly sellerContactEmail?: string | null;
    /** Seller name for template personalization */
    readonly sellerName?: string;
}

export interface ServiceEnquiryDisputeContractPayload extends ServiceEnquiryContractPayload {
    readonly disputeCategory?: string | null;
}

/**
 * Payload of the `ReviewSubmittedEvent` and `ReviewApprovedEvent` (version 1).
 * Carries identifiers only: no review text and no reviewer identity, so a notification consumer
 * has to reload the review and cannot leak it by accident.
 */
export interface ReviewContractPayload extends BaseContractEventPayload {
    readonly version: 1;
    readonly reviewId: ID;
    /** The seller Channel the review belongs to. Derived on the server, never from client input. */
    readonly channelId: ID;
    readonly productId: ID;
    readonly rating: number;
    /** Set when the review rests on a purchased order line. */
    readonly orderLineId?: ID | null;
    /** Set when the review rests on a completed postpaid enquiry. */
    readonly enquiryId?: ID | null;
    /** `CREATED` or `EDITED` on a submit event, `MODERATED` on an approve event. */
    readonly reason: 'CREATED' | 'EDITED' | 'MODERATED';
}

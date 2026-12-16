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

/**
 * One Customer's attendance of a live session sold on a prepaid service order line (ADR-004, DEC-076).
 * Version 1 of the payload. The future BigBlueButtonPlugin publishes it when a buyer leaves a session.
 *
 * Unlike the other contract events this one is itself the record: no authoritative table exists yet to
 * reload it from. Consumers therefore store it and re-check ownership and payment against the order
 * line when they use it. It carries ids and counts only: no name, no join URL, no recording link.
 */
export interface ServiceSessionAttendanceContractPayload extends BaseContractEventPayload {
    readonly version: 1;
    /** Stable id of this attendance record from the publisher. The consumer ignores a repeat of the same id. */
    readonly attendanceId: string;
    readonly customerId: ID;
    /** The seller Order line the session was sold under (the line a review rests on), not the aggregate Order's line. */
    readonly orderLineId: ID;
    readonly productId: ID;
    readonly channelId: ID;
    /** Publisher's id of the session or meeting, for support and audit. */
    readonly sessionRef: string;
    /** How long the buyer was in the session, summed over their joins to it. */
    readonly attendedSeconds: number;
}


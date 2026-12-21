/** Moderation state of a review. `REPORTED` is an approved review that buyers reported; it is hidden until a moderator decides. */
export enum ReviewState {
    PENDING = 'PENDING',
    APPROVED = 'APPROVED',
    REJECTED = 'REJECTED',
    REPORTED = 'REPORTED',
}

/** What proves the reviewer used the listing. Decides the buyer-facing label (ADR-004). */
export enum ReviewEvidenceKind {
    /** A settled purchase whose goods were delivered, or whose prepaid service session was attended. Label: "Verified Purchase". */
    VERIFIED_PURCHASE = 'VERIFIED_PURCHASE',
    /** The buyer confirmed the seller's completion report; payment was external. Never "Verified Purchase". */
    BUYER_CONFIRMED_POSTPAID = 'BUYER_CONFIRMED_POSTPAID',
}

/**
 * Why a target can or cannot be reviewed (PLUGIN-ROADMAP R6). The storefront maps each code to a
 * message, so a code is never reused for a different cause.
 */
export enum ReviewEligibilityReason {
    ELIGIBLE = 'ELIGIBLE',
    ALREADY_REVIEWED = 'ALREADY_REVIEWED',
    /**
     * Not found, or not the active Customer's. One code for both, so ids cannot be probed. A guest
     * enquiry (no `buyerCustomerId`) also lands here: it is not eligible until the claim step, an open ADR-004 gate.
     */
    TARGET_NOT_FOUND = 'TARGET_NOT_FOUND',
    /** The marketplace aggregate Order has no fulfillments; the seller Order line is the target (ADR-013 §8). */
    AGGREGATE_ORDER_LINE = 'AGGREGATE_ORDER_LINE',
    ORDER_NOT_PLACED = 'ORDER_NOT_PLACED',
    ORDER_CANCELLED = 'ORDER_CANCELLED',
    LINE_CANCELLED = 'LINE_CANCELLED',
    PAYMENT_NOT_SETTLED = 'PAYMENT_NOT_SETTLED',
    /** No fulfillment of the line is `Delivered` (for example only `Shipped`, or not fulfilled yet). */
    NOT_DELIVERED = 'NOT_DELIVERED',
    /** Some, but not the full, purchased quantity is covered by `Delivered` fulfillments. */
    PARTIALLY_DELIVERED = 'PARTIALLY_DELIVERED',
    /** The line is `Delivered`, but the recorded evidence is below the ADR-017 §5 minimum (or an admin override). */
    DELIVERY_EVIDENCE_INSUFFICIENT = 'DELIVERY_EVIDENCE_INSUFFICIENT',
    /** The listing's classification has no decided completion evidence yet (ADR-004 open gate). */
    CLASSIFICATION_NOT_REVIEWABLE = 'CLASSIFICATION_NOT_REVIEWABLE',
    PRODUCT_NOT_AVAILABLE = 'PRODUCT_NOT_AVAILABLE',
    LISTING_CHANNEL_UNRESOLVED = 'LISTING_CHANNEL_UNRESOLVED',
    POSTPAID_WORKFLOW_UNAVAILABLE = 'POSTPAID_WORKFLOW_UNAVAILABLE',
    COMPLETION_NOT_REPORTED = 'COMPLETION_NOT_REPORTED',
    COMPLETION_NOT_CONFIRMED = 'COMPLETION_NOT_CONFIRMED',
    COMPLETION_DISPUTED = 'COMPLETION_DISPUTED',
    /** Prepaid service: the buyer has not attended a session of this order line yet. */
    NOT_ATTENDED = 'NOT_ATTENDED',
    /** Prepaid service: attended, but for less than the minimum time. */
    ATTENDANCE_TOO_SHORT = 'ATTENDANCE_TOO_SHORT',
    /** The whole line has been refunded (a full refund of the payment, or refund lines covering the quantity). */
    LINE_REFUNDED = 'LINE_REFUNDED',
    /**
     * Everything else would allow a review, but submission is closed (`REVIEWS_SUBMISSION_OPEN` is not `true`,
     * DEC-074 item 3). Only targets that would have been `ELIGIBLE` are rewritten to this code.
     */
    SUBMISSION_CLOSED = 'SUBMISSION_CLOSED',
}

/** ADR-017 §5. `ADMIN_OVERRIDE` is recorded by a Super Admin override and is never review-eligible. */
export enum DeliveryEvidenceLevel {
    SELLER_REPORTED = 'SELLER_REPORTED',
    CARRIER_REPORTED = 'CARRIER_REPORTED',
    VERIFIED_HANDOVER = 'VERIFIED_HANDOVER',
    ADMIN_OVERRIDE = 'ADMIN_OVERRIDE',
}

export enum ReviewReportReason {
    SPAM = 'SPAM',
    ABUSIVE = 'ABUSIVE',
    OFF_TOPIC = 'OFF_TOPIC',
    FAKE = 'FAKE',
    OTHER = 'OTHER',
}

/** Rank used to compare evidence. `ADMIN_OVERRIDE` is deliberately absent: it is never accepted. */
export const DELIVERY_EVIDENCE_RANK: Partial<Record<DeliveryEvidenceLevel, number>> = {
    [DeliveryEvidenceLevel.SELLER_REPORTED]: 1,
    [DeliveryEvidenceLevel.CARRIER_REPORTED]: 2,
    [DeliveryEvidenceLevel.VERIFIED_HANDOVER]: 3,
};

export const REVIEW_RATING_MIN = 1;
export const REVIEW_RATING_MAX = 5;

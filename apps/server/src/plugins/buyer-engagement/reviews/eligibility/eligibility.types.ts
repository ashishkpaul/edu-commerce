import { ID, RequestContext } from '@vendure/core';

import { ReviewEligibilityReason, ReviewEvidenceKind } from '../review.types';

/** Exactly one of the two ids is set. */
export interface ReviewTarget {
    orderLineId?: ID | null;
    enquiryId?: ID | null;
}

export interface EligibilityResult {
    eligible: boolean;
    reasonCode: ReviewEligibilityReason;
    /** Set when `eligible`, and when `ALREADY_REVIEWED`. */
    evidenceKind?: ReviewEvidenceKind;
    /** Set when eligible. Derived on the server from the target, never from client input. */
    productId?: ID;
    /** Set when eligible. The seller Channel of the listing. */
    channelId?: ID;
    orderLineId?: ID | null;
    enquiryId?: ID | null;
    /** Set when `ALREADY_REVIEWED`. */
    existingReviewId?: ID;
}

/**
 * Decides whether one target can be reviewed by one Customer (PLUGIN-ROADMAP R6). It always returns a
 * reason code, never only a boolean, so the storefront can say why a review is not available.
 */
export interface ReviewEligibilityStrategy {
    evaluate(ctx: RequestContext, customerId: ID, targetId: ID): Promise<EligibilityResult>;
}

export function notEligible(reasonCode: ReviewEligibilityReason): EligibilityResult {
    return { eligible: false, reasonCode };
}

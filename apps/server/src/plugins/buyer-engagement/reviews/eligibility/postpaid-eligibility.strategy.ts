import { Injectable } from '@nestjs/common';
import { ID, Product, RequestContext, TransactionalConnection } from '@vendure/core';

import { ReviewEligibilityReason, ReviewEvidenceKind } from '../review.types';
import { EligibilityResult, ReviewEligibilityStrategy, notEligible } from './eligibility.types';

/** The fields of a `ServiceEnquiry` this strategy reads. A local shape, so nothing is imported from the seller plugin. */
interface EnquiryRow {
    id: ID;
    channelId: ID;
    productId: ID;
    buyerCustomerId: ID | null;
    status: string;
    buyerConfirmedAt: Date | null;
}

/** Entity name registered by the seller plugin. */
export const SERVICE_ENQUIRY_ENTITY = 'ServiceEnquiry';

/**
 * Eligibility for a postpaid service, by a completed enquiry (ADR-004, Task 13.4 read side).
 *
 * The seller plugin owns the enquiry lifecycle: it reports completion, sends the single-use buyer
 * confirmation token, handles disputes, and sets `REVIEW_ELIGIBLE` (also after a dispute is
 * resolved in the buyer's favour). This strategy reloads that authoritative record by id at
 * submit time, as the event contract asks consumers to, and only reads it.
 *
 * It requires that the enquiry belongs to the active Customer (`buyerCustomerId`). A guest enquiry
 * has no owner, so it is reported as not found until the ADR-004 claim step exists. Payment for a
 * postpaid service is external, so the evidence kind is never `VERIFIED_PURCHASE`.
 */
@Injectable()
export class PostpaidEligibilityStrategy implements ReviewEligibilityStrategy {
    constructor(private readonly connection: TransactionalConnection) {}

    isAvailable(): boolean {
        return this.connection.rawConnection.hasMetadata(SERVICE_ENQUIRY_ENTITY);
    }

    async evaluate(ctx: RequestContext, customerId: ID, enquiryId: ID): Promise<EligibilityResult> {
        if (!this.isAvailable()) {
            return notEligible(ReviewEligibilityReason.POSTPAID_WORKFLOW_UNAVAILABLE);
        }
        const enquiry = await this.connection
            .getRepository<EnquiryRow>(ctx, SERVICE_ENQUIRY_ENTITY)
            .findOne({ where: { id: enquiryId } as never });
        if (
            !enquiry ||
            enquiry.buyerCustomerId == null ||
            String(enquiry.buyerCustomerId) !== String(customerId)
        ) {
            return notEligible(ReviewEligibilityReason.TARGET_NOT_FOUND);
        }

        const product = await this.connection
            .getRepository(ctx, Product)
            .findOne({ where: { id: enquiry.productId }, select: { id: true, deletedAt: true } });
        if (!product || product.deletedAt) {
            return notEligible(ReviewEligibilityReason.PRODUCT_NOT_AVAILABLE);
        }

        switch (enquiry.status) {
            case 'REVIEW_ELIGIBLE':
                if (!enquiry.buyerConfirmedAt) {
                    // Eligible status without the buyer's confirmation is inconsistent data: fail closed.
                    return notEligible(ReviewEligibilityReason.COMPLETION_NOT_CONFIRMED);
                }
                return {
                    eligible: true,
                    reasonCode: ReviewEligibilityReason.ELIGIBLE,
                    evidenceKind: ReviewEvidenceKind.BUYER_CONFIRMED_POSTPAID,
                    productId: enquiry.productId,
                    channelId: enquiry.channelId,
                    orderLineId: null,
                    enquiryId: enquiry.id,
                };
            case 'BUYER_DISPUTED':
            case 'UNDER_REVIEW':
                return notEligible(ReviewEligibilityReason.COMPLETION_DISPUTED);
            case 'COMPLETION_REPORTED':
            case 'BUYER_CONFIRMED':
                return notEligible(ReviewEligibilityReason.COMPLETION_NOT_CONFIRMED);
            case 'REVIEW_SUBMITTED':
                // Normally the review row is found first; this covers a status set without one.
                return notEligible(ReviewEligibilityReason.ALREADY_REVIEWED);
            default:
                return notEligible(ReviewEligibilityReason.COMPLETION_NOT_REPORTED);
        }
    }
}

import { randomUUID } from 'crypto';

import { ReviewContractPayload } from '../../../contracts';
import { ProductReview } from '../entities/product-review.entity';

/** Builds the version 1 contract payload. Identifiers only: no review text, no reviewer identity. */
export function buildReviewPayload(
    review: Pick<ProductReview, 'id' | 'channelId' | 'productId' | 'rating' | 'orderLineId' | 'serviceEnquiryId'>,
    reason: ReviewContractPayload['reason'],
): ReviewContractPayload {
    return {
        version: 1,
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        correlationKey: `review:${String(review.id)}`,
        reviewId: review.id,
        channelId: review.channelId,
        productId: review.productId,
        rating: review.rating,
        orderLineId: review.orderLineId,
        enquiryId: review.serviceEnquiryId,
        reason,
    };
}

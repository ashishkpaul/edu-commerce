import { Injectable, OnModuleInit } from '@nestjs/common';
import { CustomerEvent, EventBus, ID, Logger } from '@vendure/core';

import { loggerCtx } from '../constants';
import { ProductReviewService } from '../reviews/services/product-review.service';
import { ReviewAggregateService } from '../reviews/services/review-aggregate.service';

/**
 * Vendure soft-deletes Customers, so no database cascade fires for a normal deletion. On the Customer
 * `deleted` event this applies `customerDeletionPolicy` to the Customer's reviews: anonymise (keep the
 * text and rating, drop the link and the name) or delete. Reviews are never left attached to a deleted
 * Customer. A failure is logged and never blocks the deletion.
 */
@Injectable()
export class CustomerReviewCleanupSubscriber implements OnModuleInit {
    constructor(
        private readonly eventBus: EventBus,
        private readonly reviewService: ProductReviewService,
        private readonly aggregateService: ReviewAggregateService,
    ) {}

    onModuleInit(): void {
        this.eventBus.ofType(CustomerEvent).subscribe(event => {
            if (event.type === 'deleted') {
                void this.handleDeleted(event.entity.id);
            }
        });
    }

    async handleDeleted(customerId: ID): Promise<void> {
        try {
            const changedProductIds = await this.reviewService.handleCustomerDeleted(customerId);
            for (const productId of new Set(changedProductIds.map(String))) {
                await this.aggregateService.invalidate(productId);
            }
        } catch (err) {
            Logger.error(
                `Could not apply the review deletion policy for deleted customer ${String(customerId)}: ${
                    err instanceof Error ? err.message : String(err)
                }`,
                loggerCtx,
            );
        }
    }
}

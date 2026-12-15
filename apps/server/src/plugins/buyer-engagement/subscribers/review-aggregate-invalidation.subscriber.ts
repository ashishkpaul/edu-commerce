import { Injectable, OnModuleInit } from '@nestjs/common';
import { EventBus, Logger } from '@vendure/core';

import { loggerCtx } from '../constants';
import { ReviewAggregateChangedEvent } from '../reviews/events/review-aggregate-changed.event';
import { ReviewAggregateService } from '../reviews/services/review-aggregate.service';

/**
 * Clears a Product's cached rating summary after any change that can affect it (PLUGIN-ROADMAP R5).
 * Vendure delivers the event after the publishing transaction commits.
 */
@Injectable()
export class ReviewAggregateInvalidationSubscriber implements OnModuleInit {
    constructor(
        private readonly eventBus: EventBus,
        private readonly aggregateService: ReviewAggregateService,
    ) {}

    onModuleInit(): void {
        this.eventBus.ofType(ReviewAggregateChangedEvent).subscribe(event => {
            void this.aggregateService.invalidate(event.productId).catch(err => {
                Logger.error(
                    `Could not invalidate the review summary of product ${String(event.productId)}: ${
                        err instanceof Error ? err.message : String(err)
                    }`,
                    loggerCtx,
                );
            });
        });
    }
}

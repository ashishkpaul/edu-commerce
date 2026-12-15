import { Injectable, OnModuleInit } from '@nestjs/common';
import { CustomerEvent, EventBus, Logger } from '@vendure/core';

import { loggerCtx } from '../constants';
import { CustomerFavoriteService } from '../services/customer-favorite.service';

/**
 * Vendure soft-deletes Customers (it sets `deletedAt`), so the database `ON DELETE CASCADE` on
 * `customer_favorite` never fires for a normal deletion. This subscriber removes the rows when the
 * Customer `deleted` event is published.
 *
 * Rows of a deleted Customer are unreachable in any case (the list needs a live Customer), so a
 * missed event leaves unreachable rows behind, not a leak.
 */
@Injectable()
export class CustomerFavoriteCleanupSubscriber implements OnModuleInit {
    constructor(
        private readonly eventBus: EventBus,
        private readonly favoriteService: CustomerFavoriteService,
    ) {}

    onModuleInit(): void {
        this.eventBus.ofType(CustomerEvent).subscribe(event => {
            if (event.type === 'deleted') {
                void this.handleDeleted(event.entity.id);
            }
        });
    }

    async handleDeleted(customerId: CustomerEvent['entity']['id']): Promise<void> {
        try {
            await this.favoriteService.removeAllForCustomer(customerId);
        } catch (err) {
            Logger.error(
                `Could not remove favorites of deleted customer ${String(customerId)}: ${
                    err instanceof Error ? err.message : String(err)
                }`,
                loggerCtx,
            );
        }
    }
}

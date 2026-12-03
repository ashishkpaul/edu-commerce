import {
    Channel,
    Customer,
    CustomerChannelAssignmentStrategy,
    ID,
    Injector,
    RequestContext,
    TransactionalConnection,
} from '@vendure/core';

import { SellerStatus } from '../catalogue/service-classification';

/**
 * Marketplace CustomerChannelAssignmentStrategy (ADR-DRAFT-001).
 *
 * Allows authenticated customers to transact across active seller Channels
 * without duplicating accounts, while refusing auto-assignment to non-existent
 * or unapproved/suspended seller Channels. Customer PII visibility across
 * Channels remains strictly governed by Vendure's native Channel isolation.
 */
export class MarketplaceChannelAssignmentStrategy implements CustomerChannelAssignmentStrategy {
    private connection: TransactionalConnection;

    init(injector: Injector): void {
        this.connection = injector.get(TransactionalConnection);
    }

    async canAssignCustomerToChannel(
        ctx: RequestContext,
        _customer: Customer,
        channelId: ID,
    ): Promise<boolean> {
        if (!this.connection) {
            return true;
        }

        const channel = await this.connection.getRepository(ctx, Channel).findOne({
            where: { id: channelId },
            relations: { seller: true },
        });

        if (!channel) {
            return false;
        }

        if (!channel.seller) {
            // Default / platform Channel assignment is allowed.
            return true;
        }

        return channel.seller.customFields?.status === SellerStatus.ACTIVE;
    }
}

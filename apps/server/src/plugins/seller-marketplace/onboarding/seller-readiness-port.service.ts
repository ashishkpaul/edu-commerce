import { Injectable } from '@nestjs/common';
import { Channel, ID, RequestContext, TransactionalConnection } from '@vendure/core';

import type { SellerReadinessPort } from '../../../contracts/ports/seller-readiness.port';
import { SellerReadinessPolicy } from './seller-readiness.policy';

/**
 * Answers other plugins' "may this seller Channel do X now" questions from the same `SellerReadinessPolicy`
 * that gates listings and payments, so a capability cannot be allowed in one place and denied in another
 * (DEC-083). Registered under `SELLER_READINESS_PORT`.
 */
@Injectable()
export class SellerReadinessPortService implements SellerReadinessPort {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly policy: SellerReadinessPolicy,
    ) {}

    async canUseBbb(ctx: RequestContext, channelId: ID): Promise<boolean> {
        const channel = await this.connection
            .getRepository(ctx, Channel)
            .findOne({ where: { id: channelId }, relations: { seller: true } });
        if (!channel?.seller) {
            return false;
        }
        return this.policy.evaluate(channel.seller).canUseBbb;
    }
}

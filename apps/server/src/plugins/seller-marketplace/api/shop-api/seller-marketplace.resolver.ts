import { Args, Query, Resolver } from '@nestjs/graphql';
import {
    Allow,
    Channel,
    Ctx,
    Permission,
    RequestContext,
    TransactionalConnection,
} from '@vendure/core';

import { SellerReadinessPolicy } from '../../onboarding/seller-readiness.policy';

@Resolver()
export class SellerMarketplaceShopResolver {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly readinessPolicy: SellerReadinessPolicy,
    ) {}

    @Query()
    @Allow(Permission.Public)
    async sellerMarketplaceSummary(
        @Ctx() ctx: RequestContext,
        @Args('channelCode') channelCode: string,
    ) {
        const channel = await this.connection.getRepository(ctx, Channel).findOne({
            where: { code: channelCode.trim() },
            relations: { seller: true },
        });
        if (!channel?.seller) {
            return null;
        }

        const readiness = this.readinessPolicy.evaluate(channel.seller);
        return {
            sellerId: channel.seller.id,
            sellerName: channel.seller.name,
            channelId: channel.id,
            channelCode: channel.code,
            publicHeadline: channel.seller.customFields?.publicHeadline ?? null,
            status: readiness.status,
            canAcceptPrepaidPayments: readiness.canAcceptPrepaidPayments,
            canAcceptPostpaidEnquiries: readiness.canAcceptPostpaidEnquiries,
        };
    }
}

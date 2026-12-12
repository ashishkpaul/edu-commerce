import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, Permission, RequestContext } from '@vendure/core';

import { manageQuotaSettingsPermission } from '../../permissions';
import {
    MarketplaceQuotaService,
    UpdateMarketplaceQuotaSettingsInput,
} from '../../settings/marketplace-quota.service';

@Resolver()
export class MarketplaceQuotaAdminResolver {
    constructor(private readonly quotaService: MarketplaceQuotaService) {}

    @Query()
    @Allow(manageQuotaSettingsPermission.Permission, Permission.Authenticated)
    async marketplaceQuotaSettings(
        @Ctx() ctx: RequestContext,
        @Args('channelId') channelId?: ID | null,
    ) {
        return this.quotaService.getQuotaSettings(ctx, channelId);
    }

    @Mutation()
    @Allow(manageQuotaSettingsPermission.Permission)
    async updateMarketplaceQuotaSettings(
        @Ctx() ctx: RequestContext,
        @Args('input') input: UpdateMarketplaceQuotaSettingsInput,
    ) {
        return this.quotaService.updateQuotaSettings(ctx, input);
    }
}

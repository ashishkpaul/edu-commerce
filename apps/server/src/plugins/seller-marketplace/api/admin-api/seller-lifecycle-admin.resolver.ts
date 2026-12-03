import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, RequestContext } from '@vendure/core';

import { SellerStatus } from '../../catalogue/service-classification';
import { SellerVerificationService } from '../../onboarding/seller-verification.service';
import { manageSellerVerificationPermission } from '../../permissions';

@Resolver()
export class SellerLifecycleAdminResolver {
    constructor(private readonly verificationService: SellerVerificationService) {}

    @Query()
    @Allow(manageSellerVerificationPermission.Permission)
    async sellerVerificationQueue(
        @Ctx() ctx: RequestContext,
        @Args('statuses') statuses?: SellerStatus[],
    ) {
        const items = await this.verificationService.listVerificationQueue(ctx, statuses);
        return items.map(item => ({
            sellerId: item.seller.id,
            sellerName: item.seller.name,
            channelId: item.channelId,
            channelCode: item.channelCode,
            contactEmail: item.seller.customFields?.contactEmail ?? null,
            contactPhone: item.seller.customFields?.contactPhone ?? null,
            readiness: item.readiness,
        }));
    }

    @Query()
    @Allow(manageSellerVerificationPermission.Permission)
    async sellerLifecycleAudits(
        @Ctx() ctx: RequestContext,
        @Args('sellerId') sellerId: ID,
    ) {
        return this.verificationService.listLifecycleAudits(ctx, sellerId);
    }

    @Mutation()
    @Allow(manageSellerVerificationPermission.Permission)
    async approveSeller(
        @Ctx() ctx: RequestContext,
        @Args('sellerId') sellerId: ID,
        @Args('reason') reason?: string | null,
    ) {
        return this.verificationService.approveSeller(ctx, sellerId, reason);
    }

    @Mutation()
    @Allow(manageSellerVerificationPermission.Permission)
    async rejectSeller(
        @Ctx() ctx: RequestContext,
        @Args('sellerId') sellerId: ID,
        @Args('reason') reason: string,
    ) {
        return this.verificationService.rejectSeller(ctx, sellerId, reason);
    }

    @Mutation()
    @Allow(manageSellerVerificationPermission.Permission)
    async suspendSeller(
        @Ctx() ctx: RequestContext,
        @Args('sellerId') sellerId: ID,
        @Args('reason') reason: string,
    ) {
        return this.verificationService.suspendSeller(ctx, sellerId, reason);
    }

    @Mutation()
    @Allow(manageSellerVerificationPermission.Permission)
    async reactivateSeller(
        @Ctx() ctx: RequestContext,
        @Args('sellerId') sellerId: ID,
        @Args('reason') reason?: string | null,
    ) {
        return this.verificationService.reactivateSeller(ctx, sellerId, reason);
    }
}

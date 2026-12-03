import { Inject } from '@nestjs/common';
import { Args, Mutation, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Permission, RequestContext, Transaction } from '@vendure/core';

import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../../constants';
import { MarketplaceRateLimitGuard } from '../../guards/marketplace-rate-limit.guard';
import {
    RegisterMarketplaceSellerInput,
    SellerProvisioningService,
} from '../../onboarding/seller-provisioning.service';
import { SellerReadinessPolicy } from '../../onboarding/seller-readiness.policy';
import { SellerVerificationService } from '../../onboarding/seller-verification.service';
import { ResolvedSellerMarketplacePluginOptions } from '../../seller-marketplace.options';

@Resolver()
export class SellerRegistrationResolver {
    constructor(
        private readonly provisioningService: SellerProvisioningService,
        private readonly verificationService: SellerVerificationService,
        private readonly readinessPolicy: SellerReadinessPolicy,
        private readonly rateLimitGuard: MarketplaceRateLimitGuard,
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options: ResolvedSellerMarketplacePluginOptions,
    ) {}

    @Mutation()
    @Allow(Permission.Public)
    async registerMarketplaceSeller(
        @Ctx() ctx: RequestContext,
        @Args('input') input: RegisterMarketplaceSellerInput,
    ) {
        const rateKey = `${ctx.req?.ip ?? 'unknown'}:${input.emailAddress.trim().toLowerCase()}`;
        this.rateLimitGuard.assertAllowed(
            'seller-registration',
            rateKey,
            this.options.rateLimits.sellerRegistration,
        );

        const provisioned = await this.provisioningService.registerSeller(ctx, input);
        return {
            sellerId: provisioned.seller.id,
            sellerName: provisioned.seller.name,
            channelId: provisioned.channel.id,
            channelCode: provisioned.channel.code,
            channelToken: provisioned.channel.token,
            administratorEmail: provisioned.administrator.emailAddress,
            readiness: this.readinessPolicy.evaluate(provisioned.seller),
        };
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.Public)
    async verifySellerEmailToken(
        @Ctx() ctx: RequestContext,
        @Args('token') token: string,
    ) {
        this.rateLimitGuard.assertAllowed(
            'seller-email-verify',
            ctx.req?.ip ?? 'unknown',
            this.options.rateLimits.verificationInitiation,
        );

        return this.verificationService.verifySellerEmail(ctx, token);
    }
}

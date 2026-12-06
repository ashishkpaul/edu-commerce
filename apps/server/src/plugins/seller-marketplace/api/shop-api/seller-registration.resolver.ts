import { Inject } from '@nestjs/common';
import { Args, Mutation, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ForbiddenError, Permission, RequestContext, Transaction } from '@vendure/core';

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
    @Transaction()
    @Allow(Permission.Public)
    async registerMarketplaceSeller(
        @Ctx() ctx: RequestContext,
        @Args('input') input: RegisterMarketplaceSellerInput,
    ) {
        if (!this.options.enableLegacySellerRegistration || !this.options.enableSelfRegistration) {
            throw new ForbiddenError();
        }

        const ip = ctx.req?.ip ?? 'unknown';
        const email = input.emailAddress.trim().toLowerCase();
        this.rateLimitGuard.assertAllowed(
            'seller-registration:ip',
            ip,
            this.options.rateLimits.sellerRegistration,
        );
        this.rateLimitGuard.assertAllowed(
            'seller-registration:email',
            email,
            this.options.rateLimits.sellerRegistration,
        );

        const provisioned = await this.provisioningService.registerSeller(ctx, input);
        const readiness = this.readinessPolicy.evaluate(provisioned.seller);
        // Do not expose Channel identifiers in the public registration response.
        const { channelId, ...publicReadiness } = readiness;
        return {
            sellerId: provisioned.seller.id,
            sellerName: provisioned.seller.name,
            readiness: publicReadiness,
        };
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.Public)
    async verifySellerEmailToken(
        @Ctx() ctx: RequestContext,
        @Args('token') token: string,
    ) {
        if (!this.options.enableLegacySellerRegistration) {
            throw new ForbiddenError();
        }

        this.rateLimitGuard.assertAllowed(
            'seller-email-verify',
            ctx.req?.ip ?? 'unknown',
            this.options.rateLimits.verificationInitiation,
        );

        return this.verificationService.verifySellerEmail(ctx, token);
    }
}

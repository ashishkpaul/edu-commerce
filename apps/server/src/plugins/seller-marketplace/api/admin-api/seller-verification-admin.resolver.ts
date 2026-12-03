import { Inject } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Permission, RequestContext, Transaction } from '@vendure/core';

import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../../constants';
import { MarketplaceRateLimitGuard } from '../../guards/marketplace-rate-limit.guard';
import { SellerVerificationService } from '../../onboarding/seller-verification.service';
import { ResolvedSellerMarketplacePluginOptions } from '../../seller-marketplace.options';

@Resolver()
export class SellerVerificationAdminResolver {
    constructor(
        private readonly verificationService: SellerVerificationService,
        private readonly rateLimitGuard: MarketplaceRateLimitGuard,
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options: ResolvedSellerMarketplacePluginOptions,
    ) {}

    @Query()
    @Allow(Permission.Authenticated)
    async mySellerReadiness(@Ctx() ctx: RequestContext) {
        return this.verificationService.getReadinessForCurrentChannel(ctx);
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.Authenticated)
    async initiateSellerEmailVerification(@Ctx() ctx: RequestContext) {
        this.rateLimitGuard.assertAllowed(
            'admin-email-verify-init',
            `channel:${String(ctx.channelId)}`,
            this.options.rateLimits.verificationInitiation,
        );
        return this.verificationService.initiateEmailVerification(ctx);
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.Authenticated)
    async initiateSellerPhoneOtp(
        @Ctx() ctx: RequestContext,
        @Args('phoneNumber') phoneNumber?: string | null,
    ) {
        this.rateLimitGuard.assertAllowed(
            'admin-phone-otp-init',
            `channel:${String(ctx.channelId)}`,
            this.options.rateLimits.verificationInitiation,
        );
        return this.verificationService.initiatePhoneOtp(ctx, phoneNumber);
    }

    @Mutation()
    @Allow(Permission.Authenticated)
    async verifySellerPhoneOtp(
        @Ctx() ctx: RequestContext,
        @Args('otp') otp: string,
    ) {
        this.rateLimitGuard.assertAllowed(
            'admin-phone-otp-verify',
            `channel:${String(ctx.channelId)}`,
            this.options.rateLimits.otpAttempt,
        );
        return this.verificationService.verifySellerPhoneOtp(ctx, otp);
    }
}

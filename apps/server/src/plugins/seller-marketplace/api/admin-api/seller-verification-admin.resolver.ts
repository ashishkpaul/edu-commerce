import { Inject } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import {
    Allow,
    Ctx,
    EventBus,
    Permission,
    RequestContext,
    Transaction,
} from '@vendure/core';
import crypto from 'crypto';

import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../../constants';
import { MarketplaceRateLimitGuard } from '../../guards/marketplace-rate-limit.guard';
import { SellerVerificationService } from '../../onboarding/seller-verification.service';
import { ResolvedSellerMarketplacePluginOptions } from '../../seller-marketplace.options';
import { SellerEmailVerificationEvent } from '../../../../contracts/events/seller-events';
import { encryptVerificationToken } from '../../../../email/configuration/email.token-encryption';

@Resolver()
export class SellerVerificationAdminResolver {
    constructor(
        private readonly verificationService: SellerVerificationService,
        private readonly rateLimitGuard: MarketplaceRateLimitGuard,
        private readonly eventBus: EventBus,
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options: ResolvedSellerMarketplacePluginOptions,
    ) {}

    @Query()
    @Allow(Permission.Authenticated)
    async mySellerReadiness(@Ctx() ctx: RequestContext) {
        return this.verificationService.getReadinessForCurrentChannel(ctx);
    }

    @Mutation()
    @Allow(Permission.Authenticated)
    async initiateSellerEmailVerification(@Ctx() ctx: RequestContext) {
        this.rateLimitGuard.assertAllowed(
            'admin-email-verify-init',
            `channel:${String(ctx.channelId)}`,
            this.options.rateLimits.verificationInitiation,
        );
        const result = await this.verificationService.initiateEmailVerification(ctx);
        // Publish email verification event AFTER the transaction commits.
        // The service returns token info; we encrypt the token before
        // placing it in the event payload (which goes to the job queue).
        const encryptedToken = await encryptVerificationToken(result.rawToken);
        this.eventBus.publish(
            new SellerEmailVerificationEvent(ctx, {
                eventId: crypto.randomUUID(),
                occurredAt: new Date().toISOString(),
                sellerId: result.sellerId,
                recipientEmail: result.contactEmail,
                sellerName: result.sellerName,
                channelId: result.channelId,
                verificationUrl: `${process.env.STOREFRONT_URL ?? 'http://localhost:3001'}/verify-email`,
                encryptedVerificationToken: encryptedToken,
                expiresAt: result.expiresAt,
            }),
        );
        return { expiresAt: result.expiresAt };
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

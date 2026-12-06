import { Inject } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Permission, RequestContext, Transaction } from '@vendure/core';

import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../../constants';
import { BuyerConfirmationTokenService } from '../../enquiries/buyer-confirmation-token.service';
import {
    CreateServiceEnquiryInput,
    ServiceEnquiryService,
} from '../../enquiries/service-enquiry.service';
import { MarketplaceRateLimitGuard } from '../../guards/marketplace-rate-limit.guard';
import { ResolvedSellerMarketplacePluginOptions } from '../../seller-marketplace.options';

@Resolver()
export class ServiceEnquiryShopResolver {
    constructor(
        private readonly serviceEnquiryService: ServiceEnquiryService,
        private readonly confirmationTokenService: BuyerConfirmationTokenService,
        private readonly rateLimitGuard: MarketplaceRateLimitGuard,
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options: ResolvedSellerMarketplacePluginOptions,
    ) {}

    @Query()
    @Allow(Permission.Authenticated)
    async myServiceEnquiries(
        @Ctx() ctx: RequestContext,
        @Args('skip') skip?: number,
        @Args('take') take?: number,
    ) {
        return this.serviceEnquiryService.findMyEnquiries(ctx, {
            skip: skip ?? 0,
            take: Math.min(take ?? 25, 100),
        });
    }

    @Query()
    @Allow(Permission.Public)
    async inspectPostpaidCompletionToken(
        @Ctx() ctx: RequestContext,
        @Args('token') token: string,
    ) {
        this.rateLimitGuard.assertAllowed(
            'postpaid-confirmation-inspect',
            ctx.req?.ip ?? 'unknown',
            this.options.rateLimits.confirmationAttempt,
        );

        return this.confirmationTokenService.inspectConfirmationToken(ctx, token);
    }

    @Mutation()
    @Allow(Permission.Public)
    async submitServiceEnquiry(
        @Ctx() ctx: RequestContext,
        @Args('input') input: CreateServiceEnquiryInput,
    ) {
        const ip = ctx.req?.ip ?? 'unknown';
        const email = input.buyerEmail.trim().toLowerCase();
        this.rateLimitGuard.assertAllowed(
            'service-enquiry-submit:ip',
            ip,
            this.options.rateLimits.enquirySubmission,
        );
        this.rateLimitGuard.assertAllowed(
            'service-enquiry-submit:email',
            email,
            this.options.rateLimits.enquirySubmission,
        );
        this.rateLimitGuard.assertAllowed(
            'service-enquiry-submit:product',
            String(input.productId),
            {
                windowMs: this.options.rateLimits.enquirySubmission.windowMs,
                maxAttempts: this.options.rateLimits.enquirySubmission.maxAttempts * 3,
            },
        );

        return this.serviceEnquiryService.createEnquiry(ctx, input);
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.Public)
    async confirmPostpaidCompletion(
        @Ctx() ctx: RequestContext,
        @Args('token') token: string,
    ) {
        this.rateLimitGuard.assertAllowed(
            'postpaid-confirmation-submit',
            ctx.req?.ip ?? 'unknown',
            this.options.rateLimits.confirmationAttempt,
        );

        return this.confirmationTokenService.confirmCompletion(ctx, token);
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.Public)
    async disputePostpaidCompletion(
        @Ctx() ctx: RequestContext,
        @Args('token') token: string,
        @Args('category') category: string,
        @Args('reason') reason: string,
    ) {
        this.rateLimitGuard.assertAllowed(
            'postpaid-confirmation-dispute',
            ctx.req?.ip ?? 'unknown',
            this.options.rateLimits.confirmationAttempt,
        );

        return this.confirmationTokenService.disputeCompletion(ctx, token, category, reason);
    }
}

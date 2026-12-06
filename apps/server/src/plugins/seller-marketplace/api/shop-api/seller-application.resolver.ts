import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Permission, RequestContext } from '@vendure/core';

import {
    SellerApplicationService,
    StartApplicationInput,
} from '../../onboarding/seller-application.service';

/**
 * Shop API resolver for the Phase 2 seller onboarding flow (ADR-008).
 *
 * Callers authenticate subsequent verify/resend/status operations using the
 * high-entropy `publicToken` returned once by `startSellerApplication` and
 * held in an httpOnly cookie by the storefront.
 */
@Resolver()
export class SellerApplicationResolver {
    constructor(
        private readonly applicationService: SellerApplicationService,
    ) {}

    @Mutation()
    @Allow(Permission.Public)
    async startSellerApplication(
        @Ctx() ctx: RequestContext,
        @Args('input') input: StartApplicationInput,
    ) {
        return this.applicationService.startApplication(ctx, {
            businessName: input.businessName,
            emailAddress: input.emailAddress,
            phone: input.phone,
            captchaToken: input.captchaToken,
        });
    }

    @Mutation()
    @Allow(Permission.Public)
    async verifySellerApplicationOtp(
        @Ctx() ctx: RequestContext,
        @Args('code') code: string,
        @Args('publicToken') publicToken: string,
        @Args('password') password: string,
    ) {
        return this.applicationService.verifyOtp(ctx, code, publicToken, password);
    }

    @Mutation()
    @Allow(Permission.Public)
    async resendSellerApplicationOtp(
        @Ctx() ctx: RequestContext,
        @Args('publicToken') publicToken: string,
    ) {
        return this.applicationService.resendOtp(ctx, publicToken);
    }

    @Query()
    @Allow(Permission.Public)
    async sellerApplicationStatus(
        @Ctx() ctx: RequestContext,
        @Args('publicToken') publicToken: string,
    ) {
        return this.applicationService.getStatus(ctx, publicToken);
    }
}

import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Permission, RequestContext, Transaction } from '@vendure/core';

import {
    SellerApplicationService,
    StartApplicationInput,
} from '../../onboarding/seller-application.service';

/**
 * Shop API resolver for the Phase 2 seller onboarding flow (ADR-008).
 *
 * Session cookie tracks the applicationId so the caller doesn't need to
 * supply it on every mutation — the resolver reads it from the session.
 * For the initial implementation, the applicationId is returned in the
 * result and must be supplied by the storefront via a session-storage
 * mechanism until full session wiring is added.
 */
@Resolver()
export class SellerApplicationResolver {
    constructor(
        private readonly applicationService: SellerApplicationService,
    ) {}

    @Mutation()
    @Transaction()
    @Allow(Permission.Public)
    async startSellerApplication(
        @Ctx() ctx: RequestContext,
        @Args('input') input: StartApplicationInput,
    ) {
        return this.applicationService.startApplication(ctx, {
            businessName: input.businessName,
            emailAddress: input.emailAddress,
            phone: input.phone,
            password: input.password,
            captchaToken: input.captchaToken,
        });
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.Public)
    async verifySellerApplicationOtp(
        @Ctx() ctx: RequestContext,
        @Args('code') code: string,
        @Args('applicationId') applicationId: string,
    ) {
        return this.applicationService.verifyOtp(ctx, code, applicationId);
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.Public)
    async resendSellerApplicationOtp(
        @Ctx() ctx: RequestContext,
        @Args('applicationId') applicationId: string,
    ) {
        return this.applicationService.resendOtp(ctx, applicationId);
    }

    @Query()
    @Allow(Permission.Public)
    async sellerApplicationStatus(
        @Ctx() ctx: RequestContext,
        @Args('applicationId') applicationId: string,
    ) {
        return this.applicationService.getStatus(ctx, applicationId);
    }
}

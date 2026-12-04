import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, RequestContext } from '@vendure/core';

import { PostpaidDisputeService } from '../../enquiries/postpaid-dispute.service';
import { reviewPostpaidCompletionDisputesPermission } from '../../permissions';

@Resolver()
export class PostpaidDisputeAdminResolver {
    constructor(private readonly disputeService: PostpaidDisputeService) {}

    @Query()
    @Allow(reviewPostpaidCompletionDisputesPermission.Permission)
    async disputedPostpaidEnquiries(
        @Ctx() ctx: RequestContext,
        @Args('skip') skip?: number,
        @Args('take') take?: number,
    ) {
        return this.disputeService.listDisputedEnquiries(ctx, {
            skip: skip ?? 0,
            take: Math.min(take ?? 25, 100),
        });
    }

    @Mutation()
    @Allow(reviewPostpaidCompletionDisputesPermission.Permission)
    async resolvePostpaidCompletionDispute(
        @Ctx() ctx: RequestContext,
        @Args('enquiryId') enquiryId: ID,
        @Args('approveReviewEligibility') approveReviewEligibility: boolean,
        @Args('resolutionNotes') resolutionNotes: string,
    ) {
        return this.disputeService.resolveDispute(ctx, {
            enquiryId,
            approveReviewEligibility,
            resolutionNotes,
        });
    }
}

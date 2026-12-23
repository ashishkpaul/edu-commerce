import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, RequestContext } from '@vendure/core';

import { enquiryListOptions, type EnquiryListArgs } from './enquiry-list-options';
import { PostpaidDisputeService } from '../../enquiries/postpaid-dispute.service';
import { reviewPostpaidCompletionDisputesPermission } from '../../permissions';

@Resolver()
export class PostpaidDisputeAdminResolver {
    constructor(private readonly disputeService: PostpaidDisputeService) {}

    @Query()
    @Allow(reviewPostpaidCompletionDisputesPermission.Permission)
    async disputedPostpaidEnquiries(@Ctx() ctx: RequestContext, @Args() args: EnquiryListArgs) {
        return this.disputeService.listDisputedEnquiries(ctx, enquiryListOptions(args));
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

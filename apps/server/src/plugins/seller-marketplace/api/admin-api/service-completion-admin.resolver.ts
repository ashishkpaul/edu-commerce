import { Args, Mutation, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, RequestContext } from '@vendure/core';

import { CompletionReportService } from '../../enquiries/completion-report.service';
import { reportPostpaidCompletionPermission } from '../../permissions';

@Resolver()
export class ServiceCompletionAdminResolver {
    constructor(private readonly completionReportService: CompletionReportService) {}

    @Mutation()
    @Allow(reportPostpaidCompletionPermission.Permission)
    async reportPostpaidCompletion(
        @Ctx() ctx: RequestContext,
        @Args('enquiryId') enquiryId: ID,
        @Args('completionSummary') completionSummary?: string | null,
    ) {
        return this.completionReportService.reportCompletion(ctx, {
            enquiryId,
            completionSummary,
        });
    }
}

import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, RequestContext } from '@vendure/core';

import { ServiceEnquiryService } from '../../enquiries/service-enquiry.service';
import {
    manageSellerEnquiriesPermission,
    readSellerEnquiriesPermission,
} from '../../permissions';

@Resolver()
export class ServiceEnquiryAdminResolver {
    constructor(private readonly serviceEnquiryService: ServiceEnquiryService) {}

    @Query()
    @Allow(readSellerEnquiriesPermission.Permission)
    async serviceEnquiries(
        @Ctx() ctx: RequestContext,
        @Args('skip') skip?: number,
        @Args('take') take?: number,
    ) {
        return this.serviceEnquiryService.findEnquiriesForChannel(ctx, {
            skip: skip ?? 0,
            take: Math.min(take ?? 25, 100),
        });
    }

    @Query()
    @Allow(readSellerEnquiriesPermission.Permission)
    async serviceEnquiry(@Ctx() ctx: RequestContext, @Args('id') id: ID) {
        return this.serviceEnquiryService.findOneForChannel(ctx, id);
    }

    @Query()
    @Allow(readSellerEnquiriesPermission.Permission)
    async serviceEnquiryAudits(@Ctx() ctx: RequestContext, @Args('enquiryId') enquiryId: ID) {
        return this.serviceEnquiryService.listAuditsForChannel(ctx, enquiryId);
    }

    @Mutation()
    @Allow(manageSellerEnquiriesPermission.Permission)
    async acknowledgeServiceEnquiry(
        @Ctx() ctx: RequestContext,
        @Args('id') id: ID,
        @Args('note') note?: string | null,
    ) {
        return this.serviceEnquiryService.acknowledgeEnquiry(ctx, id, note);
    }

    @Mutation()
    @Allow(manageSellerEnquiriesPermission.Permission)
    async markServiceEnquiryContacted(
        @Ctx() ctx: RequestContext,
        @Args('id') id: ID,
        @Args('note') note?: string | null,
    ) {
        return this.serviceEnquiryService.markEnquiryContacted(ctx, id, note);
    }

    @Mutation()
    @Allow(manageSellerEnquiriesPermission.Permission)
    async convertServiceEnquiry(
        @Ctx() ctx: RequestContext,
        @Args('id') id: ID,
        @Args('note') note?: string | null,
    ) {
        return this.serviceEnquiryService.convertEnquiry(ctx, id, note);
    }

    @Mutation()
    @Allow(manageSellerEnquiriesPermission.Permission)
    async closeServiceEnquiry(
        @Ctx() ctx: RequestContext,
        @Args('id') id: ID,
        @Args('note') note?: string | null,
    ) {
        return this.serviceEnquiryService.closeEnquiry(ctx, id, note);
    }
}

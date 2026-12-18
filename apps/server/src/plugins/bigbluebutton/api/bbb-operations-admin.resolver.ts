import { Args, Mutation, Parent, Query, ResolveField, Resolver } from '@nestjs/graphql';
import {
    Administrator,
    AdministratorService,
    Allow,
    Ctx,
    ID,
    RequestContext,
    Transaction,
    UserInputError,
} from '@vendure/core';

import { AllowanceStatus } from '../allowance/bbb-allowance.service';
import { BbbMeetingState, BbbRoomState } from '../bbb.types';
import { BbbViewScope } from '../services/bbb-scope.service';
import { BbbUsageAdjustment } from '../entities/bbb-usage-adjustment.entity';
import { manageBbbAllowancePermission, readBbbRoomsPermission } from '../permissions';
import {
    BbbFreeRoomSummary,
    BbbMeetingSummary,
    BbbOperationsService,
    PagedResult,
} from '../services/bbb-operations.service';

@Resolver()
export class BbbOperationsAdminResolver {
    constructor(
        private readonly operations: BbbOperationsService,
        private readonly administrators: AdministratorService,
    ) {}

    /** Tells the Dashboard whether it is looking at the whole platform or at one seller Channel. */
    @Query()
    @Allow(readBbbRoomsPermission.Permission)
    bbbViewScope(@Ctx() ctx: RequestContext): Promise<BbbViewScope> {
        return this.operations.viewScope(ctx);
    }

    @Query()
    @Allow(readBbbRoomsPermission.Permission)
    bbbFreeRooms(
        @Ctx() ctx: RequestContext,
        @Args() args: { options?: { skip?: number; take?: number; state?: BbbRoomState; channelId?: ID } },
    ): Promise<PagedResult<BbbFreeRoomSummary>> {
        return this.operations.freeRooms(ctx, args.options ?? {});
    }

    @Query()
    @Allow(readBbbRoomsPermission.Permission)
    bbbMeetings(
        @Ctx() ctx: RequestContext,
        @Args() args: { options?: { skip?: number; take?: number; state?: BbbMeetingState; channelId?: ID; roomId?: ID } },
    ): Promise<PagedResult<BbbMeetingSummary>> {
        return this.operations.meetings(ctx, args.options ?? {});
    }

    @Query()
    @Allow(readBbbRoomsPermission.Permission)
    bbbUsageAdjustments(
        @Ctx() ctx: RequestContext,
        @Args() args: { channelId: ID; take?: number },
    ): Promise<BbbUsageAdjustment[]> {
        return this.operations.adjustments(ctx, args.channelId, args.take);
    }

    @Transaction()
    @Mutation()
    @Allow(manageBbbAllowancePermission.Permission)
    async adjustBbbAllowance(
        @Ctx() ctx: RequestContext,
        @Args() args: { input: { channelId: ID; dayKey?: string; deltaMinutes: number; reason: string } },
    ): Promise<BbbUsageAdjustment> {
        // A correction always names who made it: no administrator behind the session, no correction.
        const administrator: Administrator | undefined = ctx.activeUserId
            ? await this.administrators.findOneByUserId(ctx, ctx.activeUserId)
            : undefined;
        if (!administrator) {
            throw new UserInputError('Only an administrator can correct a free-room allowance.');
        }
        return this.operations.adjust(ctx, args.input, administrator.id);
    }
}

/** The allowance is worked out when the Dashboard asks for it, not for every row of every list. */
@Resolver('BbbFreeRoomSummary')
export class BbbFreeRoomSummaryResolver {
    constructor(private readonly operations: BbbOperationsService) {}

    @ResolveField()
    @Allow(readBbbRoomsPermission.Permission)
    allowance(@Ctx() ctx: RequestContext, @Parent() room: BbbFreeRoomSummary): Promise<AllowanceStatus> {
        return this.operations.allowanceFor(ctx, room.channelId);
    }
}

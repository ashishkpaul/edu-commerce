import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Permission, RequestContext } from '@vendure/core';

import { BbbRoomAccessService } from '../access/bbb-room-access.service';

/**
 * The invited person's side (Task 14.4). Public: the invite token is the credential. Nothing here can create a
 * meeting; an attendee only joins one the seller has started.
 */
@Resolver()
export class BbbRoomAccessShopResolver {
    constructor(private readonly access: BbbRoomAccessService) {}

    @Query()
    @Allow(Permission.Public)
    bbbInviteAccess(@Ctx() ctx: RequestContext, @Args() args: { token: string }) {
        return this.access.previewAttendee(ctx, args.token);
    }

    @Mutation()
    @Allow(Permission.Public)
    joinBbbRoomAsAttendee(@Ctx() ctx: RequestContext, @Args() args: { token: string; displayName: string }) {
        return this.access.joinAttendee(ctx, args.token, args.displayName);
    }
}

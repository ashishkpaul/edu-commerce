import { Inject } from '@nestjs/common';
import { Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, RequestContext } from '@vendure/core';

import { BbbRoomAccessService, ModeratorAccess, ModeratorJoin, denyMessage } from '../access/bbb-room-access.service';
import { ResolvedBigBlueButtonPluginOptions } from '../bigbluebutton.options';
import { BBB_PLUGIN_OPTIONS } from '../constants';
import { manageBbbRoomPermission, readBbbRoomsPermission } from '../permissions';

function view(access: ModeratorAccess) {
    const { decision } = access;
    return {
        outcome: decision.outcome,
        reason: decision.reason,
        message: decision.outcome === 'DENY' ? denyMessage(decision.reason) : null,
        meetingState: access.meetingState,
        allowedMinutes: access.allowedMinutes,
    };
}

/**
 * The seller's own free room: preview, start, join as moderator, invite (Task 14.4). Every handler acts on the
 * active Channel's room only; it takes no room or Channel id from the client, so there is nothing to guess.
 */
@Resolver()
export class BbbRoomAccessAdminResolver {
    constructor(
        private readonly access: BbbRoomAccessService,
        @Inject(BBB_PLUGIN_OPTIONS) private readonly options: ResolvedBigBlueButtonPluginOptions,
    ) {}

    @Query()
    @Allow(readBbbRoomsPermission.Permission)
    async bbbRoomAccess(@Ctx() ctx: RequestContext) {
        return view(await this.access.previewModerator(ctx));
    }

    @Mutation()
    @Allow(manageBbbRoomPermission.Permission)
    async startBbbFreeMeeting(@Ctx() ctx: RequestContext) {
        return view(await this.access.startMeeting(ctx));
    }

    @Mutation()
    @Allow(manageBbbRoomPermission.Permission)
    async joinBbbFreeMeeting(@Ctx() ctx: RequestContext) {
        const joined: ModeratorJoin = await this.access.joinModerator(ctx);
        return { access: view(joined), url: joined.url };
    }

    @Mutation()
    @Allow(manageBbbRoomPermission.Permission)
    async createBbbInvite(@Ctx() ctx: RequestContext) {
        const invite = await this.access.createInvite(ctx);
        const base = this.options.inviteBaseUrl;
        return {
            token: invite.token,
            inviteUrl: base ? `${base.replace(/\/+$/, '')}/${invite.token}` : null,
            expiresAt: invite.expiresAt,
            maxUses: invite.maxUses,
        };
    }
}

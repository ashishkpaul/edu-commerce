import { Injectable } from '@nestjs/common';
import { AdministratorService, ID, Logger, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';
import { In } from 'typeorm';

import { BbbAllowanceService } from '../allowance/bbb-allowance.service';
import { BbbMeetingState, BbbRoomKind, OPEN_MEETING_STATES } from '../bbb.types';
import { cleanDisplayName } from '../bbb-meeting-params';
import { BbbApiClient, BbbUnavailableError } from '../client/bbb-api.client';
import { BBB_DISPLAY_NAME_MAX, BBB_DISPLAY_NAME_MIN, loggerCtx } from '../constants';
import { BbbMeeting } from '../entities/bbb-meeting.entity';
import { BbbRoom } from '../entities/bbb-room.entity';
import { BbbFreeMeetingService, MIN_MEETING_SECONDS } from '../provisioning/bbb-free-meeting.service';
import { BbbScopeService } from '../services/bbb-scope.service';
import { BbbServerService } from '../services/bbb-server.service';
import { BbbInviteService, IssuedInvite, isUsableInvite } from './bbb-invite.service';
import {
    RoomAccessDecision,
    RoomAccessFacts,
    attendeeSafeReason,
    canManageInvites,
    evaluateRoomAccess,
} from './bbb-room-access.policy';
import { BbbSellerGateService } from './bbb-seller-gate.service';
import { BbbJoinRateLimiter } from './bbb-join-rate-limiter';

export interface ModeratorAccess {
    decision: RoomAccessDecision;
    meetingState: BbbMeetingState | null;
    /** Minutes a new meeting could run (0 when none). */
    allowedMinutes: number;
    /** The room's availability window (UTC), or null when it has none. */
    availableFrom: Date | null;
    availableUntil: Date | null;
}

export interface ModeratorJoin extends ModeratorAccess {
    /** Present only when the decision is `JOIN` and BBB confirmed the meeting. Never stored or logged. */
    url: string | null;
}

export interface AttendeeAccess {
    outcome: 'JOIN' | 'WAIT' | 'DENY';
    reason: 'INVITE_INVALID' | 'NOT_STARTED' | 'NOT_OPEN_YET' | 'CLOSED' | 'NOT_AVAILABLE' | null;
    /** Only with `NOT_OPEN_YET`: when the room opens. */
    opensAt: Date | null;
}

export interface AttendeeJoin extends AttendeeAccess {
    url: string | null;
}

const IP_WINDOW_MS = 5 * 60_000;
const IP_MAX_ATTEMPTS = 30;

/**
 * Preview, start and join for the free room (Task 14.4). Every path gathers the same facts and asks
 * `evaluateRoomAccess`, so the preview and the join action cannot disagree, and only a moderator's `start` can
 * reserve a meeting, and only after the policy said `START` (PLUGIN-ROADMAP B6). A join URL is built per request
 * from the meeting BBB has just confirmed, and is returned to the caller without being stored or logged (B5).
 *
 * The seller's readiness is part of the facts, read through the seller plugin's contract port (DEC-083), so a
 * suspended seller cannot start, preview or join, and its learners cannot join, with no meeting row, allowance
 * grant or BBB call created.
 */
@Injectable()
export class BbbRoomAccessService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly scopes: BbbScopeService,
        private readonly gate: BbbSellerGateService,
        private readonly allowance: BbbAllowanceService,
        private readonly servers: BbbServerService,
        private readonly meetings: BbbFreeMeetingService,
        private readonly invites: BbbInviteService,
        private readonly client: BbbApiClient,
        private readonly administrators: AdministratorService,
        private readonly limiter: BbbJoinRateLimiter,
    ) {}

    // ---- moderator (the seller, Admin API) ----

    async previewModerator(ctx: RequestContext, now: Date = new Date()): Promise<ModeratorAccess> {
        return (await this.moderatorFacts(ctx, now)).access;
    }

    /** Reserves a meeting when, and only when, the policy says `START`. Joins an already open one instead. */
    async startMeeting(ctx: RequestContext, now: Date = new Date()): Promise<ModeratorAccess> {
        const { access, room } = await this.moderatorFacts(ctx, now);
        if (access.decision.outcome === 'START' && room) {
            await this.meetings.reserve(ctx, room.id, now);
            return (await this.moderatorFacts(ctx, now)).access;
        }
        return access;
    }

    async joinModerator(ctx: RequestContext, now: Date = new Date()): Promise<ModeratorJoin> {
        const { access, meeting } = await this.moderatorFacts(ctx, now);
        if (access.decision.outcome !== 'JOIN' || !meeting) {
            return { ...access, url: null };
        }
        const confirmed = await this.confirmedMeeting(ctx, meeting);
        if (!confirmed) {
            return { ...access, decision: { outcome: 'DENY', reason: 'MEETING_ENDED' }, url: null };
        }
        const fullName = (await this.moderatorName(ctx)) ?? 'Teacher';
        const url = this.client.buildJoinUrl(confirmed.credentials, {
            meetingID: meeting.bbbMeetingId,
            fullName,
            role: 'MODERATOR',
            userID: `mod-${String(ctx.activeUserId ?? 'unknown')}`,
        });
        Logger.verbose(`Moderator join issued for meeting ${String(meeting.id)}`, loggerCtx);
        return { ...access, url };
    }

    async createInvite(ctx: RequestContext, now: Date = new Date()): Promise<IssuedInvite> {
        const scope = await this.scopes.scope(ctx);
        const room = await this.roomFor(ctx, scope.channelId);
        const sellerCanUseBbb = scope.platform ? false : await this.gate.canUseBbb(ctx, scope.channelId);
        const decision = canManageInvites({ platformView: scope.platform, sellerCanUseBbb, room: room ? { state: room.state } : null });
        if (decision.outcome === 'DENY' || !room) {
            throw new UserInputError(denyMessage(decision.reason));
        }
        return this.invites.issue(ctx, room, ctx.activeUserId ?? null, now);
    }

    // ---- attendee (an invited person, Shop API, no account) ----

    async previewAttendee(ctx: RequestContext, token: string, now: Date = new Date()): Promise<AttendeeAccess> {
        this.limit(ctx, token);
        return (await this.attendeeFacts(ctx, token, now)).access;
    }

    async joinAttendee(ctx: RequestContext, token: string, displayName: string, now: Date = new Date()): Promise<AttendeeJoin> {
        this.limit(ctx, token);
        const name = cleanDisplayName(displayName);
        if (!name) {
            throw new UserInputError(`Enter a name of ${BBB_DISPLAY_NAME_MIN} to ${BBB_DISPLAY_NAME_MAX} characters.`);
        }
        const { access, invite, meeting } = await this.attendeeFacts(ctx, token, now);
        if (access.outcome !== 'JOIN' || !invite || !meeting) {
            return { ...access, url: null };
        }
        const confirmed = await this.confirmedMeeting(ctx, meeting);
        if (!confirmed) {
            return { outcome: 'DENY', reason: 'NOT_AVAILABLE', opensAt: null, url: null };
        }
        // Spend the use only now that BBB has confirmed the meeting, so an outage does not burn the invite.
        if (!(await this.invites.spend(ctx, invite.id, now))) {
            return { outcome: 'DENY', reason: 'INVITE_INVALID', opensAt: null, url: null };
        }
        const url = this.client.buildJoinUrl(confirmed.credentials, {
            meetingID: meeting.bbbMeetingId,
            fullName: name,
            role: 'VIEWER',
            userID: `inv-${String(invite.id)}`,
        });
        Logger.verbose(`Attendee join issued for meeting ${String(meeting.id)}`, loggerCtx);
        return { ...access, url };
    }

    // ---- shared ----

    private async moderatorFacts(ctx: RequestContext, now: Date) {
        const scope = await this.scopes.scope(ctx);
        // The platform view has no room of its own, so nothing about a seller is read for it.
        const room = scope.platform ? null : await this.roomFor(ctx, scope.channelId);
        const sellerCanUseBbb = scope.platform ? false : await this.gate.canUseBbb(ctx, scope.channelId);
        const meeting = room && sellerCanUseBbb ? await this.openMeeting(ctx, room.id) : null;
        const noOpenMeeting = !meeting;
        const status = room && sellerCanUseBbb && noOpenMeeting ? await this.allowance.status(ctx, room.channelId, now) : null;
        const serverAvailable = status ? Boolean(await this.servers.pickServerForNewMeeting(ctx)) : false;

        const facts: RoomAccessFacts = {
            actor: 'MODERATOR',
            platformView: scope.platform,
            sellerCanUseBbb,
            room: room ? { state: room.state, availableFrom: room.availableFrom, availableUntil: room.availableUntil } : null,
            meeting: meeting ? { state: meeting.state, scheduledEndAt: meeting.scheduledEndAt } : null,
            inviteUsable: false,
            allowedSeconds: status?.allowedSeconds ?? 0,
            serverAvailable,
            minMeetingSeconds: MIN_MEETING_SECONDS,
            now,
        };
        const decision = evaluateRoomAccess(facts);
        return {
            room,
            meeting,
            access: {
                decision,
                meetingState: meeting?.state ?? null,
                allowedMinutes: Math.floor((status?.allowedSeconds ?? 0) / 60),
                availableFrom: room?.availableFrom ?? null,
                availableUntil: room?.availableUntil ?? null,
            } satisfies ModeratorAccess,
        };
    }

    private async attendeeFacts(ctx: RequestContext, token: string, now: Date) {
        const invite = await this.invites.find(ctx, token);
        const usable = isUsableInvite(invite, now);
        const room = usable
            ? ((await this.connection.getRepository(ctx, BbbRoom).findOne({ where: { id: invite!.roomId } })) ?? null)
            : null;
        const sellerCanUseBbb = room ? await this.gate.canUseBbb(ctx, room.channelId) : false;
        const meeting = room && sellerCanUseBbb ? await this.openMeeting(ctx, room.id) : null;
        const decision = evaluateRoomAccess({
            actor: 'ATTENDEE',
            platformView: false,
            sellerCanUseBbb,
            room: room ? { state: room.state, availableFrom: room.availableFrom, availableUntil: room.availableUntil } : null,
            meeting: meeting ? { state: meeting.state, scheduledEndAt: meeting.scheduledEndAt } : null,
            inviteUsable: usable,
            allowedSeconds: 0,
            serverAvailable: false,
            minMeetingSeconds: MIN_MEETING_SECONDS,
            now,
        });
        const access: AttendeeAccess =
            decision.outcome === 'DENY'
                ? {
                      outcome: 'DENY',
                      reason: attendeeSafeReason(decision.reason),
                      // Only a holder of a usable invite gets here, so the opening time is not shown to strangers.
                      opensAt: decision.reason === 'NOT_OPEN_YET' ? (room?.availableFrom ?? null) : null,
                  }
                : { outcome: decision.outcome === 'START' ? 'WAIT' : decision.outcome, reason: null, opensAt: null };
        return { access, invite: usable ? invite : null, meeting };
    }

    private async roomFor(ctx: RequestContext, channelId: ID): Promise<BbbRoom | null> {
        return (await this.connection.getRepository(ctx, BbbRoom).findOne({ where: { channelId, kind: BbbRoomKind.FREE } })) ?? null;
    }

    private async openMeeting(ctx: RequestContext, roomId: ID): Promise<BbbMeeting | null> {
        return (await this.connection.getRepository(ctx, BbbMeeting).findOne({ where: { roomId, state: In([...OPEN_MEETING_STATES]) } })) ?? null;
    }

    /**
     * Liveness (PLUGIN-ROADMAP B5): BBB must know the meeting and not have ended it. `running` is not used, because
     * BBB reports it false until the first person joins. Returns undefined when BBB does not know the meeting; an
     * outage is an error for the caller to show, never a reason to guess.
     */
    private async confirmedMeeting(ctx: RequestContext, meeting: BbbMeeting) {
        if (!meeting.serverId) return undefined;
        const credentials = await this.servers.getCredentials(ctx, meeting.serverId);
        try {
            const info = await this.client.getMeetingInfo(credentials, meeting.bbbMeetingId);
            if (!info || (info.endTime && info.endTime > 0)) return undefined;
            return { credentials, info };
        } catch (error) {
            if (error instanceof BbbUnavailableError) {
                throw new UserInputError('Live sessions are not available right now. Please try again in a moment.');
            }
            throw error;
        }
    }

    private async moderatorName(ctx: RequestContext): Promise<string | null> {
        if (!ctx.activeUserId) return null;
        const admin = await this.administrators.findOneByUserId(ctx, ctx.activeUserId);
        return cleanDisplayName(admin ? `${admin.firstName} ${admin.lastName}` : null);
    }

    private limit(ctx: RequestContext, token: string): void {
        const ip = ctx.req?.ip ?? 'unknown';
        this.limiter.assertAllowed(`ip:${ip}`, IP_MAX_ATTEMPTS, IP_WINDOW_MS);
        this.limiter.assertAllowed(`token:${String(token).slice(0, 12)}`, 20, IP_WINDOW_MS);
    }
}

/** What a moderator is told. Longer than the attendee's reasons, because a seller can act on them. */
export function denyMessage(reason: string | null): string {
    switch (reason) {
        case 'SELLER_NOT_ACTIVE':
            return 'Live sessions are not available for this account right now. Please contact the marketplace.';
        case 'PLATFORM_VIEW':
            return 'Open a seller Channel to use its free room.';
        case 'ROOM_MISSING':
            return 'This account has no free room yet.';
        case 'ALLOWANCE_EXHAUSTED':
            return 'The free room allowance is used up for now. Try again after it resets.';
        case 'NO_SERVER':
            return 'Live sessions are not available right now. Please try again later.';
        case 'NOT_OPEN_YET':
            return 'This room is not open yet. It opens at the time set in its availability window.';
        case 'WINDOW_CLOSED':
            return 'This room is closed. Its availability window has ended. Change or clear the window to start a meeting.';
        case 'MEETING_ENDED':
            return 'This meeting has ended.';
        default:
            return 'This room is not available.';
    }
}

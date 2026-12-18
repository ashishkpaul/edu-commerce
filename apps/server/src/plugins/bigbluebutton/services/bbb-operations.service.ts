import { Injectable } from '@nestjs/common';
import { Channel, ForbiddenError, ID, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';
import { In } from 'typeorm';

import { BbbAllowanceService } from '../allowance/bbb-allowance.service';
import { istDayKey } from '../allowance/ist-calendar';
import { BbbMeetingState, BbbRoomKind, BbbRoomState, OPEN_MEETING_STATES } from '../bbb.types';
import { BbbAllowanceGrant } from '../entities/bbb-allowance-grant.entity';
import { BbbMeeting } from '../entities/bbb-meeting.entity';
import { BbbRoom } from '../entities/bbb-room.entity';
import { BbbUsageAdjustment } from '../entities/bbb-usage-adjustment.entity';
import { BbbUsageKind, BbbUsageLedgerEntry } from '../entities/bbb-usage-ledger-entry.entity';
import { BbbScopeService, BbbViewScope } from './bbb-scope.service';

export const MAX_OPERATIONS_PAGE_SIZE = 50;
/** One correction moves at most one day, so a typo cannot hand a seller weeks of free time. */
export const MAX_ADJUSTMENT_MINUTES = 1440;

export interface BbbMeetingSummary {
    id: ID;
    createdAt: Date;
    roomId: ID;
    channelId: ID;
    serverId: ID | null;
    state: BbbMeetingState;
    scheduledEndAt: Date | null;
    startedAt: Date | null;
    endedAt: Date | null;
    attemptCount: number;
    lastError: string | null;
    reservedSeconds: number | null;
    /** The ledger's seconds once the meeting is settled, otherwise null. */
    usedSeconds: number | null;
}

export interface BbbFreeRoomSummary {
    id: ID;
    channelId: ID;
    channelCode: string | null;
    sellerName: string | null;
    name: string;
    state: BbbRoomState;
    lastError: string | null;
    failureCount: number;
    updatedAt: Date;
    openMeeting: BbbMeetingSummary | null;
}

export interface PagedResult<T> {
    items: T[];
    totalItems: number;
}

export interface PageOptions {
    skip?: number | null;
    take?: number | null;
}

/** Looks up the display names of Channels and their sellers. A separate class so tests can replace it. */
@Injectable()
export class BbbChannelLabelReader {
    constructor(private readonly connection: TransactionalConnection) {}

    async labels(ctx: RequestContext, channelIds: ID[]): Promise<Map<string, { code: string; sellerName: string | null }>> {
        const out = new Map<string, { code: string; sellerName: string | null }>();
        if (channelIds.length === 0) {
            return out;
        }
        const channels = await this.connection
            .getRepository(ctx, Channel)
            .find({ where: { id: In(channelIds) }, relations: { seller: true } });
        for (const channel of channels) {
            out.set(String(channel.id), { code: channel.code, sellerName: channel.seller?.name ?? null });
        }
        return out;
    }
}

/**
 * Read side and one correction for the portal Dashboard (AI-GUIDE Task 14.2 and 14.3 follow-up). Everything here
 * is guarded by portal permissions in the resolver: it lists every seller's room, so it must never be reachable
 * from a seller Role.
 */
@Injectable()
export class BbbOperationsService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly allowance: BbbAllowanceService,
        private readonly labels: BbbChannelLabelReader,
        private readonly scopes: BbbScopeService,
    ) {}

    /** What this request may see, for the Dashboard to shape its pages. */
    viewScope(ctx: RequestContext): Promise<BbbViewScope> {
        return this.scopes.scope(ctx);
    }

    async freeRooms(
        ctx: RequestContext,
        options: PageOptions & { state?: BbbRoomState | null; channelId?: ID | null } = {},
    ): Promise<PagedResult<BbbFreeRoomSummary>> {
        const { skip, take } = this.page(options);
        const scope = await this.scopes.scope(ctx);
        const where: Record<string, unknown> = { kind: BbbRoomKind.FREE };
        if (options.state) where.state = options.state;
        // A seller Channel always reads its own Channel; a client-supplied id never widens that.
        const channelId = scope.platform ? options.channelId : scope.channelId;
        if (channelId) where.channelId = channelId;
        const [rooms, totalItems] = await this.connection
            .getRepository(ctx, BbbRoom)
            .findAndCount({ where, order: { updatedAt: 'DESC', id: 'DESC' }, skip, take });
        const [labels, open] = await Promise.all([
            this.labels.labels(ctx, rooms.map(room => room.channelId)),
            this.openMeetings(ctx, rooms.map(room => room.id)),
        ]);
        const summaries = await this.summaries(ctx, [...open.values()], scope);
        return {
            totalItems,
            items: rooms.map(room => ({
                id: room.id,
                channelId: room.channelId,
                channelCode: labels.get(String(room.channelId))?.code ?? null,
                sellerName: labels.get(String(room.channelId))?.sellerName ?? null,
                name: room.name,
                state: room.state,
                // Error text can name infrastructure, so a seller sees the state and not the detail.
                lastError: scope.platform ? room.lastError : null,
                failureCount: room.failureCount,
                updatedAt: room.updatedAt,
                openMeeting: open.has(String(room.id)) ? (summaries.get(String(open.get(String(room.id))!.id)) ?? null) : null,
            })),
        };
    }

    async meetings(
        ctx: RequestContext,
        options: PageOptions & { state?: BbbMeetingState | null; channelId?: ID | null; roomId?: ID | null } = {},
    ): Promise<PagedResult<BbbMeetingSummary>> {
        const { skip, take } = this.page(options);
        const scope = await this.scopes.scope(ctx);
        const where: Record<string, unknown> = {};
        if (options.state) where.state = options.state;
        const channelId = scope.platform ? options.channelId : scope.channelId;
        if (channelId) where.channelId = channelId;
        // A room id from another Channel simply matches nothing, because the Channel filter above still applies.
        if (options.roomId) where.roomId = options.roomId;
        const [meetings, totalItems] = await this.connection
            .getRepository(ctx, BbbMeeting)
            .findAndCount({ where, order: { createdAt: 'DESC', id: 'DESC' }, skip, take });
        const summaries = await this.summaries(ctx, meetings, scope);
        return { totalItems, items: meetings.map(meeting => summaries.get(String(meeting.id))!) };
    }

    /** The allowance of one Channel, the same numbers a reservation uses. A seller can read only its own. */
    async allowanceFor(ctx: RequestContext, channelId: ID) {
        const scope = await this.scopes.scope(ctx);
        if (!scope.platform && String(channelId) !== String(scope.channelId)) {
            throw new ForbiddenError();
        }
        return this.allowance.status(ctx, channelId);
    }

    /** Correction history carries internal reasons, so it is for platform operations only. */
    async adjustments(ctx: RequestContext, channelId: ID, take?: number | null): Promise<BbbUsageAdjustment[]> {
        await this.scopes.requirePlatform(ctx);
        return this.connection.getRepository(ctx, BbbUsageAdjustment).find({
            where: { channelId },
            order: { createdAt: 'DESC', id: 'DESC' },
            take: Math.min(Math.max(1, Math.floor(take ?? 20)), MAX_OPERATIONS_PAGE_SIZE),
        });
    }

    /**
     * Credits (negative) or adds (positive) whole minutes to one IST day of a Channel's free-room use. The original
     * grants and ledger rows are not changed: the correction is its own row with the reason and who made it.
     */
    async adjust(
        ctx: RequestContext,
        input: { channelId: ID; dayKey?: string | null; deltaMinutes: number; reason: string },
        actorAdministratorId: ID | null,
    ): Promise<BbbUsageAdjustment> {
        await this.scopes.requirePlatform(ctx);
        if (!Number.isInteger(input.deltaMinutes) || input.deltaMinutes === 0 || Math.abs(input.deltaMinutes) > MAX_ADJUSTMENT_MINUTES) {
            throw new UserInputError(`The adjustment must be a non-zero whole number of minutes, at most ${MAX_ADJUSTMENT_MINUTES}.`);
        }
        const room = await this.connection
            .getRepository(ctx, BbbRoom)
            .findOne({ where: { channelId: input.channelId, kind: BbbRoomKind.FREE } });
        if (!room) {
            throw new UserInputError('That Channel has no free room.');
        }
        return this.allowance.adjust(ctx, {
            channelId: input.channelId,
            dayKey: input.dayKey?.trim() || istDayKey(new Date()),
            deltaSeconds: input.deltaMinutes * 60,
            reason: input.reason,
            actorAdministratorId,
        });
    }

    private page(options: PageOptions): { skip: number; take: number } {
        return {
            skip: Math.max(0, Math.floor(options.skip ?? 0)),
            take: Math.min(Math.max(1, Math.floor(options.take ?? 20)), MAX_OPERATIONS_PAGE_SIZE),
        };
    }

    private async openMeetings(ctx: RequestContext, roomIds: ID[]): Promise<Map<string, BbbMeeting>> {
        const out = new Map<string, BbbMeeting>();
        if (roomIds.length === 0) {
            return out;
        }
        const meetings = await this.connection
            .getRepository(ctx, BbbMeeting)
            .find({ where: { roomId: In(roomIds), state: In([...OPEN_MEETING_STATES]) } });
        for (const meeting of meetings) {
            out.set(String(meeting.roomId), meeting);
        }
        return out;
    }

    private async summaries(
        ctx: RequestContext,
        meetings: BbbMeeting[],
        scope: BbbViewScope,
    ): Promise<Map<string, BbbMeetingSummary>> {
        const out = new Map<string, BbbMeetingSummary>();
        if (meetings.length === 0) {
            return out;
        }
        const ids = meetings.map(meeting => meeting.id);
        const [grants, ledger] = await Promise.all([
            this.connection.getRepository(ctx, BbbAllowanceGrant).find({ where: { meetingId: In(ids) } }),
            this.connection
                .getRepository(ctx, BbbUsageLedgerEntry)
                .find({ where: { meetingId: In(ids), kind: BbbUsageKind.MEETING_SECONDS } }),
        ]);
        const reserved = new Map(grants.map(grant => [String(grant.meetingId), grant.reservedSeconds]));
        const used = new Map(ledger.map(entry => [String(entry.meetingId), entry.seconds]));
        for (const meeting of meetings) {
            out.set(String(meeting.id), {
                id: meeting.id,
                createdAt: meeting.createdAt,
                roomId: meeting.roomId,
                channelId: meeting.channelId,
                // Which server ran it, and why it failed, are platform details.
                serverId: scope.platform ? meeting.serverId : null,
                state: meeting.state,
                scheduledEndAt: meeting.scheduledEndAt,
                startedAt: meeting.startedAt,
                endedAt: meeting.endedAt,
                attemptCount: meeting.attemptCount,
                lastError: scope.platform ? meeting.lastError : null,
                reservedSeconds: reserved.get(String(meeting.id)) ?? null,
                usedSeconds: used.get(String(meeting.id)) ?? null,
            });
        }
        return out;
    }
}

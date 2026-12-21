import { Injectable } from '@nestjs/common';
import { EventBus, ID, Logger, RequestContext, TransactionalConnection } from '@vendure/core';

import { BbbMeetingState, BbbRoomState } from '../bbb.types';
import { BbbAllowanceService } from '../allowance/bbb-allowance.service';
import { BbbMeetingCompletedEvent } from '../bbb-events';
import { loggerCtx } from '../constants';
import { BbbAllowanceGrant } from '../entities/bbb-allowance-grant.entity';
import { BbbMeeting } from '../entities/bbb-meeting.entity';
import { BbbRoom } from '../entities/bbb-room.entity';
import { BbbUsageKind } from '../entities/bbb-usage-ledger-entry.entity';
import { BbbStateService } from '../services/bbb-state.service';

export type CompletionSource = 'WEBHOOK' | 'RECONCILIATION';

/**
 * Where the end time came from. It is logged with every completion because the billed time depends on it:
 * a callback is billed to the moment this server received it, `BBB_END_TIME` is BBB's own end time, and when BBB
 * has already forgotten the meeting (`notFound`) its real end is unknown, so the scheduled end (if it has passed)
 * or the time of the check is used. A `notFound` answer alone therefore proves that BBB closed the meeting, not
 * how long it ran (DEC-085, DEC-096).
 */
export type CompletionEndBasis = 'CALLBACK_RECEIVED_AT' | 'BBB_END_TIME' | 'SCHEDULED_END' | 'RECONCILIATION_TIME';

export interface CompletionResult {
    /** True only for the call that actually completed the meeting. A repeat, or a meeting not running, is false. */
    completed: boolean;
    billedSeconds: number;
    /** Why nothing changed, when `completed` is false. */
    reason?: 'NOT_FOUND' | 'NOT_ACTIVE';
}

/**
 * Seconds to bill for a meeting that ran from `startedAt` to `endedAt`: whole seconds, never negative, and never
 * more than the reservation. The reservation is the maximum-duration ceiling (PLUGIN-ROADMAP B9): a missed or late
 * end event can never charge more than the time that was set aside. Pure, so it is tested without a database.
 */
export function billedSecondsFor(startedAt: Date | null, endedAt: Date, reservedSeconds: number): number {
    const reserved = Math.max(0, Math.floor(reservedSeconds));
    if (!startedAt) {
        return 0;
    }
    const ran = Math.floor((endedAt.getTime() - startedAt.getTime()) / 1000);
    return Math.min(Math.max(0, Number.isFinite(ran) ? ran : 0), reserved);
}

/**
 * The one place a meeting is completed (PLUGIN-ROADMAP B4). The end callback and the reconciliation job both call
 * `complete`. In one transaction it locks the meeting row, writes the usage fact, moves the meeting to COMPLETED and
 * the room to IDLE, so the room can start another meeting. Running it again finds the meeting already COMPLETED
 * and changes nothing, and the ledger's unique key is a second guard. Settled usage is the billed time, so time that
 * was reserved but not used goes back to the allowance.
 */
@Injectable()
export class BbbMeetingCompletionService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly allowance: BbbAllowanceService,
        private readonly state: BbbStateService,
        private readonly eventBus: EventBus,
    ) {}

    async complete(
        ctx: RequestContext,
        meetingId: ID,
        input: { endedAt: Date; source: CompletionSource; endBasis?: CompletionEndBasis },
    ): Promise<CompletionResult> {
        const result = await this.connection.withTransaction(ctx, txCtx => this.completeInTransaction(txCtx, meetingId, input));
        if (result.completed && result.channelId != null) {
            // After the transaction, like every event of this plugin.
            await this.eventBus.publish(new BbbMeetingCompletedEvent(ctx, meetingId, result.channelId, result.billedSeconds));
        }
        return { completed: result.completed, billedSeconds: result.billedSeconds, reason: result.reason };
    }

    private async completeInTransaction(
        txCtx: RequestContext,
        meetingId: ID,
        input: { endedAt: Date; source: CompletionSource; endBasis?: CompletionEndBasis },
    ): Promise<CompletionResult & { channelId?: ID }> {
        const meetingRepo = this.connection.getRepository(txCtx, BbbMeeting);
        const meeting = await meetingRepo
            .createQueryBuilder('meeting')
            .setLock('pessimistic_write')
            .where('meeting.id = :meetingId', { meetingId })
            .getOne();
        if (!meeting) {
            return { completed: false, billedSeconds: 0, reason: 'NOT_FOUND' };
        }
        if (meeting.state !== BbbMeetingState.ACTIVE) {
            // COMPLETED: a repeat. FAILED, PENDING, PROVISIONING: it never ran, so there is nothing to settle.
            return { completed: false, billedSeconds: 0, reason: 'NOT_ACTIVE' };
        }

        const grant = await this.connection.getRepository(txCtx, BbbAllowanceGrant).findOne({ where: { meetingId: meeting.id } });
        const endedAt = new Date(Math.max(input.endedAt.getTime(), meeting.startedAt?.getTime() ?? 0));
        const billedSeconds = billedSecondsFor(meeting.startedAt, endedAt, grant?.reservedSeconds ?? 0);

        await this.allowance.appendUsage(txCtx, {
            meetingId: meeting.id,
            kind: BbbUsageKind.MEETING_SECONDS,
            seconds: billedSeconds,
            source: 'COMPLETION',
        });
        await this.state.transitionMeeting(txCtx, meeting.id, BbbMeetingState.COMPLETED, {
            expectedVersion: meeting.version,
            patch: { endedAt, lastError: null },
        });

        const room = await this.connection
            .getRepository(txCtx, BbbRoom)
            .createQueryBuilder('room')
            .setLock('pessimistic_write')
            .where('room.id = :roomId', { roomId: meeting.roomId })
            .getOne();
        if (room?.state === BbbRoomState.ACTIVE) {
            await this.state.transitionRoom(txCtx, room.id, BbbRoomState.IDLE, { expectedVersion: room.version });
        }
        // Ids, times and seconds only: never a token, a secret or a join link.
        Logger.info(
            `BBB meeting ${String(meeting.id)} completed by ${input.source} ` +
                `(end time basis: ${input.endBasis ?? 'not stated'}): ` +
                `started ${meeting.startedAt?.toISOString() ?? 'unknown'}, ended ${endedAt.toISOString()}, ` +
                `reserved ${grant?.reservedSeconds ?? 0}s, billed ${billedSeconds}s.`,
            loggerCtx,
        );
        return { completed: true, billedSeconds, channelId: meeting.channelId };
    }
}

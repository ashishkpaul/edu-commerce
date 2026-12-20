import { Inject, Injectable } from '@nestjs/common';
import { EntityNotFoundError, EventBus, ID, RequestContext, TransactionalConnection } from '@vendure/core';
import { randomBytes } from 'crypto';
import { In } from 'typeorm';

import { BbbAllowanceService } from '../allowance/bbb-allowance.service';
import { BbbMeetingState, BbbRoomKind, BbbRoomState, OPEN_MEETING_STATES } from '../bbb.types';
import { BbbAllowanceExhaustedError, BbbNoServerAvailableError, BbbRoomWindowError } from '../bbb-errors';
import { BbbMeetingReservedEvent } from '../bbb-events';
import { BBB_PLUGIN_OPTIONS } from '../constants';
import { ResolvedBigBlueButtonPluginOptions } from '../bigbluebutton.options';
import { BbbMeeting } from '../entities/bbb-meeting.entity';
import { BbbRoom } from '../entities/bbb-room.entity';
import { BbbServerService } from '../services/bbb-server.service';
import { BbbStateService } from '../services/bbb-state.service';

/** Below this a meeting is not worth starting: it would end before anyone can join. */
export const MIN_MEETING_SECONDS = 60;

export interface FreeMeetingReservation {
    meeting: BbbMeeting;
    room: BbbRoom;
    /** False when the room already had an open meeting and the caller should join that one. */
    created: boolean;
}

/**
 * Reserves a free-room meeting (Task 14.3). One short transaction, run under a row lock on the room, so for one
 * Channel there is exactly one writer of the allowance (PLUGIN-ROADMAP B7) and two requests at once produce one
 * meeting. The lock is held only for the transaction, never for the meeting's length (ADR-005). The provisioning
 * job is queued after commit, through an event (B2).
 */
@Injectable()
export class BbbFreeMeetingService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly allowance: BbbAllowanceService,
        private readonly servers: BbbServerService,
        private readonly state: BbbStateService,
        private readonly eventBus: EventBus,
        @Inject(BBB_PLUGIN_OPTIONS) private readonly options: ResolvedBigBlueButtonPluginOptions,
    ) {}

    async reserve(ctx: RequestContext, roomId: ID, now: Date = new Date()): Promise<FreeMeetingReservation> {
        const result = await this.connection.withTransaction(ctx, txCtx => this.reserveInTransaction(txCtx, roomId, now));
        if (result.created) {
            // After the transaction, so the job can never run before the meeting row is durable.
            await this.eventBus.publish(new BbbMeetingReservedEvent(ctx, result.meeting.id));
        }
        return result;
    }

    private async reserveInTransaction(txCtx: RequestContext, roomId: ID, now: Date): Promise<FreeMeetingReservation> {
        const roomRepo = this.connection.getRepository(txCtx, BbbRoom);
        const room = await roomRepo
            .createQueryBuilder('room')
            .setLock('pessimistic_write')
            .where('room.id = :roomId', { roomId })
            .getOne();
        if (!room) {
            throw new EntityNotFoundError('BbbRoom', roomId);
        }
        if (room.kind !== BbbRoomKind.FREE) {
            throw new Error(`Room ${String(room.id)} is not a free room.`);
        }

        const meetingRepo = this.connection.getRepository(txCtx, BbbMeeting);
        const open = await meetingRepo.findOne({ where: { roomId: room.id, state: In([...OPEN_MEETING_STATES]) } });
        if (open) {
            return { meeting: open, room, created: false };
        }
        if (room.state !== BbbRoomState.IDLE && room.state !== BbbRoomState.FAILED) {
            // A room that is busy but has no open meeting means the data is inconsistent. Do not guess.
            throw new Error(`Room ${String(room.id)} is ${room.state} but has no open meeting.`);
        }

        // The availability window is read under the same row lock as everything else, so a window edited a moment
        // ago cannot be missed. `windowSeconds` is how long a meeting started now may run, or null without a window.
        let windowSeconds: number | null = null;
        if (room.availableFrom && now.getTime() < room.availableFrom.getTime()) {
            throw new BbbRoomWindowError('NOT_OPEN_YET');
        }
        if (room.availableUntil) {
            windowSeconds = Math.floor((room.availableUntil.getTime() - now.getTime()) / 1000);
            if (windowSeconds < MIN_MEETING_SECONDS) {
                throw new BbbRoomWindowError('WINDOW_CLOSED');
            }
        }

        const server = await this.servers.pickServerForNewMeeting(txCtx);
        if (!server) {
            throw new BbbNoServerAvailableError();
        }

        const status = await this.allowance.status(txCtx, room.channelId, now);
        if (status.allowedSeconds < MIN_MEETING_SECONDS) {
            throw new BbbAllowanceExhaustedError();
        }
        // A meeting cannot outlast the window, so it never reserves more allowance than the window can use.
        const reservedSeconds = windowSeconds === null ? status.allowedSeconds : Math.min(status.allowedSeconds, windowSeconds);

        // BBB's `duration` covers the allowance plus join grace, poll interval and end buffer (ADR-005), and never
        // runs past the end of the availability window: BBB itself ends the meeting there.
        const unclampedDuration =
            reservedSeconds + this.options.joinGraceSeconds + this.options.pollIntervalSeconds + this.options.endBufferSeconds;
        const durationSeconds = windowSeconds === null ? unclampedDuration : Math.min(unclampedDuration, windowSeconds);
        const meeting = await meetingRepo.save(
            new BbbMeeting({
                roomId: room.id,
                channelId: room.channelId,
                serverId: server.id,
                bbbMeetingId: `${room.roomUid}-${randomBytes(6).toString('hex')}`,
                state: BbbMeetingState.PENDING,
                scheduledEndAt: new Date(now.getTime() + durationSeconds * 1000),
            }),
        );
        await this.allowance.createGrant(txCtx, {
            channelId: room.channelId,
            meetingId: meeting.id,
            reservedSeconds,
            now,
        });
        const movedRoom = await this.state.transitionRoom(txCtx, room.id, BbbRoomState.PROVISIONING, {
            expectedVersion: room.version,
        });
        return { meeting, room: movedRoom, created: true };
    }
}

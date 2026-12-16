import { Injectable } from '@nestjs/common';
import { EntityNotFoundError, ID, RequestContext, TransactionalConnection } from '@vendure/core';

import { BbbMeetingState, BbbRoomState } from '../bbb.types';
import { assertMeetingTransition, assertRoomTransition } from '../bbb-state-machines';
import { BbbMeeting } from '../entities/bbb-meeting.entity';
import { BbbRoom } from '../entities/bbb-room.entity';

/**
 * Thrown when another writer changed the row between this caller's read and its update (the optimistic
 * `version` did not match), or the row left the state the caller expected. It is safe to re-read and retry.
 */
export class BbbConcurrentModificationError extends Error {
    constructor(
        readonly entity: 'room' | 'meeting',
        readonly id: ID,
    ) {
        super(`BBB ${entity} ${String(id)} was changed by another writer`);
        this.name = 'BbbConcurrentModificationError';
    }
}

export type RoomPatch = Partial<Pick<BbbRoom, 'lastError' | 'failureCount'>>;
export type MeetingPatch = Partial<
    Pick<
        BbbMeeting,
        'serverId' | 'internalMeetingId' | 'scheduledEndAt' | 'startedAt' | 'endedAt' | 'attemptCount' | 'lastError'
    >
>;

/**
 * The only writer of room and meeting state (PLUGIN-ROADMAP B1). A move is checked against the transition
 * table and applied with one `UPDATE ... WHERE id AND state AND version`, which also bumps `version`. If the
 * row is gone from that state or version the update touches nothing and the call throws, so a stale worker
 * can never overwrite a newer one. Callers that must not conflict (the completion path, B4) take a row lock
 * first and read inside the same transaction.
 */
@Injectable()
export class BbbStateService {
    constructor(private readonly connection: TransactionalConnection) {}

    async transitionRoom(
        ctx: RequestContext,
        roomId: ID,
        to: BbbRoomState,
        options: { expectedVersion?: number; patch?: RoomPatch } = {},
    ): Promise<BbbRoom> {
        const repo = this.connection.getRepository(ctx, BbbRoom);
        const room = await repo.findOne({ where: { id: roomId } });
        if (!room) {
            throw new EntityNotFoundError('BbbRoom', roomId);
        }
        if (options.expectedVersion != null && options.expectedVersion !== room.version) {
            throw new BbbConcurrentModificationError('room', roomId);
        }
        assertRoomTransition(room.state, to);
        const result = await repo
            .createQueryBuilder()
            .update(BbbRoom)
            .set({ ...(options.patch ?? {}), state: to, version: () => '"version" + 1' })
            .where('id = :id AND state = :from AND version = :version', {
                id: roomId,
                from: room.state,
                version: room.version,
            })
            .execute();
        if (result.affected !== 1) {
            throw new BbbConcurrentModificationError('room', roomId);
        }
        return (await repo.findOneOrFail({ where: { id: roomId } })) as BbbRoom;
    }

    async transitionMeeting(
        ctx: RequestContext,
        meetingId: ID,
        to: BbbMeetingState,
        options: { expectedVersion?: number; patch?: MeetingPatch } = {},
    ): Promise<BbbMeeting> {
        const repo = this.connection.getRepository(ctx, BbbMeeting);
        const meeting = await repo.findOne({ where: { id: meetingId } });
        if (!meeting) {
            throw new EntityNotFoundError('BbbMeeting', meetingId);
        }
        if (options.expectedVersion != null && options.expectedVersion !== meeting.version) {
            throw new BbbConcurrentModificationError('meeting', meetingId);
        }
        assertMeetingTransition(meeting.state, to);
        const result = await repo
            .createQueryBuilder()
            .update(BbbMeeting)
            .set({ ...(options.patch ?? {}), state: to, version: () => '"version" + 1' })
            .where('id = :id AND state = :from AND version = :version', {
                id: meetingId,
                from: meeting.state,
                version: meeting.version,
            })
            .execute();
        if (result.affected !== 1) {
            throw new BbbConcurrentModificationError('meeting', meetingId);
        }
        return (await repo.findOneOrFail({ where: { id: meetingId } })) as BbbMeeting;
    }
}

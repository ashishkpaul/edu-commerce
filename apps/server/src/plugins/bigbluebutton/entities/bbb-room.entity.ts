import { DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

import { BbbRoomKind, BbbRoomState } from '../bbb.types';

/**
 * A seller's classroom. Release 1.0 has exactly one per Channel, the free room (ADR-005); the partial unique
 * index makes that a database fact. `channelId` is a plain column, not a Channel relation: a room belongs to
 * one seller Channel and the Admin API reads it through the active Channel, like the review tables.
 *
 * `version` is the optimistic lock. Every state change updates it in the same statement that checks it
 * (`BbbStateService`), so two workers cannot both move the same room.
 */
@Entity('bbb_room')
@Index('IDX_bbb_room_channel', ['channelId'])
@Index('IDX_bbb_room_uid', ['roomUid'], { unique: true })
@Index('IDX_bbb_room_one_free_per_channel', ['channelId'], {
    unique: true,
    where: `"kind" = 'FREE'`,
})
export class BbbRoom extends VendureEntity {
    constructor(input?: DeepPartial<BbbRoom>) {
        super(input);
    }

    @EntityId()
    channelId: ID;

    @Column({ type: 'varchar', length: 20, default: BbbRoomKind.FREE })
    kind: BbbRoomKind;

    @Column({ type: 'varchar', length: 100 })
    name: string;

    /** Random, opaque base for the BBB `meetingID`. It carries no seller or Channel data. */
    @Column({ type: 'varchar', length: 100 })
    roomUid: string;

    @Column({ type: 'varchar', length: 20, default: BbbRoomState.IDLE })
    state: BbbRoomState;

    @Column({ type: 'int', default: 1 })
    version: number;

    /** Why the last create attempt failed. Short, and never a secret or a signed URL. */
    @Column({ type: 'varchar', length: 500, nullable: true })
    lastError: string | null;

    @Column({ type: 'int', default: 0 })
    failureCount: number;

    /**
     * Optional availability window set by the seller. Both empty means always available. A new meeting cannot
     * start before `availableFrom`, and a meeting started inside the window is ended by BBB at `availableUntil`.
     * Stored in UTC. It never starts a meeting by itself.
     */
    @Column({ type: 'timestamp', nullable: true })
    availableFrom: Date | null;

    @Column({ type: 'timestamp', nullable: true })
    availableUntil: Date | null;
}

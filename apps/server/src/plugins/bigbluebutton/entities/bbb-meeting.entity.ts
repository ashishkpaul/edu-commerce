import { DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

import { BbbMeetingState } from '../bbb.types';

/**
 * One BBB execution of a room. A room can have only one open meeting at a time (ADR-006: no concurrent
 * meetings in a room), which the partial unique index enforces even when two requests race.
 *
 * `serverId` is set when the meeting is placed and never changes: a running meeting cannot move servers
 * (ADR-006, DEC-013). `bbbMeetingId` is what is sent to BBB as `meetingID`; it is unique per meeting, so a
 * retried create call cannot start a second meeting. Join URLs are never stored (PLUGIN-ROADMAP B5).
 */
@Entity('bbb_meeting')
@Index('IDX_bbb_meeting_room', ['roomId'])
@Index('IDX_bbb_meeting_channel', ['channelId'])
@Index('IDX_bbb_meeting_bbb_id', ['bbbMeetingId'], { unique: true })
@Index('IDX_bbb_meeting_one_open_per_room', ['roomId'], {
    unique: true,
    where: `"state" IN ('PENDING', 'PROVISIONING', 'ACTIVE')`,
})
export class BbbMeeting extends VendureEntity {
    constructor(input?: DeepPartial<BbbMeeting>) {
        super(input);
    }

    @EntityId()
    roomId: ID;

    @EntityId()
    channelId: ID;

    @EntityId({ nullable: true })
    serverId: ID | null;

    @Column({ type: 'varchar', length: 100 })
    bbbMeetingId: string;

    /** BBB's own id for the running meeting, known after `create` succeeds. */
    @Column({ type: 'varchar', length: 100, nullable: true })
    internalMeetingId: string | null;

    @Column({ type: 'varchar', length: 20, default: BbbMeetingState.PENDING })
    state: BbbMeetingState;

    @Column({ type: 'int', default: 1 })
    version: number;

    /** Hard stop passed to BBB as `duration`, so a missed end event cannot run for ever (B9). */
    @Column({ type: 'timestamp', nullable: true })
    scheduledEndAt: Date | null;

    @Column({ type: 'timestamp', nullable: true })
    startedAt: Date | null;

    @Column({ type: 'timestamp', nullable: true })
    endedAt: Date | null;

    @Column({ type: 'int', default: 0 })
    attemptCount: number;

    @Column({ type: 'varchar', length: 500, nullable: true })
    lastError: string | null;
}

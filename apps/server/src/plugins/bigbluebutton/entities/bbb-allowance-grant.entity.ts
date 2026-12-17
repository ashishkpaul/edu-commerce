import { DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

/**
 * The durable allowance record created when a free meeting is reserved (PLUGIN-ROADMAP B3). It is immutable:
 * nothing updates a grant, and a correction is a `BbbUsageAdjustment`. Until the meeting is settled the grant
 * counts at `reservedSeconds`; once the usage ledger has a duration for it, that duration counts instead.
 * No foreign keys, like the other BBB tables.
 */
@Entity('bbb_allowance_grant')
@Index('IDX_bbb_allowance_grant_meeting', ['meetingId'], { unique: true })
@Index('IDX_bbb_allowance_grant_channel_day', ['channelId', 'dayKey'])
@Index('IDX_bbb_allowance_grant_channel_month', ['channelId', 'monthKey'])
export class BbbAllowanceGrant extends VendureEntity {
    constructor(input?: DeepPartial<BbbAllowanceGrant>) {
        super(input);
    }

    @EntityId()
    channelId: ID;

    @EntityId()
    meetingId: ID;

    /** Asia/Kolkata calendar day at reservation, `YYYY-MM-DD`. */
    @Column({ type: 'varchar', length: 10 })
    dayKey: string;

    /** Asia/Kolkata calendar month at reservation, `YYYY-MM`. */
    @Column({ type: 'varchar', length: 7 })
    monthKey: string;

    @Column({ type: 'int' })
    reservedSeconds: number;
}

import { DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

/**
 * A correction to used time (ADR-005): credit or add seconds for a day without touching the original facts.
 * `deltaSeconds` is signed, and `dayKey` and `monthKey` say which allowance it moves.
 */
@Entity('bbb_usage_adjustment')
@Index('IDX_bbb_usage_adjustment_channel_day', ['channelId', 'dayKey'])
@Index('IDX_bbb_usage_adjustment_channel_month', ['channelId', 'monthKey'])
export class BbbUsageAdjustment extends VendureEntity {
    constructor(input?: DeepPartial<BbbUsageAdjustment>) {
        super(input);
    }

    @EntityId()
    channelId: ID;

    @EntityId({ nullable: true })
    meetingId: ID | null;

    @Column({ type: 'varchar', length: 10 })
    dayKey: string;

    @Column({ type: 'varchar', length: 7 })
    monthKey: string;

    @Column({ type: 'int' })
    deltaSeconds: number;

    @Column({ type: 'varchar', length: 500 })
    reason: string;

    @EntityId({ nullable: true })
    actorAdministratorId: ID | null;
}

import { Channel, ChannelAware, DeepPartial, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, JoinTable, ManyToMany } from 'typeorm';

import { ReconciliationStatus } from '../types';

@Entity('razorpay_settlement_batch')
@Index(['channelId', 'settledAt'])
export class RazorpaySettlementBatch extends VendureEntity implements ChannelAware {
    constructor(input?: DeepPartial<RazorpaySettlementBatch>) {
        super(input);
    }

    @ManyToMany(() => Channel)
    @JoinTable()
    channels: Channel[];

    @Index()
    @Column({ type: 'varchar' })
    channelId: ID;

    @Index({ unique: true })
    @Column({ type: 'varchar' })
    settlementId: string;

    @Column({ type: 'int' })
    amountMinorUnits: number;

    @Column({ type: 'int', default: 0 })
    feeMinorUnits: number;

    @Column({ type: 'int', default: 0 })
    taxMinorUnits: number;

    @Column({ type: 'varchar', length: 8 })
    currencyCode: string;

    @Column({ type: 'varchar', nullable: true })
    utr: string | null;

    @Column({ type: 'timestamp', nullable: true })
    settledAt: Date | null;

    @Index()
    @Column({ type: 'varchar', default: ReconciliationStatus.PENDING })
    status: ReconciliationStatus;

    @Column({ type: 'int', default: 0 })
    driftAmountMinorUnits: number;

    @Column({ type: 'int', default: 0 })
    matchedTransferCount: number;

    @Column({ type: 'simple-json', nullable: true })
    report: Record<string, unknown> | null;
}

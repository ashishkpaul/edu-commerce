import { Channel, ChannelAware, DeepPartial, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, JoinTable, ManyToMany } from 'typeorm';

import { FeeBearer, FeeLedgerEntryType, FeeMode } from '../types';

@Entity('razorpay_fee_ledger_entry')
@Index(['aggregateOrderId', 'sellerOrderId', 'entryType'])
export class RazorpayFeeLedgerEntry extends VendureEntity implements ChannelAware {
    constructor(input?: DeepPartial<RazorpayFeeLedgerEntry>) {
        super(input);
    }

    @ManyToMany(() => Channel)
    @JoinTable()
    channels: Channel[];

    @Index()
    @Column({ type: 'varchar' })
    channelId: ID;

    @Index()
    @Column({ type: 'varchar', nullable: true })
    aggregateOrderId: ID | null;

    @Index()
    @Column({ type: 'varchar', nullable: true })
    sellerOrderId: ID | null;

    @Column({ type: 'varchar' })
    entryType: FeeLedgerEntryType;

    @Column({ type: 'varchar' })
    bearer: FeeBearer;

    @Column({ type: 'varchar', default: FeeMode.SHADOW })
    mode: FeeMode;

    @Column({ type: 'int' })
    amountMinorUnits: number;

    @Column({ type: 'int', default: 0 })
    taxMinorUnits: number;

    @Column({ type: 'varchar', length: 8 })
    currencyCode: string;

    @Column({ type: 'varchar', nullable: true })
    razorpayEntityId: string | null;

    @Column({ type: 'text', nullable: true })
    notes: string | null;
}

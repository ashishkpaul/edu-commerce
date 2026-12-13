import { Channel, ChannelAware, DeepPartial, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, JoinTable, ManyToMany } from 'typeorm';

import { RefundRecordStatus } from '../types';

@Entity('razorpay_refund_record')
@Index(['channelId', 'aggregateOrderId'])
export class RazorpayRefundRecord extends VendureEntity implements ChannelAware {
    constructor(input?: DeepPartial<RazorpayRefundRecord>) {
        super(input);
    }

    @ManyToMany(() => Channel)
    @JoinTable()
    channels: Channel[];

    @Index()
    @Column({ type: 'varchar' })
    channelId: ID;

    @Index()
    @Column({ type: 'varchar' })
    aggregateOrderId: ID;

    @Index()
    @Column({ type: 'varchar', nullable: true })
    sellerOrderId: ID | null;

    @Column({ type: 'varchar', nullable: true })
    vendurePaymentId: ID | null;

    @Column({ type: 'varchar', nullable: true })
    vendureRefundId: ID | null;

    @Index({ unique: true })
    @Column({ type: 'varchar' })
    idempotencyKey: string;

    @Index()
    @Column({ type: 'varchar' })
    razorpayPaymentId: string;

    @Index({ unique: true, where: '"razorpayRefundId" IS NOT NULL' })
    @Column({ type: 'varchar', nullable: true })
    razorpayRefundId: string | null;

    @Column({ type: 'varchar', nullable: true })
    razorpayTransferId: string | null;

    @Index({ unique: true, where: '"razorpayReversalId" IS NOT NULL' })
    @Column({ type: 'varchar', nullable: true })
    razorpayReversalId: string | null;

    @Column({ type: 'int' })
    refundAmountMinorUnits: number;

    @Column({ type: 'int', default: 0 })
    reversalAmountMinorUnits: number;

    @Column({ type: 'varchar', length: 8 })
    currencyCode: string;

    @Index()
    @Column({ type: 'varchar', default: RefundRecordStatus.PENDING })
    status: RefundRecordStatus;

    @Column({ type: 'text', nullable: true })
    lastError: string | null;
}

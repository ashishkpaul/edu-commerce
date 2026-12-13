import { Channel, ChannelAware, DeepPartial, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, JoinTable, ManyToMany } from 'typeorm';

import { PaymentPurpose, PaymentRecordStatus, RazorpayMode } from '../types';

@Entity('razorpay_payment_record')
@Index(['channelId', 'orderId'])
@Index(['orderId', 'idempotencyKey'], {
    unique: true,
    where: '"idempotencyKey" IS NOT NULL',
})
export class RazorpayPaymentRecord extends VendureEntity implements ChannelAware {
    constructor(input?: DeepPartial<RazorpayPaymentRecord>) {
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
    orderId: ID;

    @Index()
    @Column({ type: 'varchar' })
    orderCode: string;

    @Column({ type: 'varchar' })
    paymentPurpose: PaymentPurpose;

    @Column({ type: 'varchar', default: RazorpayMode.TEST })
    mode: RazorpayMode;

    @Column({ type: 'varchar', nullable: true })
    vendurePaymentId: ID | null;

    @Index({ unique: true })
    @Column({ type: 'varchar' })
    razorpayOrderId: string;

    /**
     * Global uniqueness across all Channels (RoadMap P4) preventing cross-Channel replay
     * of a single Razorpay payment_id because Vendure Payment is not Channel-aware.
     */
    @Index({ unique: true, where: '"razorpayPaymentId" IS NOT NULL' })
    @Column({ type: 'varchar', nullable: true })
    razorpayPaymentId: string | null;

    @Column({ type: 'varchar', nullable: true })
    idempotencyKey: string | null;

    @Column({ type: 'int' })
    amountMinorUnits: number;

    @Column({ type: 'varchar', length: 8 })
    currencyCode: string;

    @Column({ type: 'varchar', default: PaymentRecordStatus.CREATED })
    status: PaymentRecordStatus;

    @Column({ type: 'timestamp', nullable: true })
    verifiedAt: Date | null;

    @Column({ type: 'simple-json', nullable: true })
    metadata: Record<string, unknown> | null;
}

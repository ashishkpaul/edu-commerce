import { Channel, ChannelAware, DeepPartial, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, JoinTable, ManyToMany } from 'typeorm';

import { RouteTransferStatus } from '../types';

@Entity('razorpay_route_transfer')
@Index(['aggregateOrderId', 'sellerOrderId'], { unique: true })
export class RazorpayRouteTransfer extends VendureEntity implements ChannelAware {
    constructor(input?: DeepPartial<RazorpayRouteTransfer>) {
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
    sellerChannelId: ID;

    @Index()
    @Column({ type: 'varchar' })
    aggregateOrderId: ID;

    @Index()
    @Column({ type: 'varchar' })
    sellerOrderId: ID;

    @Column({ type: 'varchar', nullable: true })
    linkedAccountId: string | null;

    @Index()
    @Column({ type: 'varchar', nullable: true })
    razorpayPaymentId: string | null;

    @Index({ unique: true, where: '"razorpayTransferId" IS NOT NULL' })
    @Column({ type: 'varchar', nullable: true })
    razorpayTransferId: string | null;

    @Column({ type: 'int' })
    grossAmountMinorUnits: number;

    @Column({ type: 'int', default: 0 })
    nettedFeeMinorUnits: number;

    @Column({ type: 'int' })
    transferAmountMinorUnits: number;

    @Column({ type: 'int', default: 0 })
    reversedAmountMinorUnits: number;

    @Column({ type: 'varchar', length: 8 })
    currencyCode: string;

    @Column({ type: 'boolean', default: false })
    onHold: boolean;

    @Column({ type: 'timestamp', nullable: true })
    onHoldUntil: Date | null;

    @Index()
    @Column({ type: 'varchar', default: RouteTransferStatus.PENDING })
    status: RouteTransferStatus;

    @Column({ type: 'int', default: 0 })
    attempts: number;

    @Column({ type: 'timestamp', nullable: true })
    processedAt: Date | null;

    @Column({ type: 'text', nullable: true })
    lastError: string | null;
}

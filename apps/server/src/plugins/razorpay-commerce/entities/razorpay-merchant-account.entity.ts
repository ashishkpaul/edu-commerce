import { Channel, ChannelAware, DeepPartial, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, JoinTable, ManyToMany } from 'typeorm';

import { LinkedAccountStatus, RazorpayAccountStatus, RazorpayMode } from '../types';

@Entity('razorpay_merchant_account')
@Index(['channelId', 'mode'], { unique: true })
export class RazorpayMerchantAccount extends VendureEntity implements ChannelAware {
    constructor(input?: DeepPartial<RazorpayMerchantAccount>) {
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
    sellerId: ID;

    @Column({ type: 'varchar', default: RazorpayMode.TEST })
    mode: RazorpayMode;

    @Column({ type: 'varchar', default: RazorpayAccountStatus.UNCONFIGURED })
    status: RazorpayAccountStatus;

    @Column({ type: 'boolean', default: false })
    isEnabled: boolean;

    @Column({ type: 'boolean', default: false })
    verified: boolean;

    @Column({ type: 'timestamp', nullable: true })
    verifiedAt: Date | null;

    @Column({ type: 'varchar' })
    keyId: string;

    @Column({ type: 'text' })
    encryptedKeySecret: string;

    @Column({ type: 'text', nullable: true })
    encryptedWebhookSecret: string | null;

    @Column({ type: 'varchar', default: 'v1' })
    keyVersion: string;

    @Index({ unique: true, where: '"linkedAccountId" IS NOT NULL' })
    @Column({ type: 'varchar', nullable: true })
    linkedAccountId: string | null;

    @Column({ type: 'varchar', default: LinkedAccountStatus.NOT_REGISTERED })
    linkedAccountStatus: LinkedAccountStatus;

    @Column({ type: 'timestamp', nullable: true })
    linkedAccountActivatedAt: Date | null;

    @Column({ type: 'text', nullable: true })
    lastError: string | null;
}

import { Channel, ChannelAware, DeepPartial, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, JoinTable, ManyToMany } from 'typeorm';

import { WebhookInboxStatus } from '../types';

@Entity('razorpay_webhook_inbox')
@Index(['status', 'leaseExpiresAt'])
export class RazorpayWebhookInbox extends VendureEntity implements ChannelAware {
    constructor(input?: DeepPartial<RazorpayWebhookInbox>) {
        super(input);
    }

    @ManyToMany(() => Channel)
    @JoinTable()
    channels: Channel[];

    @Index()
    @Column({ type: 'varchar' })
    channelId: ID;

    /**
     * Persisted string Channel token so the worker constructs RequestContext with a token string
     * rather than an ID (PLUGIN-ROADMAP P8).
     */
    @Column({ type: 'varchar' })
    channelToken: string;

    @Column({ type: 'varchar' })
    scope: 'platform' | 'seller';

    /** Provider event id from X-Razorpay-Event-Id (P6). Globally unique per webhook stream. */
    @Index({ unique: true })
    @Column({ type: 'varchar' })
    eventId: string;

    @Index()
    @Column({ type: 'varchar' })
    eventType: string;

    @Column({ type: 'simple-json' })
    payload: Record<string, unknown>;

    @Column({ type: 'boolean', default: true })
    signatureVerified: boolean;

    @Index()
    @Column({ type: 'varchar', default: WebhookInboxStatus.PENDING })
    status: WebhookInboxStatus;

    @Column({ type: 'int', default: 0 })
    attempts: number;

    @Column({ type: 'int', default: 5 })
    maxAttempts: number;

    @Column({ type: 'timestamp', nullable: true })
    leaseExpiresAt: Date | null;

    @Column({ type: 'timestamp', nullable: true })
    processedAt: Date | null;

    @Column({ type: 'text', nullable: true })
    lastError: string | null;
}

import { DeepPartial, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

export enum BbbInboxStatus {
    RECEIVED = 'RECEIVED',
    PROCESSED = 'PROCESSED',
    IGNORED = 'IGNORED',
    FAILED = 'FAILED',
}

/**
 * A verified end-of-meeting callback, saved before it is acted on (PLUGIN-ROADMAP B8). Only a callback whose token
 * checked out is stored, so a stranger cannot fill the table. One row per BBB meeting: BBB may call twice, and the
 * unique index keeps the first. `createdAt` is the time BBB told us the meeting ended. Holds no secret and no
 * person data. No foreign keys, like the other BBB tables.
 */
@Entity('bbb_webhook_inbox')
@Index('IDX_bbb_webhook_inbox_meeting', ['bbbMeetingId'], { unique: true })
@Index('IDX_bbb_webhook_inbox_status', ['status', 'createdAt'])
export class BbbWebhookInbox extends VendureEntity {
    constructor(input?: DeepPartial<BbbWebhookInbox>) {
        super(input);
    }

    @Column({ type: 'varchar', length: 100 })
    bbbMeetingId: string;

    @Column({ type: 'varchar', length: 20, default: BbbInboxStatus.RECEIVED })
    status: BbbInboxStatus;

    @Column({ type: 'int', default: 0 })
    attempts: number;

    @Column({ type: 'timestamp', nullable: true })
    processedAt: Date | null;

    @Column({ type: 'varchar', length: 500, nullable: true })
    lastError: string | null;
}

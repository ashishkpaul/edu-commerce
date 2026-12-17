import { DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

/** What a ledger row measures. Moderator and attendee time are tracked apart from the meeting's duration (ADR-005). */
export enum BbbUsageKind {
    MEETING_SECONDS = 'MEETING_SECONDS',
    MODERATOR_SECONDS = 'MODERATOR_SECONDS',
    ATTENDEE_SECONDS = 'ATTENDEE_SECONDS',
}

/**
 * Append-only usage fact (PLUGIN-ROADMAP B3). Unique on meeting, grant and kind, so recording the same usage
 * twice stores it once. Only `MEETING_SECONDS` counts against the allowance. Rows are never updated or deleted;
 * a correction is a `BbbUsageAdjustment`.
 */
@Entity('bbb_usage_ledger')
@Index('IDX_bbb_usage_ledger_unique', ['meetingId', 'grantId', 'kind'], { unique: true })
@Index('IDX_bbb_usage_ledger_grant', ['grantId'])
@Index('IDX_bbb_usage_ledger_channel', ['channelId'])
export class BbbUsageLedgerEntry extends VendureEntity {
    constructor(input?: DeepPartial<BbbUsageLedgerEntry>) {
        super(input);
    }

    @EntityId()
    meetingId: ID;

    @EntityId()
    grantId: ID;

    @EntityId()
    channelId: ID;

    @Column({ type: 'varchar', length: 30 })
    kind: BbbUsageKind;

    @Column({ type: 'int' })
    seconds: number;

    /** Which path wrote it: `COMPLETION` (the one completion function) or `RELEASE` (a reservation given back). */
    @Column({ type: 'varchar', length: 20 })
    source: string;
}

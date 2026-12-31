import { DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

/**
 * Append-only record of who changed what in dispatch settings (ADR-017 section 8 item 3: zone and enrolment
 * changes are audited). Holds codes and ids only: no names, phones, addresses or free text from users beyond the
 * bounded `reason`. Rows are never updated or deleted by application code.
 */
@Entity('dispatch_audit_entry')
export class DispatchAuditEntry extends VendureEntity {
    constructor(input?: DeepPartial<DispatchAuditEntry>) {
        super(input);
    }

    @Index('IDX_dispatch_audit_entry_channel')
    @EntityId()
    channelId: ID;

    /** What was changed, for example `ENROLMENT`. */
    @Column({ type: 'varchar', length: 32 })
    subject: string;

    /** For example `OPTED_IN`, `APPROVED`, `SUSPENDED`, `REINSTATED`. */
    @Column({ type: 'varchar', length: 32 })
    action: string;

    /** The administrator or seller user who made the change; null for a system actor. */
    @EntityId({ nullable: true })
    actorUserId: ID | null;

    @Column({ type: 'varchar', length: 64, nullable: true })
    previousValue: string | null;

    @Column({ type: 'varchar', length: 64, nullable: true })
    newValue: string | null;

    @Column({ type: 'varchar', length: 500, nullable: true })
    reason: string | null;
}

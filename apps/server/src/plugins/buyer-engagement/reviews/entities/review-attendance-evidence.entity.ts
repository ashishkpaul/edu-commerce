import { DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

/**
 * One recorded attendance of a live session on a prepaid service order line (ADR-004, DEC-076), taken from
 * `ServiceSessionAttendedEvent`. It is only evidence for review eligibility: it holds ids and a duration,
 * no name and no link, and it is deleted when the Customer is deleted. There is deliberately no foreign
 * key to the order line, so a publisher's record can arrive before or after the order is read.
 */
@Entity('review_attendance_evidence')
@Index('IDX_review_attendance_evidence_attendance', ['attendanceId'], { unique: true })
@Index('IDX_review_attendance_evidence_line', ['orderLineId'])
@Index('IDX_review_attendance_evidence_customer', ['customerId'])
export class ReviewAttendanceEvidence extends VendureEntity {
    constructor(input?: DeepPartial<ReviewAttendanceEvidence>) {
        super(input);
    }

    /** The publisher's id for this record. Unique, so a repeated event is stored once. */
    @Column({ type: 'varchar', length: 100 })
    attendanceId: string;

    @EntityId()
    customerId: ID;

    @EntityId()
    orderLineId: ID;

    @EntityId()
    productId: ID;

    @EntityId()
    channelId: ID;

    @Column({ type: 'varchar', length: 100 })
    sessionRef: string;

    @Column({ type: 'int' })
    attendedSeconds: number;

    @Column({ type: 'timestamp' })
    occurredAt: Date;
}

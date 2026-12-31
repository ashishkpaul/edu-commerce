import { DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

/**
 * A seller Channel's standing in the platform-dispatch pilot (ADR-017 section 8 item 2: "a seller opts in; Super
 * Admin enables the zone and lists pilot sellers. Neither alone is enough"). Dispatch-owned: it does not touch
 * seller-owned tables. One row per Channel.
 *
 * A Channel is eligible only when it has opted in, has been approved, and is not suspended. Every change writes a
 * `DispatchAuditEntry` in the same transaction (`DispatchEnrolmentService`). Nothing writes this table through an
 * API yet; the seller and operator surfaces come in a later PR.
 */
@Entity('dispatch_seller_enrolment')
export class DispatchSellerEnrolment extends VendureEntity {
    constructor(input?: DeepPartial<DispatchSellerEnrolment>) {
        super(input);
    }

    @Index('UQ_dispatch_seller_enrolment_channel', { unique: true })
    @EntityId()
    channelId: ID;

    /** When the seller opted in. */
    @Column({ type: Date, nullable: true })
    optedInAt: Date | null;

    @EntityId({ nullable: true })
    optedInByUserId: ID | null;

    /** When a Super Admin listed this seller as a pilot seller. */
    @Column({ type: Date, nullable: true })
    approvedAt: Date | null;

    @EntityId({ nullable: true })
    approvedByUserId: ID | null;

    /** Set while the seller is suspended from dispatch; clears on reinstatement. */
    @Column({ type: Date, nullable: true })
    suspendedAt: Date | null;

    @EntityId({ nullable: true })
    suspendedByUserId: ID | null;
}

import { DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

import { ReviewState } from '../reviews/review.types';

export type ReviewAuditAction =
    | 'SUBMITTED'
    | 'EDITED'
    | 'DELETED'
    | 'MODERATED'
    | 'REPORTED'
    | 'REPLIED'
    | 'ANONYMISED';
export type ReviewAuditActor = 'CUSTOMER' | 'ADMINISTRATOR' | 'SYSTEM';

/**
 * Append-only record of what happened to a review and who did it. It carries no review text and no
 * name, only ids, so it can outlive the review and a Customer's deletion without holding personal data.
 * There is deliberately no foreign key to the review.
 */
@Entity('product_review_audit')
@Index('IDX_product_review_audit_review', ['reviewId', 'createdAt'])
export class ProductReviewAudit extends VendureEntity {
    constructor(input?: DeepPartial<ProductReviewAudit>) {
        super(input);
    }

    @EntityId()
    reviewId: ID;

    @EntityId()
    channelId: ID;

    @Column({ type: 'varchar', length: 16 })
    action: ReviewAuditAction;

    @Column({ type: 'varchar', length: 16 })
    actorType: ReviewAuditActor;

    @EntityId({ nullable: true })
    actorId: ID | null;

    @Column({ type: 'varchar', length: 16, nullable: true })
    fromState: ReviewState | null;

    @Column({ type: 'varchar', length: 16, nullable: true })
    toState: ReviewState | null;

    /** A moderator's reason (required to reject) or a report reason code. Internal, never shown to buyers. */
    @Column({ type: 'text', nullable: true })
    note: string | null;
}

import { Customer, DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';

import { ReviewReportReason } from '../reviews/review.types';
import { ProductReview } from './product-review.entity';

/**
 * A buyer's report of a review. The unique index makes reporting idempotent per Customer, so one
 * Customer cannot reach the hide threshold alone by reporting again. A report is `resolvedAt` when a
 * moderator decides; resolved reports stay, so the same Customer cannot re-report the same review.
 */
@Entity('product_review_report')
@Index('IDX_product_review_report_unique', ['reviewId', 'reporterCustomerId'], { unique: true })
export class ProductReviewReport extends VendureEntity {
    constructor(input?: DeepPartial<ProductReviewReport>) {
        super(input);
    }

    @ManyToOne(() => ProductReview, { nullable: false, onDelete: 'CASCADE' })
    review: ProductReview;

    @EntityId()
    reviewId: ID;

    // The relation is not called `customer`, so the join column must be pinned to the scalar's name or
    // TypeORM adds a second, redundant `reporterId` column.
    @ManyToOne(() => Customer, { nullable: false, onDelete: 'CASCADE' })
    @JoinColumn({ name: 'reporterCustomerId' })
    reporter: Customer;

    @EntityId()
    reporterCustomerId: ID;

    @Column({ type: 'varchar', length: 24 })
    reason: ReviewReportReason;

    @Column({ type: Date, nullable: true })
    resolvedAt: Date | null;
}

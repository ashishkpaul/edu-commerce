import {
    Channel,
    ChannelAware,
    Customer,
    DeepPartial,
    EntityId,
    ID,
    OrderLine,
    Product,
    VendureEntity,
} from '@vendure/core';
import { Column, Entity, Index, JoinTable, ManyToMany, ManyToOne } from 'typeorm';

import { ReviewEvidenceKind, ReviewState } from '../reviews/review.types';

/**
 * A review of a Product, written by a logged-in Customer who has completion evidence (ADR-004, DEC-072).
 *
 * **Channel.** `channelId` is the seller Channel of the reviewed listing, derived on the server from
 * the purchased order line or the completed enquiry, never from client input (PLUGIN-ROADMAP R3).
 * `channels` holds that seller Channel and the Default Channel, so a seller sees its own reviews and
 * the marketplace operator, working in the Default Channel, sees all of them.
 *
 * **One review per target.** Exactly one of `orderLineId` and `serviceEnquiryId` is set. A unique
 * index on each makes a second review of the same order line (or enquiry), or two concurrent
 * submits, fail in the database and not only in service code (R2). Two NULLs never collide.
 *
 * `serviceEnquiryId` has no foreign key on purpose: `ServiceEnquiry` belongs to the seller plugin,
 * and this plugin imports nothing from it.
 */
@Entity('product_review')
@Index('IDX_product_review_order_line', ['orderLineId'], { unique: true })
@Index('IDX_product_review_service_enquiry', ['serviceEnquiryId'], { unique: true })
@Index('IDX_product_review_product_state', ['productId', 'state', 'createdAt'])
@Index('IDX_product_review_channel_state', ['channelId', 'state', 'createdAt'])
@Index('IDX_product_review_customer', ['customerId'])
export class ProductReview extends VendureEntity implements ChannelAware {
    constructor(input?: DeepPartial<ProductReview>) {
        super(input);
    }

    @ManyToMany(() => Channel)
    @JoinTable({ name: 'product_review_channels_channel' })
    channels: Channel[];

    /** The seller Channel of the listing. */
    @EntityId()
    channelId: ID;

    @ManyToOne(() => Product, { nullable: false, onDelete: 'CASCADE' })
    product: Product;

    @EntityId()
    productId: ID;

    /** `null` after the Customer was deleted and the review was anonymised. */
    @ManyToOne(() => Customer, { nullable: true, onDelete: 'SET NULL' })
    customer: Customer | null;

    @EntityId({ nullable: true })
    customerId: ID | null;

    @ManyToOne(() => OrderLine, { nullable: true, onDelete: 'CASCADE' })
    orderLine: OrderLine | null;

    @EntityId({ nullable: true })
    orderLineId: ID | null;

    @EntityId({ nullable: true })
    serviceEnquiryId: ID | null;

    @Column({ type: 'varchar', length: 40 })
    evidenceKind: ReviewEvidenceKind;

    @Column({ type: 'int' })
    rating: number;

    @Column({ type: 'varchar', length: 255, nullable: true })
    title: string | null;

    @Column({ type: 'text', nullable: true })
    body: string | null;

    /** Name shown with the review, snapshotted from the session's Customer, never taken from input. */
    @Column({ type: 'varchar', length: 100 })
    authorDisplayName: string;

    @Column({ type: 'varchar', length: 16, default: ReviewState.PENDING })
    state: ReviewState;

    /** Set when a decision was made in the Default Channel; a seller Role then cannot change the state. */
    @Column({ type: 'boolean', default: false })
    platformDecisionLocked: boolean;

    @Column({ type: Date, nullable: true })
    moderatedAt: Date | null;

    /** The single public reply of the seller. Shown only while the review is `APPROVED`. */
    @Column({ type: 'text', nullable: true })
    replyBody: string | null;

    @Column({ type: Date, nullable: true })
    repliedAt: Date | null;

    @EntityId({ nullable: true })
    repliedByAdministratorId: ID | null;
}

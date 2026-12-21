import { Inject, Injectable } from '@nestjs/common';
import {
    Channel,
    ChannelService,
    EventBus,
    ID,
    Logger,
    RequestContext,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';

import { ReviewSubmittedEvent } from '../../../../contracts';
import { ResolvedReviewsPluginOptions } from '../reviews.options';
import { assertSubmissionOpen } from '../review-submission-gate';
import {
    REVIEWS_PLUGIN_OPTIONS,
    FALLBACK_AUTHOR_NAME,
    loggerCtx,
} from '../constants';
import { ProductReview } from '../entities/product-review.entity';
import { ProductReviewReport } from '../entities/product-review-report.entity';
import { EligibilityResult } from '../eligibility/eligibility.types';
import { ReviewEligibilityService } from '../eligibility/review-eligibility.service';
import { ReviewAggregateChangedEvent } from '../events/review-aggregate-changed.event';
import { PageInput, resolvePage } from '../paging';
import { buildReviewPayload } from '../review-payload';
import { displayNameFor } from '../review-labels';
import { isEditableByAuthor } from '../review-state-machine';
import { assertRating, cleanText } from '../review-text';
import { ReviewEligibilityReason, ReviewReportReason, ReviewState } from '../review.types';
import { ReviewAuditService } from './review-audit.service';
import { ReviewCustomerService } from './review-customer.service';

export interface SubmitReviewInput {
    orderLineId?: ID | null;
    enquiryId?: ID | null;
    rating: number;
    title?: string | null;
    body?: string | null;
}

export interface UpdateReviewInput {
    rating?: number | null;
    /** `undefined` keeps the title, `null` or an empty string clears it. */
    title?: string | null;
    body?: string | null;
}

export type ReviewSortBy = 'NEWEST' | 'OLDEST' | 'HIGHEST' | 'LOWEST';

export interface PublicReviewListInput extends PageInput {
    productId: ID;
    sortBy?: ReviewSortBy | null;
}

const POSTGRES_UNIQUE_VIOLATION = '23505';

function isUniqueViolation(error: unknown): boolean {
    const driverError = (error as { driverError?: { code?: string }; code?: string } | undefined);
    return (driverError?.driverError?.code ?? driverError?.code) === POSTGRES_UNIQUE_VIOLATION;
}

/**
 * The buyer side of reviews (ADR-004, DEC-072): publish, edit, delete and report.
 *
 * Every mutation resolves the Customer from the session and never accepts one as an argument (R1).
 * The Product and the seller Channel of a new review come from the eligibility verdict, which reads
 * them from the purchased order line or the completed enquiry, never from client input (R3).
 * Reviews start `PENDING`; nothing is public or counted until a moderator approves it.
 */
@Injectable()
export class ProductReviewService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly eventBus: EventBus,
        private readonly channelService: ChannelService,
        private readonly customers: ReviewCustomerService,
        private readonly eligibility: ReviewEligibilityService,
        private readonly audit: ReviewAuditService,
        @Inject(REVIEWS_PLUGIN_OPTIONS) private readonly options: ResolvedReviewsPluginOptions,
    ) {}

    // -- reading ---------------------------------------------------------------------------------

    /** Approved reviews of a Product that belong to the active Channel. Public, so no session is needed. */
    async listPublic(
        ctx: RequestContext,
        input: PublicReviewListInput,
    ): Promise<{ items: ProductReview[]; totalItems: number }> {
        const { skip, take } = resolvePage(input, this.options.defaultPageSize, this.options.maxPageSize);
        const query = this.connection
            .getRepository(ctx, ProductReview)
            .createQueryBuilder('review')
            .innerJoin('review.channels', 'channel', 'channel.id = :channelId', { channelId: ctx.channelId })
            .where('review.productId = :productId', { productId: input.productId })
            .andWhere('review.state = :state', { state: ReviewState.APPROVED });

        const totalItems = await query.getCount();
        switch (input.sortBy) {
            case 'OLDEST':
                query.orderBy('review.createdAt', 'ASC');
                break;
            case 'HIGHEST':
                query.orderBy('review.rating', 'DESC').addOrderBy('review.createdAt', 'DESC');
                break;
            case 'LOWEST':
                query.orderBy('review.rating', 'ASC').addOrderBy('review.createdAt', 'DESC');
                break;
            default:
                query.orderBy('review.createdAt', 'DESC');
        }
        const items = await query.addOrderBy('review.id', 'DESC').offset(skip).limit(take).getMany();
        return { items, totalItems };
    }

    /** The active Customer's own reviews in every state, newest first. */
    async listMine(
        ctx: RequestContext,
        input: PageInput = {},
    ): Promise<{ items: ProductReview[]; totalItems: number }> {
        const customer = await this.customers.requireCustomer(ctx);
        const { skip, take } = resolvePage(input, this.options.defaultPageSize, this.options.maxPageSize);
        const [items, totalItems] = await this.connection.getRepository(ctx, ProductReview).findAndCount({
            where: { customerId: customer.id },
            order: { createdAt: 'DESC', id: 'DESC' },
            skip,
            take,
        });
        return { items, totalItems };
    }

    async eligibilityForProduct(ctx: RequestContext, productId: ID): Promise<EligibilityResult[]> {
        const customer = await this.customers.requireCustomer(ctx);
        const targets = await this.eligibility.listTargets(ctx, customer.id, productId);
        if (this.options.submissionOpen) {
            return targets;
        }
        // Submission is closed: only a target that would have been ELIGIBLE changes. ALREADY_REVIEWED and the
        // other reasons stay accurate, and `existingReviewId` stays so a client can still offer delete.
        return targets.map(target =>
            target.eligible
                ? {
                      ...target,
                      eligible: false,
                      reasonCode: ReviewEligibilityReason.SUBMISSION_CLOSED,
                      evidenceKind: undefined,
                      productId: undefined,
                      channelId: undefined,
                  }
                : target,
        );
    }

    // -- writing ---------------------------------------------------------------------------------

    async submit(ctx: RequestContext, input: SubmitReviewInput): Promise<ProductReview> {
        // First, before any read or write: a refused call leaves no trace (Task 13.6).
        assertSubmissionOpen(this.options);
        const customer = await this.customers.requireCustomer(ctx);
        const rating = assertRating(input.rating);
        const title = cleanText(input.title, this.options.maxTitleLength, 'title');
        const body = cleanText(input.body, this.options.maxBodyLength, 'review text');

        const verdict = await this.eligibility.evaluate(ctx, customer.id, {
            orderLineId: input.orderLineId,
            enquiryId: input.enquiryId,
        });
        if (!verdict.eligible || !verdict.productId || !verdict.channelId || !verdict.evidenceKind) {
            throw new UserInputError(`This item cannot be reviewed yet (${verdict.reasonCode}).`);
        }

        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const review = new ProductReview({
            // The seller Channel and the Default Channel: a seller sees its own, the operator sees all.
            channels: [{ id: verdict.channelId }, { id: defaultChannel.id }] as Channel[],
            channelId: verdict.channelId,
            productId: verdict.productId,
            customerId: customer.id,
            orderLineId: verdict.orderLineId ?? null,
            serviceEnquiryId: verdict.enquiryId ?? null,
            evidenceKind: verdict.evidenceKind,
            rating,
            title,
            body,
            authorDisplayName: displayNameFor(customer.firstName, customer.lastName, FALLBACK_AUTHOR_NAME),
            state: ReviewState.PENDING,
        });

        let saved: ProductReview;
        try {
            saved = await this.connection.getRepository(ctx, ProductReview).save(review);
        } catch (error) {
            if (isUniqueViolation(error)) {
                // Lost a race with a concurrent submit of the same target: the unique index decided.
                throw new UserInputError('This item has already been reviewed (ALREADY_REVIEWED).');
            }
            throw error;
        }

        await this.audit.record(ctx, {
            reviewId: saved.id,
            channelId: saved.channelId,
            action: 'SUBMITTED',
            actorType: 'CUSTOMER',
            actorId: customer.id,
            toState: ReviewState.PENDING,
        });
        await this.eventBus.publish(new ReviewSubmittedEvent(ctx, buildReviewPayload(saved, 'CREATED')));
        return saved;
    }

    async update(ctx: RequestContext, reviewId: ID, input: UpdateReviewInput): Promise<ProductReview> {
        assertSubmissionOpen(this.options);
        const customer = await this.customers.requireCustomer(ctx);
        const review = await this.findOwn(ctx, customer.id, reviewId);
        if (!isEditableByAuthor(review.state)) {
            throw new UserInputError('This review can no longer be edited. You can delete it and write a new one.');
        }

        const wasApproved = review.state === ReviewState.APPROVED;
        const previousState = review.state;
        if (input.rating != null) {
            review.rating = assertRating(input.rating);
        }
        if (input.title !== undefined) {
            review.title = cleanText(input.title, this.options.maxTitleLength, 'title');
        }
        if (input.body !== undefined) {
            review.body = cleanText(input.body, this.options.maxBodyLength, 'review text');
        }
        // Any edit goes back to moderation, so approved content cannot be swapped for something else.
        review.state = ReviewState.PENDING;
        review.platformDecisionLocked = false;
        review.moderatedAt = null;
        const saved = await this.connection.getRepository(ctx, ProductReview).save(review);

        await this.audit.record(ctx, {
            reviewId: saved.id,
            channelId: saved.channelId,
            action: 'EDITED',
            actorType: 'CUSTOMER',
            actorId: customer.id,
            fromState: previousState,
            toState: ReviewState.PENDING,
        });
        if (wasApproved) {
            await this.eventBus.publish(new ReviewAggregateChangedEvent(ctx, saved.productId));
        }
        await this.eventBus.publish(new ReviewSubmittedEvent(ctx, buildReviewPayload(saved, 'EDITED')));
        return saved;
    }

    /** Deleting a review that does not exist, or is not the Customer's, is not an error and removes nothing. */
    async remove(ctx: RequestContext, reviewId: ID): Promise<boolean> {
        const customer = await this.customers.requireCustomer(ctx);
        const repository = this.connection.getRepository(ctx, ProductReview);
        const review = await repository.findOne({ where: { id: reviewId, customerId: customer.id } });
        if (!review) {
            return true;
        }
        await repository.delete({ id: review.id, customerId: customer.id });
        await this.audit.record(ctx, {
            reviewId: review.id,
            channelId: review.channelId,
            action: 'DELETED',
            actorType: 'CUSTOMER',
            actorId: customer.id,
            fromState: review.state,
        });
        if (review.state === ReviewState.APPROVED) {
            await this.eventBus.publish(new ReviewAggregateChangedEvent(ctx, review.productId));
        }
        return true;
    }

    /**
     * A buyer reports a review they can see. Reporting twice is a no-op (unique index). Once the number
     * of distinct unresolved reports reaches `reportHideThreshold`, an approved review becomes
     * `REPORTED` and is hidden until a moderator decides.
     */
    async report(ctx: RequestContext, reviewId: ID, reason: ReviewReportReason): Promise<boolean> {
        const customer = await this.customers.requireCustomer(ctx);
        if (!Object.values(ReviewReportReason).includes(reason)) {
            throw new UserInputError('Unknown report reason.');
        }
        const reviewRepository = this.connection.getRepository(ctx, ProductReview);
        const review = await reviewRepository
            .createQueryBuilder('review')
            .innerJoin('review.channels', 'channel', 'channel.id = :channelId', { channelId: ctx.channelId })
            .where('review.id = :reviewId', { reviewId })
            .andWhere('review.state IN (:...states)', { states: [ReviewState.APPROVED, ReviewState.REPORTED] })
            .getOne();
        if (!review) {
            throw new UserInputError('Review not found.');
        }
        if (review.customerId != null && String(review.customerId) === String(customer.id)) {
            throw new UserInputError('You cannot report your own review.');
        }

        const reportRepository = this.connection.getRepository(ctx, ProductReviewReport);
        await reportRepository
            .createQueryBuilder()
            .insert()
            .into(ProductReviewReport)
            .values({ reviewId: review.id, reporterCustomerId: customer.id, reason })
            .orIgnore()
            .execute();

        const openReports = await reportRepository
            .createQueryBuilder('report')
            .where('report.reviewId = :reviewId', { reviewId: review.id })
            .andWhere('report.resolvedAt IS NULL')
            .getCount();

        if (review.state === ReviewState.APPROVED && openReports >= this.options.reportHideThreshold) {
            // Compare-and-set: only one concurrent reporter performs the transition.
            const result = await reviewRepository
                .createQueryBuilder()
                .update(ProductReview)
                .set({ state: ReviewState.REPORTED })
                .where('id = :id AND state = :state', { id: review.id, state: ReviewState.APPROVED })
                .execute();
            if (result.affected) {
                await this.audit.record(ctx, {
                    reviewId: review.id,
                    channelId: review.channelId,
                    action: 'REPORTED',
                    actorType: 'CUSTOMER',
                    actorId: customer.id,
                    fromState: ReviewState.APPROVED,
                    toState: ReviewState.REPORTED,
                    note: reason,
                });
                await this.eventBus.publish(new ReviewAggregateChangedEvent(ctx, review.productId));
            }
        }
        return true;
    }

    /**
     * Applies `customerDeletionPolicy` when a Customer is deleted. Runs after the deleting transaction
     * committed, so it uses the plain connection and clears the aggregate cache directly.
     * Returns the ids of Products whose public rating may have changed.
     */
    async handleCustomerDeleted(customerId: ID): Promise<ID[]> {
        const repository = this.connection.getRepository(ProductReview);
        const reviews = await repository.find({ where: { customerId } });
        if (!reviews.length) {
            return [];
        }
        const changedProducts: ID[] = [];
        for (const review of reviews) {
            if (this.options.customerDeletionPolicy === 'DELETE') {
                await repository.delete({ id: review.id });
                if (review.state === ReviewState.APPROVED) {
                    changedProducts.push(review.productId);
                }
            } else {
                await repository.update(
                    { id: review.id },
                    { customerId: null, authorDisplayName: FALLBACK_AUTHOR_NAME },
                );
            }
            await this.audit.record(null, {
                reviewId: review.id,
                channelId: review.channelId,
                action: this.options.customerDeletionPolicy === 'DELETE' ? 'DELETED' : 'ANONYMISED',
                actorType: 'SYSTEM',
                fromState: review.state,
            });
        }
        Logger.verbose(
            `Applied ${this.options.customerDeletionPolicy} to ${reviews.length} review(s) of deleted customer ${String(customerId)}`,
            loggerCtx,
        );
        return changedProducts;
    }

    private async findOwn(ctx: RequestContext, customerId: ID, reviewId: ID): Promise<ProductReview> {
        const review = await this.connection
            .getRepository(ctx, ProductReview)
            .findOne({ where: { id: reviewId, customerId } });
        if (!review) {
            throw new UserInputError('Review not found.');
        }
        return review;
    }
}


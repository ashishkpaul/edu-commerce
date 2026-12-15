import { Inject, Injectable } from '@nestjs/common';
import {
    AdministratorService,
    ChannelService,
    EventBus,
    ForbiddenError,
    ID,
    RequestContext,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';

import { ReviewApprovedEvent } from '../../../../contracts';
import { ResolvedReviewOptions } from '../../buyer-engagement.options';
import { BUYER_ENGAGEMENT_REVIEW_OPTIONS } from '../../constants';
import { ProductReview } from '../../entities/product-review.entity';
import { ProductReviewAudit } from '../../entities/product-review-audit.entity';
import { ProductReviewReport } from '../../entities/product-review-report.entity';
import { ReviewAggregateChangedEvent } from '../events/review-aggregate-changed.event';
import { PageInput, resolvePage } from '../paging';
import { buildReviewPayload } from '../review-payload';
import { canTransition } from '../review-state-machine';
import { cleanText } from '../review-text';
import { ReviewState } from '../review.types';
import { ReviewAuditService } from './review-audit.service';
import type { ReviewSortBy } from './product-review.service';

export interface AdminReviewListInput extends PageInput {
    state?: ReviewState | null;
    productId?: ID | null;
    sortBy?: ReviewSortBy | null;
}

/** A review plus the number of buyer reports still waiting for a decision. */
export type AdminReview = ProductReview & { openReportCount: number };

const MAX_NOTE_LENGTH = 1000;

/**
 * The moderation side of reviews (ADR-004, PLUGIN-ROADMAP R4, Task 13.5).
 *
 * **Channel scope.** Every lookup joins the review's `channels` with the active Channel, so a seller
 * Role sees and changes only its own Channel's reviews, while the operator, working in the Default
 * Channel (where every review is also assigned), sees all of them. Another Channel's review is
 * reported as not found, not as forbidden, so ids cannot be probed.
 *
 * **Platform lock.** A decision made in the Default Channel sets `platformDecisionLocked`; a seller
 * Role can no longer change that review's state. This stops a seller from overturning the operator,
 * for example by rejecting a review the operator approved after a report.
 */
@Injectable()
export class ReviewModerationService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly eventBus: EventBus,
        private readonly channelService: ChannelService,
        private readonly administratorService: AdministratorService,
        private readonly audit: ReviewAuditService,
        @Inject(BUYER_ENGAGEMENT_REVIEW_OPTIONS) private readonly options: ResolvedReviewOptions,
    ) {}

    async list(
        ctx: RequestContext,
        input: AdminReviewListInput = {},
    ): Promise<{ items: AdminReview[]; totalItems: number }> {
        const { skip, take } = resolvePage(input, 25, 100);
        const query = this.connection
            .getRepository(ctx, ProductReview)
            .createQueryBuilder('review')
            .innerJoin('review.channels', 'channel', 'channel.id = :channelId', { channelId: ctx.channelId });
        if (input.state) {
            query.andWhere('review.state = :state', { state: input.state });
        }
        if (input.productId) {
            query.andWhere('review.productId = :productId', { productId: input.productId });
        }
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
        const reviews = await query.addOrderBy('review.id', 'DESC').offset(skip).limit(take).getMany();
        return { items: await this.withReportCounts(ctx, reviews), totalItems };
    }

    async get(ctx: RequestContext, reviewId: ID): Promise<AdminReview | undefined> {
        const review = await this.findInChannel(ctx, reviewId);
        return review ? (await this.withReportCounts(ctx, [review]))[0] : undefined;
    }

    async history(ctx: RequestContext, reviewId: ID): Promise<ProductReviewAudit[]> {
        if (!(await this.findInChannel(ctx, reviewId))) {
            return [];
        }
        return this.connection
            .getRepository(ctx, ProductReviewAudit)
            .find({ where: { reviewId }, order: { createdAt: 'DESC', id: 'DESC' } });
    }

    approve(ctx: RequestContext, reviewId: ID, note?: string | null): Promise<AdminReview> {
        return this.moderate(ctx, reviewId, ReviewState.APPROVED, note);
    }

    /** A reason is required, so the decision can be explained and audited. It is never shown to the buyer. */
    reject(ctx: RequestContext, reviewId: ID, note: string): Promise<AdminReview> {
        if (!cleanText(note, MAX_NOTE_LENGTH, 'reason')) {
            throw new UserInputError('A reason is required to reject a review.');
        }
        return this.moderate(ctx, reviewId, ReviewState.REJECTED, note);
    }

    /**
     * Sets, changes or (with empty text) removes the single public reply. Setting one needs an
     * `APPROVED` review, since a reply to something the public cannot see would be pointless.
     */
    async setReply(ctx: RequestContext, reviewId: ID, body: string | null | undefined): Promise<AdminReview> {
        const review = await this.requireInChannel(ctx, reviewId);
        const text = cleanText(body, this.options.maxReplyLength, 'reply');
        if (text && review.state !== ReviewState.APPROVED) {
            throw new UserInputError('You can reply only to an approved review.');
        }
        const actorId = await this.actorId(ctx);
        review.replyBody = text;
        review.repliedAt = text ? new Date() : null;
        review.repliedByAdministratorId = text ? actorId : null;
        await this.connection.getRepository(ctx, ProductReview).save(review);
        await this.audit.record(ctx, {
            reviewId: review.id,
            channelId: review.channelId,
            action: 'REPLIED',
            actorType: 'ADMINISTRATOR',
            actorId,
            note: text ? 'reply set' : 'reply removed',
        });
        return (await this.withReportCounts(ctx, [review]))[0];
    }

    private async moderate(
        ctx: RequestContext,
        reviewId: ID,
        to: ReviewState,
        note?: string | null,
    ): Promise<AdminReview> {
        const review = await this.requireInChannel(ctx, reviewId);
        const isPlatform = await this.isPlatformContext(ctx);
        if (review.platformDecisionLocked && !isPlatform) {
            throw new ForbiddenError();
        }
        const from = review.state;
        if (from === to) {
            // Idempotent: asking for the state it is already in changes nothing and writes no audit row.
            return (await this.withReportCounts(ctx, [review]))[0];
        }
        if (!canTransition(from, to)) {
            throw new UserInputError(`A review that is ${from} cannot be set to ${to}.`);
        }
        const cleanNote = cleanText(note, MAX_NOTE_LENGTH, 'note');

        // Compare-and-set on the state, so two moderators cannot both apply a transition from the same state.
        const result = await this.connection
            .getRepository(ctx, ProductReview)
            .createQueryBuilder()
            .update(ProductReview)
            .set({
                state: to,
                moderatedAt: new Date(),
                platformDecisionLocked: review.platformDecisionLocked || isPlatform,
            })
            .where('id = :id AND state = :from', { id: review.id, from })
            .execute();
        if (!result.affected) {
            throw new UserInputError('The review was changed by someone else. Reload it and try again.');
        }
        // A decision settles every report on the review. Resolved reports stay, so the same buyer cannot re-report it.
        await this.connection
            .getRepository(ctx, ProductReviewReport)
            .createQueryBuilder()
            .update(ProductReviewReport)
            .set({ resolvedAt: new Date() })
            .where('reviewId = :reviewId AND resolvedAt IS NULL', { reviewId: review.id })
            .execute();

        await this.audit.record(ctx, {
            reviewId: review.id,
            channelId: review.channelId,
            action: 'MODERATED',
            actorType: 'ADMINISTRATOR',
            actorId: await this.actorId(ctx),
            fromState: from,
            toState: to,
            note: cleanNote,
        });

        const updated = await this.requireInChannel(ctx, review.id);
        if (from === ReviewState.APPROVED || to === ReviewState.APPROVED) {
            await this.eventBus.publish(new ReviewAggregateChangedEvent(ctx, updated.productId));
        }
        if (to === ReviewState.APPROVED) {
            await this.eventBus.publish(new ReviewApprovedEvent(ctx, buildReviewPayload(updated, 'MODERATED')));
        }
        return (await this.withReportCounts(ctx, [updated]))[0];
    }

    private findInChannel(ctx: RequestContext, reviewId: ID): Promise<ProductReview | null> {
        return this.connection
            .getRepository(ctx, ProductReview)
            .createQueryBuilder('review')
            .innerJoin('review.channels', 'channel', 'channel.id = :channelId', { channelId: ctx.channelId })
            .where('review.id = :reviewId', { reviewId })
            .getOne();
    }

    private async requireInChannel(ctx: RequestContext, reviewId: ID): Promise<ProductReview> {
        const review = await this.findInChannel(ctx, reviewId);
        if (!review) {
            throw new UserInputError('Review not found.');
        }
        return review;
    }

    private async isPlatformContext(ctx: RequestContext): Promise<boolean> {
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        return String(defaultChannel.id) === String(ctx.channelId);
    }

    private async actorId(ctx: RequestContext): Promise<ID | null> {
        if (!ctx.activeUserId) {
            return null;
        }
        const administrator = await this.administratorService.findOneByUserId(ctx, ctx.activeUserId);
        return administrator?.id ?? null;
    }

    private async withReportCounts(ctx: RequestContext, reviews: ProductReview[]): Promise<AdminReview[]> {
        if (!reviews.length) {
            return [];
        }
        const rows: { reviewId: number | string; count: number | string }[] = await this.connection
            .getRepository(ctx, ProductReviewReport)
            .createQueryBuilder('report')
            .select('report.reviewId', 'reviewId')
            .addSelect('COUNT(*)', 'count')
            .where('report.reviewId IN (:...ids)', { ids: reviews.map(review => review.id) })
            .andWhere('report.resolvedAt IS NULL')
            .groupBy('report.reviewId')
            .getRawMany();
        const counts = new Map(rows.map(row => [String(row.reviewId), Number(row.count)]));
        return reviews.map(review =>
            Object.assign(review, { openReportCount: counts.get(String(review.id)) ?? 0 }),
        );
    }
}

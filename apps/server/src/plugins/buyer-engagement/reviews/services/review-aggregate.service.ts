import { Inject, Injectable } from '@nestjs/common';
import { CacheService, ID, RequestContext, TransactionalConnection } from '@vendure/core';

import { BUYER_ENGAGEMENT_REVIEW_OPTIONS } from '../../constants';
import { ResolvedReviewOptions } from '../../buyer-engagement.options';
import { ProductReview } from '../../entities/product-review.entity';
import { REVIEW_RATING_MAX, REVIEW_RATING_MIN, ReviewState } from '../review.types';

/** Plain JSON, so any cache strategy (in-memory, database, Redis) can store it. */
export interface ReviewSummary {
    reviewCount: number;
    /** `null` when there are no approved reviews. Rounded to two decimals. */
    averageRating: number | null;
    /** One bucket per rating from 1 to 5, including empty ones. */
    ratingDistribution: { rating: number; count: number }[];
}

const cacheKey = (channelId: ID, productId: ID): string =>
    `buyer-engagement:review-summary:${String(channelId)}:${String(productId)}`;
const productTag = (productId: ID): string => `buyer-engagement:review-product:${String(productId)}`;

/**
 * Rating and count of a Product, computed from `APPROVED` reviews only, so a pending, rejected or
 * reported review never reaches a listing (PLUGIN-ROADMAP R5). The result is cached per Channel and
 * Product and invalidated by tag after every change that can affect it. The TTL is a backstop: the
 * default cache is per process, so another process may serve the old value until it expires.
 */
@Injectable()
export class ReviewAggregateService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly cacheService: CacheService,
        @Inject(BUYER_ENGAGEMENT_REVIEW_OPTIONS) private readonly options: ResolvedReviewOptions,
    ) {}

    async getSummary(ctx: RequestContext, productId: ID): Promise<ReviewSummary> {
        const key = cacheKey(ctx.channelId, productId);
        const cached = await this.cacheService.get<ReviewSummary>(key);
        if (cached) {
            return cached;
        }
        const summary = await this.compute(ctx, productId);
        await this.cacheService.set(key, summary, {
            ttl: this.options.summaryCacheTtlSeconds * 1000,
            tags: [productTag(productId)],
        });
        return summary;
    }

    /** Clears every Channel's cached summary of the Product. */
    async invalidate(productId: ID): Promise<void> {
        await this.cacheService.invalidateTags([productTag(productId)]);
    }

    private async compute(ctx: RequestContext, productId: ID): Promise<ReviewSummary> {
        const rows: { rating: number | string; count: number | string }[] = await this.connection
            .getRepository(ctx, ProductReview)
            .createQueryBuilder('review')
            .select('review.rating', 'rating')
            .addSelect('COUNT(*)', 'count')
            .innerJoin('review.channels', 'channel', 'channel.id = :channelId', { channelId: ctx.channelId })
            .where('review.productId = :productId', { productId })
            .andWhere('review.state = :state', { state: ReviewState.APPROVED })
            .groupBy('review.rating')
            .getRawMany();
        return summarise(rows.map(row => ({ rating: Number(row.rating), count: Number(row.count) })));
    }
}

/** Pure, so it can be tested without a database. */
export function summarise(buckets: { rating: number; count: number }[]): ReviewSummary {
    const countByRating = new Map<number, number>();
    for (const { rating, count } of buckets) {
        countByRating.set(rating, (countByRating.get(rating) ?? 0) + count);
    }
    const ratingDistribution: ReviewSummary['ratingDistribution'] = [];
    let reviewCount = 0;
    let total = 0;
    for (let rating = REVIEW_RATING_MIN; rating <= REVIEW_RATING_MAX; rating++) {
        const count = countByRating.get(rating) ?? 0;
        ratingDistribution.push({ rating, count });
        reviewCount += count;
        total += rating * count;
    }
    return {
        reviewCount,
        averageRating: reviewCount > 0 ? Math.round((total / reviewCount) * 100) / 100 : null,
        ratingDistribution,
    };
}

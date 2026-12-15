import { Args, Mutation, Parent, Query, ResolveField, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, Permission, Product, RequestContext, Transaction } from '@vendure/core';

import { ProductReview } from '../entities/product-review.entity';
import { EligibilityResult } from '../reviews/eligibility/eligibility.types';
import { verificationLabelFor } from '../reviews/review-labels';
import { ReviewReportReason } from '../reviews/review.types';
import { ReviewAggregateService, ReviewSummary } from '../reviews/services/review-aggregate.service';
import {
    ProductReviewService,
    ReviewSortBy,
    SubmitReviewInput,
    UpdateReviewInput,
} from '../reviews/services/product-review.service';

@Resolver()
export class ReviewsShopResolver {
    constructor(private readonly reviewService: ProductReviewService) {}

    @Query()
    @Allow(Permission.Public)
    productReviews(
        @Ctx() ctx: RequestContext,
        @Args()
        args: { productId: ID; options?: { skip?: number; take?: number; sortBy?: ReviewSortBy } | null },
    ): Promise<{ items: ProductReview[]; totalItems: number }> {
        return this.reviewService.listPublic(ctx, { productId: args.productId, ...(args.options ?? {}) });
    }

    @Query()
    @Allow(Permission.Authenticated)
    myProductReviews(
        @Ctx() ctx: RequestContext,
        @Args() args: { options?: { skip?: number; take?: number } | null },
    ): Promise<{ items: ProductReview[]; totalItems: number }> {
        return this.reviewService.listMine(ctx, args.options ?? {});
    }

    @Query()
    @Allow(Permission.Authenticated)
    async reviewEligibility(
        @Ctx() ctx: RequestContext,
        @Args() args: { productId: ID },
    ): Promise<(EligibilityResult & { verificationLabel: string | null })[]> {
        const targets = await this.reviewService.eligibilityForProduct(ctx, args.productId);
        return targets.map(target => ({
            ...target,
            verificationLabel: target.evidenceKind ? verificationLabelFor(target.evidenceKind) : null,
        }));
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.Authenticated)
    submitProductReview(
        @Ctx() ctx: RequestContext,
        @Args() args: { input: SubmitReviewInput },
    ): Promise<ProductReview> {
        return this.reviewService.submit(ctx, args.input);
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.Authenticated)
    updateProductReview(
        @Ctx() ctx: RequestContext,
        @Args() args: { id: ID; input: UpdateReviewInput },
    ): Promise<ProductReview> {
        return this.reviewService.update(ctx, args.id, args.input);
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.Authenticated)
    deleteProductReview(@Ctx() ctx: RequestContext, @Args() args: { id: ID }): Promise<boolean> {
        return this.reviewService.remove(ctx, args.id);
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.Authenticated)
    reportProductReview(
        @Ctx() ctx: RequestContext,
        @Args() args: { id: ID; reason: ReviewReportReason },
    ): Promise<boolean> {
        return this.reviewService.report(ctx, args.id, args.reason);
    }
}

/** `Product.reviewSummary`: approved reviews only, cached and invalidated by tag. */
@Resolver('Product')
export class ProductReviewSummaryResolver {
    constructor(private readonly aggregateService: ReviewAggregateService) {}

    @ResolveField()
    reviewSummary(@Ctx() ctx: RequestContext, @Parent() product: Product): Promise<ReviewSummary> {
        return this.aggregateService.getSummary(ctx, product.id);
    }
}

/** Computed fields of the Shop API `ProductReview`. */
@Resolver('ProductReview')
export class ProductReviewShopFieldResolver {
    @ResolveField()
    authorName(@Parent() review: ProductReview): string {
        return review.authorDisplayName;
    }

    @ResolveField()
    verificationLabel(@Parent() review: ProductReview): string {
        return verificationLabelFor(review.evidenceKind);
    }

    @ResolveField()
    reply(@Parent() review: ProductReview): { body: string; repliedAt: Date } | null {
        return review.replyBody && review.repliedAt ? { body: review.replyBody, repliedAt: review.repliedAt } : null;
    }
}

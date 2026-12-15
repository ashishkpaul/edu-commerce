import { Args, Mutation, Parent, Query, ResolveField, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, Product, ProductService, RequestContext, Transaction } from '@vendure/core';

import { ProductReview } from '../entities/product-review.entity';
import { ProductReviewAudit } from '../entities/product-review-audit.entity';
import {
    moderateProductReviewsPermission,
    readProductReviewsPermission,
    replyToProductReviewsPermission,
} from '../permissions';
import { verificationLabelFor } from '../reviews/review-labels';
import {
    AdminReview,
    AdminReviewListInput,
    ReviewModerationService,
} from '../reviews/services/review-moderation.service';

@Resolver()
export class ReviewsAdminResolver {
    constructor(private readonly moderationService: ReviewModerationService) {}

    @Query()
    @Allow(readProductReviewsPermission.Permission)
    productReviews(
        @Ctx() ctx: RequestContext,
        @Args() args: { options?: AdminReviewListInput | null },
    ): Promise<{ items: AdminReview[]; totalItems: number }> {
        return this.moderationService.list(ctx, args.options ?? {});
    }

    @Query()
    @Allow(readProductReviewsPermission.Permission)
    productReview(@Ctx() ctx: RequestContext, @Args() args: { id: ID }): Promise<AdminReview | undefined> {
        return this.moderationService.get(ctx, args.id);
    }

    @Query()
    @Allow(readProductReviewsPermission.Permission)
    productReviewHistory(@Ctx() ctx: RequestContext, @Args() args: { id: ID }): Promise<ProductReviewAudit[]> {
        return this.moderationService.history(ctx, args.id);
    }

    @Mutation()
    @Transaction()
    @Allow(moderateProductReviewsPermission.Permission)
    approveProductReview(
        @Ctx() ctx: RequestContext,
        @Args() args: { id: ID; note?: string | null },
    ): Promise<AdminReview> {
        return this.moderationService.approve(ctx, args.id, args.note);
    }

    @Mutation()
    @Transaction()
    @Allow(moderateProductReviewsPermission.Permission)
    rejectProductReview(@Ctx() ctx: RequestContext, @Args() args: { id: ID; note: string }): Promise<AdminReview> {
        return this.moderationService.reject(ctx, args.id, args.note);
    }

    @Mutation()
    @Transaction()
    @Allow(replyToProductReviewsPermission.Permission)
    setProductReviewReply(
        @Ctx() ctx: RequestContext,
        @Args() args: { id: ID; body?: string | null },
    ): Promise<AdminReview> {
        return this.moderationService.setReply(ctx, args.id, args.body);
    }
}

/** Computed fields of the Admin API `ProductReview`. */
@Resolver('ProductReview')
export class ProductReviewAdminFieldResolver {
    constructor(private readonly productService: ProductService) {}

    @ResolveField()
    authorName(@Parent() review: ProductReview): string {
        return review.authorDisplayName;
    }

    @ResolveField()
    enquiryId(@Parent() review: ProductReview): ID | null {
        return review.serviceEnquiryId;
    }

    @ResolveField()
    verificationLabel(@Parent() review: ProductReview): string {
        return verificationLabelFor(review.evidenceKind);
    }

    @ResolveField()
    reply(@Parent() review: ProductReview): { body: string; repliedAt: Date } | null {
        return review.replyBody && review.repliedAt ? { body: review.replyBody, repliedAt: review.repliedAt } : null;
    }

    @ResolveField()
    product(@Ctx() ctx: RequestContext, @Parent() review: ProductReview): Promise<Product | undefined> {
        return this.productService.findOne(ctx, review.productId);
    }
}

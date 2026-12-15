import { PluginCommonModule, Type, VendurePlugin } from '@vendure/core';
import { DocumentNode } from 'graphql';

import { FavoritesShopResolver } from './api/favorites.resolver';
import {
    ProductReviewAdminFieldResolver,
    ReviewsAdminResolver,
} from './api/reviews-admin.resolver';
import { reviewsAdminApiSchema, reviewsShopApiSchema } from './api/reviews-schema';
import {
    ProductReviewShopFieldResolver,
    ProductReviewSummaryResolver,
    ReviewsShopResolver,
} from './api/reviews-shop.resolver';
import { buyerEngagementShopApiSchema } from './api/schema';
import {
    BuyerEngagementPluginOptions,
    ResolvedBuyerEngagementPluginOptions,
    ResolvedReviewOptions,
    resolveBuyerEngagementOptions,
    resolveReviewOptions,
} from './buyer-engagement.options';
import { BUYER_ENGAGEMENT_PLUGIN_OPTIONS, BUYER_ENGAGEMENT_REVIEW_OPTIONS } from './constants';
import { CustomerFavorite } from './entities/customer-favorite.entity';
import { ProductReview } from './entities/product-review.entity';
import { ProductReviewAudit } from './entities/product-review-audit.entity';
import { ProductReviewReport } from './entities/product-review-report.entity';
import { reviewPermissions } from './permissions';
import { FulfillmentBackedEligibilityStrategy } from './reviews/eligibility/fulfillment-backed-eligibility.strategy';
import { PostpaidEligibilityStrategy } from './reviews/eligibility/postpaid-eligibility.strategy';
import { ReviewEligibilityService } from './reviews/eligibility/review-eligibility.service';
import { ProductReviewService } from './reviews/services/product-review.service';
import { ReviewAggregateService } from './reviews/services/review-aggregate.service';
import { ReviewAuditService } from './reviews/services/review-audit.service';
import { ReviewCustomerService } from './reviews/services/review-customer.service';
import { ReviewModerationService } from './reviews/services/review-moderation.service';
import { CustomerFavoriteService } from './services/customer-favorite.service';
import { CustomerFavoriteCleanupSubscriber } from './subscribers/customer-favorite-cleanup.subscriber';
import { CustomerReviewCleanupSubscriber } from './subscribers/customer-review-cleanup.subscriber';
import { ReviewAggregateInvalidationSubscriber } from './subscribers/review-aggregate-invalidation.subscriber';

/**
 * The Shop API schema: Favorites and reviews in one extension. `buyerEngagementShopApiSchema` stays
 * Favorites-only on its own so the privacy guarantees about it can be tested in isolation.
 */
export const buyerEngagementCombinedShopApiSchema: DocumentNode = {
    kind: 'Document' as DocumentNode['kind'],
    definitions: [...buyerEngagementShopApiSchema.definitions, ...reviewsShopApiSchema.definitions],
};

/**
 * Buyer-facing engagement features (ADR-004): private Favorites (Task 13.1, DEC-070) and reviews gated by
 * completion evidence, with moderation (Tasks 13.2, 13.3, 13.5, DEC-072).
 *
 * Reviews are Channel-aware. The Admin API is scoped to the active Channel, so a seller Role moderates and
 * replies in its own Channel only, and the operator sees every review from the Default Channel.
 * Favorites stay private: no Admin API field and no seller permission can reach them.
 *
 * Imports nothing from another custom plugin and exports no service for other plugins to call. It reads the
 * seller plugin's `ServiceEnquiry` by entity name, and cross-plugin messages go through `src/contracts`.
 *
 * @category Plugin
 */
@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [CustomerFavorite, ProductReview, ProductReviewReport, ProductReviewAudit],
    providers: [
        {
            provide: BUYER_ENGAGEMENT_PLUGIN_OPTIONS,
            useFactory: () => BuyerEngagementPlugin.options,
        },
        {
            provide: BUYER_ENGAGEMENT_REVIEW_OPTIONS,
            useFactory: () => BuyerEngagementPlugin.reviewOptions,
        },
        CustomerFavoriteService,
        CustomerFavoriteCleanupSubscriber,
        ReviewCustomerService,
        ReviewAuditService,
        FulfillmentBackedEligibilityStrategy,
        PostpaidEligibilityStrategy,
        ReviewEligibilityService,
        ProductReviewService,
        ReviewModerationService,
        ReviewAggregateService,
        ReviewAggregateInvalidationSubscriber,
        CustomerReviewCleanupSubscriber,
    ],
    shopApiExtensions: {
        schema: buyerEngagementCombinedShopApiSchema,
        resolvers: [
            FavoritesShopResolver,
            ReviewsShopResolver,
            ProductReviewSummaryResolver,
            ProductReviewShopFieldResolver,
        ],
    },
    adminApiExtensions: {
        schema: reviewsAdminApiSchema,
        resolvers: [ReviewsAdminResolver, ProductReviewAdminFieldResolver],
    },
    configuration: config => {
        config.authOptions.customPermissions = [
            ...(config.authOptions.customPermissions ?? []),
            ...reviewPermissions,
        ];
        return config;
    },
    // Review moderation page (Task 13.5). Favorites have no Dashboard surface, by design.
    dashboard: './dashboard/index.tsx',
    compatibility: '>=3.0.0',
})
export class BuyerEngagementPlugin {
    /** @internal */
    static options: ResolvedBuyerEngagementPluginOptions = resolveBuyerEngagementOptions();
    /** @internal */
    static reviewOptions: ResolvedReviewOptions = resolveReviewOptions();

    static init(options: BuyerEngagementPluginOptions = {}): Type<BuyerEngagementPlugin> {
        this.options = resolveBuyerEngagementOptions(options);
        this.reviewOptions = resolveReviewOptions(options.reviews);
        return BuyerEngagementPlugin;
    }
}

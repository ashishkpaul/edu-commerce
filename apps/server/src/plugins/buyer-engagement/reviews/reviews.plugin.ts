import { OnApplicationBootstrap } from '@nestjs/common';
import { Logger, PluginCommonModule, Type, VendurePlugin } from '@vendure/core';

import { ProductReviewAdminFieldResolver, ReviewsAdminResolver } from './api/reviews-admin.resolver';
import { reviewsAdminApiSchema, reviewsShopApiSchema } from './api/reviews-schema';
import {
    ProductReviewShopFieldResolver,
    ProductReviewSummaryResolver,
    ReviewsShopResolver,
} from './api/reviews-shop.resolver';
import { REVIEWS_PLUGIN_OPTIONS, loggerCtx } from './constants';
import { describeSubmissionGate } from './review-submission-gate';
import { ProductReview } from './entities/product-review.entity';
import { ProductReviewAudit } from './entities/product-review-audit.entity';
import { ReviewAttendanceEvidence } from './entities/review-attendance-evidence.entity';
import { ProductReviewReport } from './entities/product-review-report.entity';
import { LineRefundChecker } from './eligibility/line-refund.checker';
import { OrderLineEligibilityStrategy } from './eligibility/order-line-eligibility.strategy';
import { PostpaidEligibilityStrategy } from './eligibility/postpaid-eligibility.strategy';
import { ReviewEligibilityService } from './eligibility/review-eligibility.service';
import { reviewPermissions } from './permissions';
import {
    ResolvedReviewsPluginOptions,
    ReviewsPluginOptions,
    resolveReviewsOptions,
} from './reviews.options';
import { ProductReviewService } from './services/product-review.service';
import { ReviewAggregateService } from './services/review-aggregate.service';
import { ReviewAttendanceService } from './services/review-attendance.service';
import { ReviewAuditService } from './services/review-audit.service';
import { ReviewCustomerService } from './services/review-customer.service';
import { ReviewModerationService } from './services/review-moderation.service';
import { CustomerReviewCleanupSubscriber } from './subscribers/customer-review-cleanup.subscriber';
import { ReviewAggregateInvalidationSubscriber } from './subscribers/review-aggregate-invalidation.subscriber';
import { ServiceSessionAttendanceSubscriber } from './subscribers/service-session-attendance.subscriber';

/**
 * Product reviews gated by completion evidence, with moderation (ADR-004, Tasks 13.2, 13.3, 13.5, DEC-072,
 * DEC-076). Goods need a delivered Fulfillment, prepaid services an attended session, postpaid services a
 * buyer-confirmed enquiry; a fully refunded line is not reviewable.
 *
 * Reviews are Channel-aware. The Admin API is scoped to the active Channel, so a seller Role moderates and
 * replies in its own Channel only, and the operator sees every review from the Default Channel.
 *
 * Imports nothing from another custom plugin (including `FavoritesPlugin`) and exports no service for other
 * plugins to call. It reads the seller plugin's `ServiceEnquiry` by entity name, and cross-plugin messages go
 * through `src/contracts`.
 *
 * @category Plugin
 */
@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [ProductReview, ProductReviewReport, ProductReviewAudit, ReviewAttendanceEvidence],
    providers: [
        {
            provide: REVIEWS_PLUGIN_OPTIONS,
            useFactory: () => ReviewsPlugin.options,
        },
        ReviewCustomerService,
        ReviewAuditService,
        LineRefundChecker,
        ReviewAttendanceService,
        OrderLineEligibilityStrategy,
        PostpaidEligibilityStrategy,
        ReviewEligibilityService,
        ProductReviewService,
        ReviewModerationService,
        ReviewAggregateService,
        ReviewAggregateInvalidationSubscriber,
        CustomerReviewCleanupSubscriber,
        ServiceSessionAttendanceSubscriber,
    ],
    shopApiExtensions: {
        schema: reviewsShopApiSchema,
        resolvers: [ReviewsShopResolver, ProductReviewSummaryResolver, ProductReviewShopFieldResolver],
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
    // Review moderation page (Task 13.5).
    dashboard: './dashboard/index.tsx',
    compatibility: '>=3.0.0',
})
export class ReviewsPlugin implements OnApplicationBootstrap {
    /** @internal */
    static options: ResolvedReviewsPluginOptions = resolveReviewsOptions();

    /** States once at startup whether review submission is open (Task 13.6), and warns if it is open in production. */
    onApplicationBootstrap(): void {
        const gate = describeSubmissionGate(ReviewsPlugin.options);
        if (gate.level === 'warn') {
            Logger.warn(gate.message, loggerCtx);
        } else {
            Logger.info(gate.message, loggerCtx);
        }
    }

    static init(options: ReviewsPluginOptions = {}): Type<ReviewsPlugin> {
        this.options = resolveReviewsOptions(options);
        return ReviewsPlugin;
    }
}

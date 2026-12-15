import { Injectable } from '@nestjs/common';
import { ID, OrderLine, Product, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';

import { REVIEW_ELIGIBILITY_MAX_TARGETS } from '../../constants';
import { ProductReview } from '../../entities/product-review.entity';
import { ReviewEligibilityReason } from '../review.types';
import { EligibilityResult, ReviewTarget } from './eligibility.types';
import { FulfillmentBackedEligibilityStrategy } from './fulfillment-backed-eligibility.strategy';
import { PostpaidEligibilityStrategy, SERVICE_ENQUIRY_ENTITY } from './postpaid-eligibility.strategy';

/** One candidate target of a Customer for one Product, with its verdict. */
export type TargetEligibility = EligibilityResult;

/**
 * Picks the strategy for a target and applies the one-review-per-target check (R2, R6).
 * A purchased order line goes to the fulfillment-backed strategy, a completed enquiry to the
 * postpaid one. Nothing here depends on the order the strategies run in beyond "already reviewed first".
 */
@Injectable()
export class ReviewEligibilityService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly fulfillmentBacked: FulfillmentBackedEligibilityStrategy,
        private readonly postpaid: PostpaidEligibilityStrategy,
    ) {}

    async evaluate(ctx: RequestContext, customerId: ID, target: ReviewTarget): Promise<EligibilityResult> {
        const { orderLineId, enquiryId } = target;
        if ((orderLineId == null) === (enquiryId == null)) {
            throw new UserInputError('Provide exactly one of orderLineId and enquiryId.');
        }

        // Looked up by the Customer's own id, so this can only ever reveal the Customer's own review.
        const existing = await this.connection.getRepository(ctx, ProductReview).findOne({
            where:
                orderLineId != null
                    ? { orderLineId, customerId }
                    : { serviceEnquiryId: enquiryId as ID, customerId },
        });
        if (existing) {
            return {
                eligible: false,
                reasonCode: ReviewEligibilityReason.ALREADY_REVIEWED,
                existingReviewId: existing.id,
                evidenceKind: existing.evidenceKind,
                productId: existing.productId,
                orderLineId: existing.orderLineId,
                enquiryId: existing.serviceEnquiryId,
            };
        }

        return orderLineId != null
            ? this.fulfillmentBacked.evaluate(ctx, customerId, orderLineId)
            : this.postpaid.evaluate(ctx, customerId, enquiryId as ID);
    }

    /**
     * Every order line and completed-enquiry candidate of this Customer for the Product, each with its
     * verdict, so the storefront can show a review form or say why not. Empty when the Product is not
     * visible in the active Channel.
     */
    async listTargets(ctx: RequestContext, customerId: ID, productId: ID): Promise<TargetEligibility[]> {
        const visible = await this.connection
            .getRepository(ctx, Product)
            .createQueryBuilder('product')
            .innerJoin('product.channels', 'channel', 'channel.id = :channelId', { channelId: ctx.channelId })
            .where('product.id = :productId', { productId })
            .andWhere('product.deletedAt IS NULL')
            .andWhere('product.enabled = :enabled', { enabled: true })
            .getCount();
        if (!visible) {
            return [];
        }

        // The aggregate Order is left out: its lines carry no fulfillments, the seller Order line is the target.
        const lines = await this.connection
            .getRepository(ctx, OrderLine)
            .createQueryBuilder('line')
            .innerJoin('line.order', 'order')
            .innerJoin('line.productVariant', 'variant')
            .where('variant.productId = :productId', { productId })
            .andWhere('order.customerId = :customerId', { customerId })
            .andWhere('order.active = :active', { active: false })
            .andWhere('order.type IN (:...types)', { types: ['Seller', 'Regular'] })
            .orderBy('line.id', 'DESC')
            .take(REVIEW_ELIGIBILITY_MAX_TARGETS)
            .getMany();

        const results: TargetEligibility[] = [];
        for (const line of lines) {
            results.push({
                ...(await this.evaluate(ctx, customerId, { orderLineId: line.id })),
                orderLineId: line.id,
                enquiryId: null,
            });
        }

        if (this.postpaid.isAvailable() && results.length < REVIEW_ELIGIBILITY_MAX_TARGETS) {
            const enquiries = await this.connection
                .getRepository<{ id: ID }>(ctx, SERVICE_ENQUIRY_ENTITY)
                .find({
                    where: { productId, buyerCustomerId: customerId } as never,
                    order: { id: 'DESC' } as never,
                    take: REVIEW_ELIGIBILITY_MAX_TARGETS - results.length,
                });
            for (const enquiry of enquiries) {
                results.push({
                    ...(await this.evaluate(ctx, customerId, { enquiryId: enquiry.id })),
                    orderLineId: null,
                    enquiryId: enquiry.id,
                });
            }
        }
        return results;
    }
}

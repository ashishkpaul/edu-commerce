import { Inject, Injectable } from '@nestjs/common';
import { OrderType } from '@vendure/common/lib/generated-types';
import {
    Fulfillment,
    FulfillmentLine,
    ID,
    OrderLine,
    Payment,
    RequestContext,
    TransactionalConnection,
} from '@vendure/core';

import { REVIEWS_PLUGIN_OPTIONS, MANUAL_FULFILLMENT_HANDLER_CODE } from '../constants';
import { ResolvedReviewsPluginOptions } from '../reviews.options';
import {
    DELIVERY_EVIDENCE_RANK,
    DeliveryEvidenceLevel,
    ReviewEligibilityReason,
    ReviewEvidenceKind,
} from '../review.types';
import { EligibilityResult, ReviewEligibilityStrategy, notEligible } from './eligibility.types';
import { LineRefundChecker } from './line-refund.checker';
import { resolveSellerChannelId } from './seller-channel';
import { ReviewAttendanceService } from '../services/review-attendance.service';

/** Default Product classification when the custom field is empty (the seller plugin's default). */
const DEFAULT_CLASSIFICATION = 'PREPAID_SERVICE';
const PREPAID_SERVICE_CLASSIFICATION = 'PREPAID_SERVICE';

/**
 * Eligibility for a purchased order line (ADR-004, ADR-013 section 8, ADR-017 section 5, PLUGIN-ROADMAP R6,
 * Tasks 13.3, DEC-076). It is evaluated per OrderLine on the split seller Order, never on the buyer's
 * aggregate Order and never from the Order state: `Shipped` is not delivery evidence, and an Order in
 * `Delivered` is a workflow record. The completion evidence depends on the listing's classification:
 *
 * - **Goods** (`PHYSICAL_GOODS`, and `DIGITAL_DOWNLOAD` once switched on): `Delivered` Fulfillments cover the
 *   full quantity, each with delivery evidence at or above the minimum for its handler.
 * - **Prepaid services** (`PREPAID_SERVICE`): the buyer attended a live session of the line, for at least
 *   `minimumAttendedSeconds` in total, as recorded from `ServiceSessionAttendedEvent`.
 *
 * Either way the line must also pass the common checks:
 *
 * 1. it belongs to the active Customer, on a placed, non-cancelled Seller or Regular Order,
 * 2. a payment of the Order, or of its aggregate Order, is `Settled`,
 * 3. it has not been refunded in full.
 *
 * Delivery evidence is read from `fulfillment.customFields.deliveryEvidence` when that field exists (ADR-017
 * adds it). Without it, a manual-lane Fulfillment counts as `SELLER_REPORTED`, which ADR-017 section 5
 * accepts for that lane; any other handler without evidence fails closed.
 */
@Injectable()
export class OrderLineEligibilityStrategy implements ReviewEligibilityStrategy {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly refunds: LineRefundChecker,
        private readonly attendance: ReviewAttendanceService,
        @Inject(REVIEWS_PLUGIN_OPTIONS) private readonly options: ResolvedReviewsPluginOptions,
    ) {}

    async evaluate(ctx: RequestContext, customerId: ID, orderLineId: ID): Promise<EligibilityResult> {
        const line = await this.connection.getRepository(ctx, OrderLine).findOne({
            where: { id: orderLineId },
            relations: { order: true, productVariant: { product: { channels: true } } },
        });
        if (!line || String(line.order.customerId) !== String(customerId)) {
            return notEligible(ReviewEligibilityReason.TARGET_NOT_FOUND);
        }
        const order = line.order;
        if (order.type === OrderType.Aggregate) {
            return notEligible(ReviewEligibilityReason.AGGREGATE_ORDER_LINE);
        }
        if (order.active || !order.orderPlacedAt) {
            return notEligible(ReviewEligibilityReason.ORDER_NOT_PLACED);
        }
        if (order.state === 'Cancelled') {
            return notEligible(ReviewEligibilityReason.ORDER_CANCELLED);
        }
        if (line.quantity <= 0) {
            return notEligible(ReviewEligibilityReason.LINE_CANCELLED);
        }

        const product = line.productVariant?.product;
        if (!product || product.deletedAt) {
            return notEligible(ReviewEligibilityReason.PRODUCT_NOT_AVAILABLE);
        }
        const classification =
            (product.customFields as { serviceClassification?: string } | undefined)
                ?.serviceClassification ?? DEFAULT_CLASSIFICATION;
        const completion = this.completionFor(classification);
        if (completion === null) {
            return notEligible(ReviewEligibilityReason.CLASSIFICATION_NOT_REVIEWABLE);
        }
        const channelId = resolveSellerChannelId(product.channels ?? []);
        if (channelId === undefined) {
            return notEligible(ReviewEligibilityReason.LISTING_CHANNEL_UNRESOLVED);
        }

        if (!(await this.isPaymentSettled(ctx, order.id, order.aggregateOrderId))) {
            return notEligible(ReviewEligibilityReason.PAYMENT_NOT_SETTLED);
        }

        if (await this.refunds.isFullyRefunded(ctx, line)) {
            return notEligible(ReviewEligibilityReason.LINE_REFUNDED);
        }

        const reason =
            completion === 'ATTENDANCE'
                ? await this.attendanceReason(ctx, customerId, line.id)
                : this.coverageReason(await this.deliveredCoverage(ctx, line.id), line.quantity);
        if (reason !== ReviewEligibilityReason.ELIGIBLE) {
            return notEligible(reason);
        }
        return {
            eligible: true,
            reasonCode: ReviewEligibilityReason.ELIGIBLE,
            evidenceKind: ReviewEvidenceKind.VERIFIED_PURCHASE,
            productId: product.id,
            channelId,
            orderLineId: line.id,
            enquiryId: null,
        };
    }

    /** How completion is proved for a classification, or null when it has no decided evidence rule yet. */
    private completionFor(classification: string): 'DELIVERY' | 'ATTENDANCE' | null {
        if (classification === PREPAID_SERVICE_CLASSIFICATION) {
            return 'ATTENDANCE';
        }
        return (this.options.fulfillmentBackedClassifications as string[]).includes(classification)
            ? 'DELIVERY'
            : null;
    }

    private async attendanceReason(ctx: RequestContext, customerId: ID, orderLineId: ID): Promise<ReviewEligibilityReason> {
        const seconds = await this.attendance.attendedSeconds(ctx, customerId, orderLineId);
        if (seconds <= 0) {
            return ReviewEligibilityReason.NOT_ATTENDED;
        }
        return seconds >= this.options.minimumAttendedSeconds
            ? ReviewEligibilityReason.ELIGIBLE
            : ReviewEligibilityReason.ATTENDANCE_TOO_SHORT;
    }

    /** Payment lives on the Order, or on the buyer's aggregate Order for a split seller Order (ADR-013 section 8). */
    private async isPaymentSettled(ctx: RequestContext, orderId: ID, aggregateOrderId?: ID): Promise<boolean> {
        const orderIds = [orderId, aggregateOrderId].filter((id): id is ID => id != null);
        const settled = await this.connection
            .getRepository(ctx, Payment)
            .createQueryBuilder('payment')
            .where('payment.orderId IN (:...orderIds)', { orderIds })
            .andWhere('payment.state = :state', { state: 'Settled' })
            .getCount();
        return settled > 0;
    }

    private async deliveredCoverage(
        ctx: RequestContext,
        orderLineId: ID,
    ): Promise<{ deliveredQuantity: number; coveredQuantity: number }> {
        const fulfillmentLines = await this.connection
            .getRepository(ctx, FulfillmentLine)
            .createQueryBuilder('fl')
            .innerJoinAndSelect('fl.fulfillment', 'fulfillment')
            .where('fl.orderLineId = :orderLineId', { orderLineId })
            .andWhere('fulfillment.state = :state', { state: 'Delivered' })
            .getMany();

        let deliveredQuantity = 0;
        let coveredQuantity = 0;
        for (const fulfillmentLine of fulfillmentLines) {
            deliveredQuantity += fulfillmentLine.quantity;
            if (this.meetsMinimumEvidence(fulfillmentLine.fulfillment)) {
                coveredQuantity += fulfillmentLine.quantity;
            }
        }
        return { deliveredQuantity, coveredQuantity };
    }

    private coverageReason(
        coverage: { deliveredQuantity: number; coveredQuantity: number },
        quantity: number,
    ): ReviewEligibilityReason {
        if (coverage.coveredQuantity >= quantity) {
            return ReviewEligibilityReason.ELIGIBLE;
        }
        if (coverage.deliveredQuantity >= quantity) {
            return ReviewEligibilityReason.DELIVERY_EVIDENCE_INSUFFICIENT;
        }
        return coverage.deliveredQuantity > 0
            ? ReviewEligibilityReason.PARTIALLY_DELIVERED
            : ReviewEligibilityReason.NOT_DELIVERED;
    }

    private meetsMinimumEvidence(fulfillment: Fulfillment): boolean {
        const recorded = this.readEvidenceLevel(fulfillment);
        if (recorded === DeliveryEvidenceLevel.ADMIN_OVERRIDE) {
            return false;
        }
        const level =
            recorded ??
            (fulfillment.handlerCode === MANUAL_FULFILLMENT_HANDLER_CODE
                ? DeliveryEvidenceLevel.SELLER_REPORTED
                : null);
        if (level === null) {
            return false;
        }
        const minimum =
            this.options.minimumEvidenceByHandler[fulfillment.handlerCode] ??
            this.options.providerMinimumEvidence;
        return (DELIVERY_EVIDENCE_RANK[level] ?? 0) >= (DELIVERY_EVIDENCE_RANK[minimum] ?? Infinity);
    }

    /** Accepts the evidence as an object or a JSON string; anything unrecognised counts as "no evidence". */
    private readEvidenceLevel(fulfillment: Fulfillment): DeliveryEvidenceLevel | null {
        let evidence: unknown = (fulfillment.customFields as { deliveryEvidence?: unknown } | undefined)
            ?.deliveryEvidence;
        if (typeof evidence === 'string') {
            try {
                evidence = JSON.parse(evidence);
            } catch {
                return null;
            }
        }
        const level = (evidence as { level?: unknown } | null | undefined)?.level;
        return typeof level === 'string' && (Object.values(DeliveryEvidenceLevel) as string[]).includes(level)
            ? (level as DeliveryEvidenceLevel)
            : null;
    }
}

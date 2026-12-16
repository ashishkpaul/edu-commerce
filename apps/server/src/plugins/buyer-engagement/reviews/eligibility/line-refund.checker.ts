import { Injectable } from '@nestjs/common';
import { ID, OrderLine, Payment, RequestContext, Refund, TransactionalConnection } from '@vendure/core';
import { In } from 'typeorm';

/** The fields of the order line this check needs. */
export interface RefundCheckLine {
    id: ID;
    quantity: number;
    productVariantId: ID;
    order: { id: ID; aggregateOrderId?: ID | null };
}

/**
 * Tells whether a purchased order line has been refunded in full, so it is no longer a verified
 * purchase (DEC-076). Refunds count while they are `Pending` or `Settled`; a `Failed` refund did not return money.
 * A line is fully refunded when either:
 *
 * 1. refund lines of its own, or of the matching line on the buyer's aggregate Order, cover its quantity, or
 * 2. the refunds of the Order's payments add up to everything that was paid (a refund of the whole payment).
 *
 * The aggregate Order is looked at because a multi-seller checkout pays on the aggregate Order and a seller
 * line has a different id from its aggregate copy (ADR-013 section 8). A partly refunded line is still reviewable.
 */
@Injectable()
export class LineRefundChecker {
    constructor(private readonly connection: TransactionalConnection) {}

    async isFullyRefunded(ctx: RequestContext, line: RefundCheckLine): Promise<boolean> {
        const orderIds = [line.order.id, line.order.aggregateOrderId].filter((id): id is ID => id != null);
        const payments = await this.connection
            .getRepository(ctx, Payment)
            .find({ where: { order: { id: In(orderIds) }, state: 'Settled' } });
        if (!payments.length) {
            return false;
        }
        const refunds = await this.connection.getRepository(ctx, Refund).find({
            where: { paymentId: In(payments.map(payment => payment.id)), state: In(['Pending', 'Settled']) },
            relations: { lines: true },
        });
        if (!refunds.length) {
            return false;
        }

        const paid = payments.reduce((sum, payment) => sum + payment.amount, 0);
        const refunded = refunds.reduce((sum, refund) => sum + refund.total, 0);
        if (paid > 0 && refunded >= paid) {
            return true;
        }

        const refundedQuantity = (lineId: ID) =>
            refunds
                .flatMap(refund => refund.lines ?? [])
                .filter(refundLine => String(refundLine.orderLineId) === String(lineId))
                .reduce((sum, refundLine) => sum + refundLine.quantity, 0);
        if (refundedQuantity(line.id) >= line.quantity) {
            return true;
        }

        if (line.order.aggregateOrderId != null) {
            const counterparts = await this.connection.getRepository(ctx, OrderLine).find({
                where: { order: { id: line.order.aggregateOrderId }, productVariantId: line.productVariantId },
            });
            // Only an unambiguous match: two aggregate lines of one variant cannot be told apart.
            if (counterparts.length === 1 && refundedQuantity(counterparts[0].id) >= counterparts[0].quantity) {
                return true;
            }
        }
        return false;
    }
}

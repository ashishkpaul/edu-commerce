import {
    Order,
    OrderState,
    RequestContext,
    StockAllocationStrategy,
} from '@vendure/core';

/**
 * Ensures stock is allocated exactly once per purchased item in multi-vendor checkouts (ADR-013 §4):
 * - Allocates on the primary/Aggregate checkout Order when transitioning from ArrangingPayment to
 *   PaymentAuthorized or PaymentSettled.
 * - Never allocates on split child `OrderType.Seller` Orders, preventing double-allocation.
 */
export class MarketplaceStockAllocationStrategy implements StockAllocationStrategy {
    shouldAllocateStock(
        _ctx: RequestContext,
        fromState: OrderState,
        toState: OrderState,
        order: Order,
    ): boolean {
        if (String(order.type) === 'Seller') {
            return false;
        }
        return (
            fromState === 'ArrangingPayment' &&
            (toState === 'PaymentAuthorized' || toState === 'PaymentSettled')
        );
    }
}

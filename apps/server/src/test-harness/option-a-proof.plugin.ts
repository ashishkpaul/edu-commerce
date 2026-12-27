import {
    Injector,
    Order,
    OrderState,
    PluginCommonModule,
    RequestContext,
    StockMovementService,
    TransactionalConnection,
    VendurePlugin,
} from '@vendure/core';
import { delegating } from './failure-injection.plugin';

/**
 * Test-only proof of "Option A" in docs/architecture/STOCK-INTEGRITY-DESIGN.md: allocate stock on the seller
 * Orders instead of the aggregate. It wraps the strategies the marketplace plugin installed (so it must come
 * after that plugin in the plugin list) and changes nothing in application code:
 *  - `shouldAllocateStock` also returns false for the split aggregate Order (the marketplace strategy already
 *    returns false for Seller Orders), so core's payment-time allocation skips it;
 *  - `afterSellerOrdersCreated` (Vendure's official hook, runs inside the payment transaction) runs the
 *    marketplace behaviour first, then calls core's `StockMovementService.createAllocationsForOrderLines`
 *    for each seller Order's lines.
 * A default-suite scan enforces that no application code imports this file.
 */
@VendurePlugin({
    imports: [PluginCommonModule],
    configuration: config => {
        const allocation = config.orderOptions.stockAllocationStrategy;
        config.orderOptions.stockAllocationStrategy = delegating(allocation, {
            shouldAllocateStock: async (ctx: RequestContext, from: OrderState, to: OrderState, order: Order) => {
                if (String(order.type) === 'Aggregate') return false;
                return allocation.shouldAllocateStock(ctx, from, to, order);
            },
        });

        const sellerStrategy = config.orderOptions.orderSellerStrategy;
        let stockMovementService: StockMovementService;
        let connection: TransactionalConnection;
        config.orderOptions.orderSellerStrategy = delegating(sellerStrategy, {
            init: async (injector: Injector) => {
                await (sellerStrategy as any).init?.(injector);
                stockMovementService = injector.get(StockMovementService);
                connection = injector.get(TransactionalConnection);
            },
            afterSellerOrdersCreated: async (ctx: RequestContext, aggregate: Order, sellerOrders: Order[]) => {
                await sellerStrategy.afterSellerOrdersCreated?.(ctx, aggregate, sellerOrders);
                for (const sellerOrder of sellerOrders) {
                    const reloaded = await connection
                        .getRepository(ctx, Order)
                        .findOneOrFail({ where: { id: sellerOrder.id }, relations: ['lines'] });
                    await stockMovementService.createAllocationsForOrderLines(
                        ctx,
                        reloaded.lines.map(l => ({ orderLineId: l.id, quantity: l.quantity })),
                    );
                }
            },
        });
        return config;
    },
})
export class OptionAProofPlugin {}

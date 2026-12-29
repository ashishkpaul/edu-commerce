import {
    Injector,
    Order,
    OrderProcess,
    OrderService,
    PluginCommonModule,
    TransactionalConnection,
    VendurePlugin,
} from '@vendure/core';

/**
 * Test-only proof of the owner-approved D3 policy for cancelling the aggregate Order under Option A
 * (docs/architecture/STOCK-INTEGRITY-DESIGN.md sections 3 and 5). It changes no application code and is
 * switched on and off by the spec (`d3Policy.enable()`), so a negative control runs in the same server.
 *
 * Policy under proof, applied when the aggregate Order reaches `Cancelled`:
 *  - a seller Order with no active (non-cancelled) Fulfillment is cancelled through core's `OrderService.cancelOrder`
 *    for all of its lines, which is what creates the stock `Release` movements;
 *  - a seller Order whose fulfilment has started is left alone: each such seller Order is handled separately and
 *    completed lines keep their `Sale`.
 * It never refunds, never touches payments and never calls a gateway. It is an `OrderProcess.onTransitionEnd`
 * hook, so it runs in the same transaction as the aggregate cancellation: a failure rolls the whole cancel back.
 * A default-suite scan enforces that no application code imports this file.
 */
export const d3Policy = {
    enabled: false,
    /** For the atomicity test: throw after the first seller Order has been cancelled. */
    failAfterFirstCancel: false,
    /** What the policy did, in order, for the evidence record. */
    decisions: [] as string[],
    enable() {
        d3Policy.enabled = true;
        d3Policy.failAfterFirstCancel = false;
        d3Policy.decisions.length = 0;
    },
    disable() {
        d3Policy.enabled = false;
        d3Policy.failAfterFirstCancel = false;
    },
};

export const D3_INJECTED_MESSAGE = 'E2E D3 injected failure';

let orderService: OrderService;
let connection: TransactionalConnection;

const d3Process: OrderProcess<never> = {
    init(injector: Injector) {
        orderService = injector.get(OrderService);
        connection = injector.get(TransactionalConnection);
    },
    async onTransitionEnd(_from, to, data) {
        const { ctx, order } = data;
        if (!d3Policy.enabled || String(to) !== 'Cancelled' || String(order.type) !== 'Aggregate') return;
        const sellerOrders = await connection
            .getRepository(ctx, Order)
            .find({ where: { aggregateOrder: { id: order.id } }, relations: ['lines'], order: { id: 'ASC' } });
        let cancelled = 0;
        for (const sellerOrder of sellerOrders) {
            const fulfilments = await orderService.getOrderFulfillments(ctx, sellerOrder);
            const active = fulfilments.filter(f => String(f.state) !== 'Cancelled');
            if (active.length > 0) {
                d3Policy.decisions.push(`seller:${sellerOrder.id}:left-alone(fulfilment-started)`);
                continue;
            }
            const result = await orderService.cancelOrder(ctx, {
                orderId: sellerOrder.id,
                lines: sellerOrder.lines.map(l => ({ orderLineId: l.id, quantity: l.quantity })),
                reason: 'D3 policy: aggregate Order cancelled before fulfilment',
            });
            if ((result as { errorCode?: string }).errorCode) {
                throw new Error(`D3 policy could not cancel seller Order ${sellerOrder.id}: ${(result as any).message}`);
            }
            d3Policy.decisions.push(`seller:${sellerOrder.id}:cancelled`);
            cancelled += 1;
            if (d3Policy.failAfterFirstCancel && cancelled === 1) throw new Error(D3_INJECTED_MESSAGE);
        }
    },
};

@VendurePlugin({
    imports: [PluginCommonModule],
    configuration: config => {
        config.orderOptions.process.push(d3Process as OrderProcess<any>);
        return config;
    },
})
export class OptionAD3PolicyPlugin {}

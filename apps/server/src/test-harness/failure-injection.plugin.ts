import { Order, OrderState, PluginCommonModule, RequestContext, VendurePlugin } from '@vendure/core';

/**
 * Test-only failure injector for B2.8. It wraps the strategies the marketplace plugin installed (so this plugin
 * must come after it in the plugin list) and delegates every call to them. It throws only when armed, only once,
 * and only on the aggregate Order's payment transition. Nothing here is ever registered by application code
 * (a default-suite scan enforces that).
 */
export type InjectionPoint = 'afterSplit' | 'allocation';

export const injector = {
    armed: undefined as InjectionPoint | undefined,
    /** What the injector did, for the evidence record. */
    fired: [] as InjectionPoint[],
    arm(point: InjectionPoint) {
        injector.armed = point;
        injector.fired.length = 0;
    },
    disarm() {
        injector.armed = undefined;
    },
};

export const INJECTED_MESSAGE = 'E2E injected failure';

const isPaymentTransition = (from: OrderState, to: OrderState) =>
    from === 'ArrangingPayment' && (to === 'PaymentAuthorized' || to === 'PaymentSettled');

/** Delegates everything to `target`, with `overrides` taking precedence; methods run with the target as `this`. */
export function delegating<T extends object>(target: T, overrides: Partial<Record<keyof T, unknown>>): T {
    return new Proxy(target, {
        get(t, prop, receiver) {
            if (prop in overrides) return (overrides as Record<PropertyKey, unknown>)[prop];
            const value = Reflect.get(t, prop, t);
            return typeof value === 'function' ? value.bind(t) : value;
        },
    });
}

@VendurePlugin({
    imports: [PluginCommonModule],
    configuration: config => {
        const sellerStrategy = config.orderOptions.orderSellerStrategy;
        config.orderOptions.orderSellerStrategy = delegating(sellerStrategy, {
            afterSellerOrdersCreated: async (ctx: RequestContext, aggregate: Order, sellerOrders: Order[]) => {
                await sellerStrategy.afterSellerOrdersCreated?.(ctx, aggregate, sellerOrders);
                if (injector.armed === 'afterSplit') {
                    injector.armed = undefined;
                    injector.fired.push('afterSplit');
                    throw new Error(INJECTED_MESSAGE);
                }
            },
        });
        const allocation = config.orderOptions.stockAllocationStrategy;
        config.orderOptions.stockAllocationStrategy = delegating(allocation, {
            shouldAllocateStock: async (ctx: RequestContext, from: OrderState, to: OrderState, order: Order) => {
                if (injector.armed === 'allocation' && isPaymentTransition(from, to) && order.type !== 'Seller') {
                    injector.armed = undefined;
                    injector.fired.push('allocation');
                    throw new Error(INJECTED_MESSAGE);
                }
                return allocation.shouldAllocateStock(ctx, from, to, order);
            },
        });
        return config;
    },
})
export class FailureInjectionPlugin {}

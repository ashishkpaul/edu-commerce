import {
    Injector,
    Logger,
    OrderLine,
    OrderProcess,
    OrderService,
    OrderState,
    RequestContext,
} from '@vendure/core';

import { mixedFulfillmentHandler } from './mixed-fulfillment.handler';

let orderService: OrderService;
let appInjector: Injector;

/**
 * Automatically fulfills service order lines (meetings, courses, digital downloads)
 * when payment is settled, so customers receive their access links immediately.
 *
 * Register this process in `config.orderOptions.process` via the plugin's
 * `configuration` hook.
 */
export const autoServiceOrderProcess: OrderProcess<OrderState> = {
    init(injector: Injector) {
        orderService = injector.get(OrderService);
        appInjector = injector; // Store injector to get Logger lazily (not available in init())
    },
    async onTransitionEnd(
        fromState: OrderState,
        toState: OrderState,
        data: { ctx: RequestContext; order: { code: string; lines: OrderLine[]; fulfillments: { state: string }[] } },
    ) {
        // Trigger only on the final payment state (PaymentSettled).
        // This avoids double-fulfillment if both Authorization and Settlement fire.
        if (fromState === 'PaymentAuthorized' && toState === 'PaymentSettled') {
            // Idempotency guard: skip if the order already has a non-cancelled fulfillment
            const alreadyFulfilled = data.order.fulfillments.some(
                f => f.state !== 'Cancelled',
            );
            if (alreadyFulfilled) {
                return;
            }

            const serviceLines = data.order.lines.filter(
                (line: OrderLine) => {
                    const type =
                        (line.productVariant?.customFields as Record<string, unknown>)
                            ?.fulfillmentType;
                    return type && type !== 'physical';
                },
            );

            // Auto-fulfill service lines
            if (serviceLines.length > 0) {
                try {
                    await orderService.createFulfillment(data.ctx, {
                        lines: serviceLines.map((l: OrderLine) => ({
                            orderLineId: l.id,
                            quantity: l.quantity,
                        })),
                        handler: { code: mixedFulfillmentHandler.code, arguments: [] },
                    });
                } catch (e: any) {
                    // Handle error (e.g., BigBlueButton API down) without breaking the order flow.
                    // Logger is obtained lazily here because it is not available during init().
                    const logger = appInjector.get(Logger);
                    logger.error(
                        `Auto-fulfillment failed for order ${data.order.code}: ${e.message}`,
                        'AutoFulfillment',
                    );
                }
            }
        }
    },
};
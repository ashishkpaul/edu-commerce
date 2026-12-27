import { createTestEnvironment } from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkoutUpToPayment, pay, readOrder, resetCart } from '../../../../test-harness/checkout-helpers';
import { observe } from '../../../../test-harness/e2e-report';
import { createMarketplaceE2eConfig, currentIdStrategy } from '../../../../test-harness/marketplace-e2e-config';
import { buildMarketplaceFixture, INITIAL_DATA, MarketplaceFixture } from '../../../../test-harness/marketplace-fixture';
import { stockOf } from '../../../../test-harness/stock-helpers';

/**
 * Baseline for owner decision D3 (STOCK-INTEGRITY-DESIGN section 3): what cancelling the aggregate Order does to
 * stock today, with the current (aggregate-allocation) wiring. The Option A counterpart is OA5 in
 * stock-option-a-proof.e2e.spec.ts. Observation only; tests only.
 */
describe(`B2.9 aggregate cancellation baseline [ids=${currentIdStrategy()}]`, () => {
    const config = createMarketplaceE2eConfig({}, 3063);
    const { server } = createTestEnvironment(config);
    let fx: MarketplaceFixture;

    beforeAll(async () => {
        await server.init({ initialData: INITIAL_DATA, customerCount: 0 });
        fx = await buildMarketplaceFixture(config, server, { readiness: 'defer' });
    }, 240_000);
    afterAll(async () => {
        await server.destroy();
    });

    it('B2.9 cancelling the aggregate Order after payment: stock and seller Order states (OBSERVATION)', async () => {
        await resetCart(fx.buyers.b1.shop);
        const start = await stockOf(fx, 'A-PHYS-1');
        const { stoppedAt } = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [{ sku: 'A-PHYS-1', quantity: 1 }]);
        expect(stoppedAt).toBeUndefined();
        const paid = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        const afterPay = await stockOf(fx, 'A-PHYS-1');
        const cancel = await fx.superAdmin.query(
            gql`
                mutation ($input: CancelOrderInput!) {
                    cancelOrder(input: $input) { __typename ... on Order { id state } ... on ErrorResult { errorCode message } }
                }
            `,
            { input: { orderId: paid.id, cancelShipping: false, reason: 'e2e B2.9' } },
        );
        const afterCancel = await stockOf(fx, 'A-PHYS-1');
        const agg = await readOrder(fx.superAdmin, paid.id);
        observe('B2.9', {
            cancel: cancel.cancelOrder.__typename === 'Order' ? { state: cancel.cancelOrder.state } : cancel.cancelOrder,
            allocatedStart: start.stockAllocated,
            allocatedAfterPay: afterPay.stockAllocated,
            allocatedAfterCancel: afterCancel.stockAllocated,
            movementsSincePay: afterCancel.movements.slice(afterPay.movements.length),
            aggregateState: agg.state,
            sellerOrderStates: agg.sellerOrders.map((o: any) => o.state),
        });
        expect(afterPay.stockAllocated).toBe(start.stockAllocated + 1);
    });
});

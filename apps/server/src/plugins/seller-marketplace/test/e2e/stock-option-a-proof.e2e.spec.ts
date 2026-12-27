import { createTestEnvironment } from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
    activeOrder,
    checkoutUpToPayment,
    pay,
    readOrder,
    resetCart,
} from '../../../../test-harness/checkout-helpers';
import { newClient } from '../../../../test-harness/e2e-clients';
import { clearRecordedEvents, EventRecorderPlugin, recordedEvents } from '../../../../test-harness/event-recorder.plugin';
import { finding, internalId, observe } from '../../../../test-harness/e2e-report';
import { FailureInjectionPlugin, injector } from '../../../../test-harness/failure-injection.plugin';
import { createMarketplaceE2eConfig, currentIdStrategy } from '../../../../test-harness/marketplace-e2e-config';
import {
    BUYER_PASSWORD,
    buildMarketplaceFixture,
    INITIAL_DATA,
    MarketplaceFixture,
} from '../../../../test-harness/marketplace-fixture';
import { OptionAProofPlugin } from '../../../../test-harness/option-a-proof.plugin';
import { addManualFulfilment, readOrderAs, stockOf, stockOfAll, transitionFulfilment } from '../../../../test-harness/stock-helpers';

/**
 * OA: test-only proof of Option A (docs/architecture/STOCK-INTEGRITY-DESIGN.md section 5). The wiring lives in
 * test-harness/option-a-proof.plugin.ts; no application code or configuration changes. Each test restates a
 * B2 case in its expected form. Plugin order matters: marketplace, then Option A, then the failure injector.
 */
describe(`OA Option A stock proof [ids=${currentIdStrategy()}]`, () => {
    const config = createMarketplaceE2eConfig({}, 3062, [EventRecorderPlugin, OptionAProofPlugin, FailureInjectionPlugin]);
    const { server } = createTestEnvironment(config);
    let fx: MarketplaceFixture;

    beforeAll(async () => {
        await server.init({ initialData: INITIAL_DATA, customerCount: 0 });
        fx = await buildMarketplaceFixture(config, server, { readiness: 'defer' });
    }, 240_000);
    afterAll(async () => {
        await server.destroy();
    });
    beforeEach(async () => {
        injector.disarm();
        await resetCart(fx.buyers.b1.shop);
        await resetCart(fx.buyers.b2.shop);
    });

    const sellerOrderFor = (aggregate: any, key: 'A' | 'B') =>
        aggregate.sellerOrders.find((o: any) => o.channels.some((c: any) => c.code === fx.sellers[key].channelCode));

    async function payLines(lines: Array<{ sku: string; quantity: number }>) {
        const { stoppedAt } = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', lines);
        expect(stoppedAt).toBeUndefined();
        const paid = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        expect(paid.__typename).toBe('Order');
        return readOrder(fx.superAdmin, paid.id);
    }

    it('OA1 allocation happens once per purchased unit (placement on the seller lines is proved by OA2 and OA3)', async () => {
        const before = await stockOfAll(fx, ['A-PHYS-1', 'B-PHYS-1']);
        const aggregate = await payLines([
            { sku: 'A-PHYS-1', quantity: 1 },
            { sku: 'B-PHYS-1', quantity: 2 },
        ]);
        expect(aggregate.sellerOrders).toHaveLength(2);
        const after = await stockOfAll(fx, ['A-PHYS-1', 'B-PHYS-1']);
        const added = (sku: string) => after[sku].movements.slice(before[sku].movements.length);
        observe('OA1', { A: added('A-PHYS-1'), B: added('B-PHYS-1') });
        expect(added('A-PHYS-1')).toEqual(['ALLOCATION:1']);
        expect(added('B-PHYS-1')).toEqual(['ALLOCATION:2']);
        expect(after['A-PHYS-1'].stockAllocated - before['A-PHYS-1'].stockAllocated).toBe(1);
        expect(after['B-PHYS-1'].stockAllocated - before['B-PHYS-1'].stockAllocated).toBe(2);
        expect(after['A-PHYS-1'].stockOnHand).toBe(before['A-PHYS-1'].stockOnHand);
    });

    it('OA2 (B2.3 in its expected form) fulfilling creates a Sale; cancelling the Fulfillment restores the allocation', async () => {
        const start = await stockOf(fx, 'A-PHYS-1');
        const aggregate = await payLines([{ sku: 'A-PHYS-1', quantity: 2 }]);
        const sellerOrder = sellerOrderFor(aggregate, 'A');
        const afterPay = await stockOf(fx, 'A-PHYS-1');
        const lines = (await readOrderAs(fx.sellers.A.admin, sellerOrder.id)).lines;

        const fulfilment = await addManualFulfilment(fx.sellers.A.admin, [{ orderLineId: lines[0].id, quantity: 2 }]);
        expect(fulfilment.__typename).toBe('Fulfillment');
        const afterFulfil = await stockOf(fx, 'A-PHYS-1');
        const cancelled = await transitionFulfilment(fx.sellers.A.admin, fulfilment.id, 'Cancelled');
        expect(cancelled.state).toBe('Cancelled');
        const afterCancel = await stockOf(fx, 'A-PHYS-1');

        const since = (s: { movements: string[] }) => s.movements.slice(start.movements.length);
        observe('OA2', {
            afterPay: { onHand: afterPay.stockOnHand, allocated: afterPay.stockAllocated, movements: since(afterPay) },
            afterFulfil: { onHand: afterFulfil.stockOnHand, allocated: afterFulfil.stockAllocated, movements: since(afterFulfil) },
            afterCancel: { onHand: afterCancel.stockOnHand, allocated: afterCancel.stockAllocated, movements: since(afterCancel) },
        });
        expect(since(afterPay)).toEqual(['ALLOCATION:2']);
        expect(afterPay.stockAllocated).toBe(start.stockAllocated + 2);
        // Fulfilment: a Sale lowers both on-hand and allocated by the quantity.
        expect(since(afterFulfil)).toEqual(['ALLOCATION:2', 'SALE:-2']);
        expect(afterFulfil.stockOnHand).toBe(start.stockOnHand - 2);
        expect(afterFulfil.stockAllocated).toBe(start.stockAllocated);
        // Cancelling the Fulfillment: Cancellation puts the units back on hand and a new Allocation re-allocates them.
        expect(since(afterCancel)).toEqual(['ALLOCATION:2', 'SALE:-2', 'CANCELLATION:2', 'ALLOCATION:2']);
        expect(afterCancel.stockOnHand).toBe(start.stockOnHand);
        expect(afterCancel.stockAllocated).toBe(start.stockAllocated + 2);
    });

    it('OA3 (B2.4 in its expected form) cancelling a seller Order line before fulfilment releases the allocation', async () => {
        const start = await stockOf(fx, 'A-PHYS-1');
        const aggregate = await payLines([{ sku: 'A-PHYS-1', quantity: 1 }]);
        const sellerOrder = sellerOrderFor(aggregate, 'A');
        const afterPay = await stockOf(fx, 'A-PHYS-1');
        expect(afterPay.stockAllocated).toBe(start.stockAllocated + 1);
        const lines = (await readOrderAs(fx.sellers.A.admin, sellerOrder.id)).lines;
        const cancel = await fx.sellers.A.admin.query(
            gql`
                mutation ($input: CancelOrderInput!) {
                    cancelOrder(input: $input) { __typename ... on Order { id state } ... on ErrorResult { errorCode message } }
                }
            `,
            { input: { orderId: sellerOrder.id, lines: [{ orderLineId: lines[0].id, quantity: 1 }], reason: 'e2e OA3' } },
        );
        const afterCancel = await stockOf(fx, 'A-PHYS-1');
        observe('OA3', { cancel: cancel.cancelOrder, movementsSincePay: afterCancel.movements.slice(afterPay.movements.length), allocated: afterCancel.stockAllocated });
        expect(cancel.cancelOrder.__typename).toBe('Order');
        expect(afterCancel.movements.slice(afterPay.movements.length)).toEqual(['RELEASE:1']);
        expect(afterCancel.stockAllocated).toBe(start.stockAllocated);
        expect(afterCancel.stockOnHand).toBe(start.stockOnHand);
    });

    it('OA4 a single-seller order placed in a seller Channel (type Regular, not split) is allocated exactly once', async () => {
        const adminOnSellerChannel = newClient(config, 'admin', fx.sellers.A.channelToken);
        await adminOnSellerChannel.asSuperAdmin();
        await adminOnSellerChannel.query(
            gql`mutation($input: CreatePaymentMethodInput!){ createPaymentMethod(input:$input){ id code } }`,
            {
                input: {
                    code: 'e2e-seller-a-dummy-oa',
                    enabled: true,
                    handler: { code: 'dummy-payment-handler', arguments: [{ name: 'automaticSettle', value: 'true' }] },
                    translations: [{ languageCode: 'en', name: 'Seller A dummy OA', description: '' }],
                },
            },
        );
        const shop = newClient(config, 'shop', fx.sellers.A.channelToken);
        await shop.asUserWithCredentials(fx.buyers.b1.email, BUYER_PASSWORD);
        shop.setChannelToken(fx.sellers.A.channelToken);
        const start = await stockOf(fx, 'A-PHYS-1');
        const { stoppedAt, steps } = await checkoutUpToPayment({ ...fx } as MarketplaceFixture, { ...fx.buyers.b1, shop }, 'b1', [{ sku: 'A-PHYS-1', quantity: 1 }]);
        observe('OA4', { stoppedAt: stoppedAt ?? null, arrangingError: steps.arranging?.transitionError ?? steps.arranging?.message });
        expect(stoppedAt).toBeUndefined();
        const paid = await pay(shop, 'e2e-seller-a-dummy-oa');
        expect(paid.__typename).toBe('Order');
        const after = await stockOf(fx, 'A-PHYS-1');
        observe('OA4', { orderType: paid.type, movements: after.movements.slice(start.movements.length), allocated: after.stockAllocated });
        expect(after.movements.slice(start.movements.length)).toEqual(['ALLOCATION:1']);
        expect(after.stockAllocated).toBe(start.stockAllocated + 1);
        await resetCart(shop);
    });

    it('OA5 cancelling the aggregate Order (OBSERVATION: the consequence the design lists as open)', async () => {
        const start = await stockOf(fx, 'A-PHYS-1');
        const aggregate = await payLines([{ sku: 'A-PHYS-1', quantity: 1 }]);
        const afterPay = await stockOf(fx, 'A-PHYS-1');
        const cancel = await fx.superAdmin.query(
            gql`
                mutation ($input: CancelOrderInput!) {
                    cancelOrder(input: $input) { __typename ... on Order { id state } ... on ErrorResult { errorCode message } }
                }
            `,
            { input: { orderId: aggregate.id, cancelShipping: false, reason: 'e2e OA5' } },
        );
        const afterCancel = await stockOf(fx, 'A-PHYS-1');
        const aggAfter = await readOrder(fx.superAdmin, aggregate.id);
        observe('OA5', {
            cancel: cancel.cancelOrder.__typename === 'Order' ? { state: cancel.cancelOrder.state } : cancel.cancelOrder,
            allocatedStart: start.stockAllocated,
            allocatedAfterPay: afterPay.stockAllocated,
            allocatedAfterCancel: afterCancel.stockAllocated,
            movementsSincePay: afterCancel.movements.slice(afterPay.movements.length),
            aggregateState: aggAfter.state,
            sellerOrderStates: aggAfter.sellerOrders.map((o: any) => o.state),
        });
        // The outcome is recorded, not judged: it decides policy D3.
        finding('OA5', {
            summary: 'Outcome of cancelling the aggregate Order under Option A is recorded in the observation line; it feeds owner decision D3.',
            status: 'open: aggregate-cancel policy needs owner decision',
        });
        expect(afterCancel.stockAllocated).toBeLessThanOrEqual(afterPay.stockAllocated);
    });

    it('OA6 an injected failure after the allocation rolls everything back (no allocation, no seller Orders)', async () => {
        const start = await stockOf(fx, 'A-PHYS-1');
        const { stoppedAt } = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [{ sku: 'A-PHYS-1', quantity: 1 }]);
        expect(stoppedAt).toBeUndefined();
        injector.arm('afterSplit');
        const failed = await pay(fx.buyers.b1.shop, fx.paymentMethodCode).catch((e: any) => ({ __typename: 'Thrown', message: String(e?.message ?? e) }));
        injector.disarm();
        const during = await stockOf(fx, 'A-PHYS-1');
        const current = await activeOrder(fx.buyers.b1.shop);
        const agg = await readOrder(fx.superAdmin, current.id);
        observe('OA6', { failed: failed.__typename, fired: [...injector.fired], stockChanged: JSON.stringify(during) !== JSON.stringify(start), state: agg.state, sellerOrders: agg.sellerOrders.length });
        expect(injector.fired).toEqual(['afterSplit']);
        expect(during).toEqual(start);
        expect(agg.state).toBe('ArrangingPayment');
        expect(agg.sellerOrders).toHaveLength(0);
        const retry = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        expect(retry.state).toBe('PaymentSettled');
        expect((await stockOf(fx, 'A-PHYS-1')).stockAllocated).toBe(start.stockAllocated + 1);
    });

    it('OA7 oversell: the second payment still raises StockShortfallEvent, now on the seller Order', async () => {
        const start = await stockOf(fx, 'A-PHYS-2');
        const one = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [{ sku: 'A-PHYS-2', quantity: 2 }]);
        const two = await checkoutUpToPayment(fx, fx.buyers.b2, 'b2', [{ sku: 'A-PHYS-2', quantity: 2 }]);
        expect(one.stoppedAt).toBeUndefined();
        expect(two.stoppedAt).toBeUndefined();
        clearRecordedEvents();
        const first = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        const second = await pay(fx.buyers.b2.shop, fx.paymentMethodCode);
        await new Promise(resolve => setTimeout(resolve, 500));
        const end = await stockOf(fx, 'A-PHYS-2');
        const shortfalls = recordedEvents.filter(e => e.name === 'StockShortfallEvent' && e.source === 'delivered-after-commit');
        const secondAgg = await readOrder(fx.superAdmin, second.id);
        const secondSellerIds = secondAgg.sellerOrders.map((o: any) => String(o.id));
        observe('OA7', { first: first.state, second: second.state, shortfalls: shortfalls.map(e => e.detail), secondSellerIds, allocatedStart: start.stockAllocated, allocatedEnd: end.stockAllocated, onHandEnd: end.stockOnHand });
        expect(first.state).toBe('PaymentSettled');
        expect(second.state).toBe('PaymentSettled');
        expect(shortfalls).toHaveLength(1);
        const detail = shortfalls[0].detail as { orderId: string };
        expect(secondSellerIds.map(internalId)).toContain(Number(detail.orderId));
        expect(end.stockAllocated).toBeLessThanOrEqual(end.stockOnHand);
    });
});

import { createTestEnvironment } from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
    activeOrder,
    addItem,
    checkoutUpToPayment,
    eligibleShippingMethods,
    pay,
    readOrder,
    resetCart,
    setShippingAddress,
    setShippingMethods,
    transitionOrder,
    variantId,
} from '../../../../test-harness/checkout-helpers';
import { clearRecordedEvents, EventRecorderPlugin, recordedEvents } from '../../../../test-harness/event-recorder.plugin';
import { finding, observe } from '../../../../test-harness/e2e-report';
import { createMarketplaceE2eConfig, currentIdStrategy } from '../../../../test-harness/marketplace-e2e-config';
import {
    buildMarketplaceFixture,
    INITIAL_DATA,
    MarketplaceFixture,
    readSellerFields,
    setPaymentReadiness,
} from '../../../../test-harness/marketplace-fixture';
import { addManualFulfilment, readOrderAs, stockOf, stockOfAll, transitionFulfilment } from '../../../../test-harness/stock-helpers';

/**
 * B2: stock movements and rollback. Plan: docs/testing/PR-B-BASELINE-TEST-PLAN.md section 5.
 * B2.8.1 to B2.8.3 (injected failures) are not in this file yet: they wait for review of B2.8.0.
 */
describe(`B2 stock and rollback [ids=${currentIdStrategy()}]`, () => {
    const config = createMarketplaceE2eConfig({}, 3050, [EventRecorderPlugin]);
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
        await resetCart(fx.buyers.b1.shop);
        await resetCart(fx.buyers.b2.shop);
    });

    const sellerOrderFor = (aggregate: any, key: 'A' | 'B') =>
        aggregate.sellerOrders.find((o: any) => o.channels.some((c: any) => c.code === fx.sellers[key].channelCode));

    async function payMixed(lines: Array<{ sku: string; quantity: number }>) {
        const { stoppedAt } = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', lines);
        expect(stoppedAt).toBeUndefined();
        const paid = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        expect(paid.__typename).toBe('Order');
        return readOrder(fx.superAdmin, paid.id);
    }

    it('B2.1 allocation happens on payment: allocated rises, on-hand does not', async () => {
        const before = await stockOf(fx, 'A-PHYS-1');
        await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [{ sku: 'A-PHYS-1', quantity: 2 }]);
        const atArranging = await stockOf(fx, 'A-PHYS-1');
        expect(atArranging.stockAllocated).toBe(before.stockAllocated);
        const paid = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        expect(paid.state).toBe('PaymentSettled');
        const after = await stockOf(fx, 'A-PHYS-1');
        expect(after.stockAllocated).toBe(before.stockAllocated + 2);
        expect(after.stockOnHand).toBe(before.stockOnHand);
        expect(after.movements.slice(before.movements.length)).toEqual(['ALLOCATION:2']);
        observe('B2.1', { before, atArranging, after });
    });

    it('B2.2 no double allocation after the split (one Allocation per purchased line, none for seller Orders)', async () => {
        const before = await stockOfAll(fx, ['A-PHYS-1', 'B-PHYS-1']);
        const aggregate = await payMixed([
            { sku: 'A-PHYS-1', quantity: 1 },
            { sku: 'B-PHYS-1', quantity: 2 },
        ]);
        expect(aggregate.sellerOrders).toHaveLength(2);
        const after = await stockOfAll(fx, ['A-PHYS-1', 'B-PHYS-1']);
        expect(after['A-PHYS-1'].stockAllocated - before['A-PHYS-1'].stockAllocated).toBe(1);
        expect(after['B-PHYS-1'].stockAllocated - before['B-PHYS-1'].stockAllocated).toBe(2);
        expect(after['A-PHYS-1'].movements.slice(before['A-PHYS-1'].movements.length)).toEqual(['ALLOCATION:1']);
        expect(after['B-PHYS-1'].movements.slice(before['B-PHYS-1'].movements.length)).toEqual(['ALLOCATION:2']);
        expect(after['A-PHYS-1'].stockOnHand).toBe(before['A-PHYS-1'].stockOnHand);
    });

    it('B2.3 stock movements over a fulfilment lifecycle: asserts what is observed and records the difference from the source reading', async () => {
        const start = await stockOf(fx, 'A-PHYS-1');
        const aggregate = await payMixed([{ sku: 'A-PHYS-1', quantity: 2 }]);
        const sellerOrder = sellerOrderFor(aggregate, 'A');
        const afterPay = await stockOf(fx, 'A-PHYS-1');
        const lines = (await readOrderAs(fx.sellers.A.admin, sellerOrder.id)).lines;

        const fulfilment = await addManualFulfilment(fx.sellers.A.admin, [{ orderLineId: lines[0].id, quantity: 2 }]);
        expect(fulfilment.__typename).toBe('Fulfillment');
        expect(fulfilment.state).toBe('Pending'); // Created -> Pending ran automatically
        const afterFulfil = await stockOf(fx, 'A-PHYS-1');

        const cancelled = await transitionFulfilment(fx.sellers.A.admin, fulfilment.id, 'Cancelled');
        expect(cancelled.__typename).toBe('Fulfillment');
        expect(cancelled.state).toBe('Cancelled');
        const afterCancel = await stockOf(fx, 'A-PHYS-1');

        const since = (s: { movements: string[] }) => s.movements.slice(start.movements.length);
        observe('B2.3', {
            start: { onHand: start.stockOnHand, allocated: start.stockAllocated },
            afterPay: { onHand: afterPay.stockOnHand, allocated: afterPay.stockAllocated, movements: since(afterPay) },
            afterFulfil: { onHand: afterFulfil.stockOnHand, allocated: afterFulfil.stockAllocated, movements: since(afterFulfil) },
            afterCancel: { onHand: afterCancel.stockOnHand, allocated: afterCancel.stockAllocated, movements: since(afterCancel) },
        });

        // Observed baseline (pinned). The plan's source reading expected, after fulfilment, a SALE:-2 with
        // on-hand lowered by 2 and allocated lowered by 2, and on cancellation a CANCELLATION and an ALLOCATION.
        expect(since(afterPay)).toEqual(['ALLOCATION:2']);
        expect(afterFulfil.stockOnHand).toBe(start.stockOnHand);
        expect(afterFulfil.stockAllocated).toBe(start.stockAllocated + 2);
        expect(since(afterFulfil)).toEqual(['ALLOCATION:2']); // no SALE
        expect(since(afterCancel)).toEqual(['ALLOCATION:2', 'ALLOCATION:2']); // no CANCELLATION, a second ALLOCATION
        expect(afterCancel.stockAllocated).toBe(start.stockAllocated + 4);
        expect(afterCancel.stockOnHand).toBe(start.stockOnHand);
        finding('B2.3', {
            summary:
                'Fulfilling a seller Order line creates no Sale and leaves stockOnHand/stockAllocated unchanged; cancelling that Fulfillment adds a second Allocation (allocated double-counted).',
            sourceReading: 'MultiChannelStockLocationStrategy.forSale/forCancellation locate stock from Allocation rows of the same OrderLine; the Allocation was created for the aggregate Order line, the Fulfillment is on the seller Order line.',
            planExpected: 'Sale on Created->Pending lowering onHand and allocated; Cancellation plus Allocation on cancel.',
            status: 'open: not fixed in PR B (tests only); needs owner decision',
        });
    });

    it('B2.4 cancelling a seller Order line before fulfilment: observed effect on allocated stock', async () => {
        const start = await stockOf(fx, 'A-PHYS-1');
        const aggregate = await payMixed([{ sku: 'A-PHYS-1', quantity: 1 }]);
        const sellerOrder = sellerOrderFor(aggregate, 'A');
        const afterPay = await stockOf(fx, 'A-PHYS-1');
        expect(afterPay.stockAllocated).toBe(start.stockAllocated + 1);
        const lines = (await readOrderAs(fx.sellers.A.admin, sellerOrder.id)).lines;
        const cancel = await fx.sellers.A.admin.query(
            gql`
                mutation ($input: CancelOrderInput!) {
                    cancelOrder(input: $input) {
                        __typename
                        ... on Order { id state }
                        ... on ErrorResult { errorCode message }
                    }
                }
            `,
            { input: { orderId: sellerOrder.id, lines: [{ orderLineId: lines[0].id, quantity: 1 }], reason: 'e2e B2.4' } },
        );
        const afterCancel = await stockOf(fx, 'A-PHYS-1');
        const sellerAfter = await readOrderAs(fx.sellers.A.admin, sellerOrder.id);
        const aggAfter = await readOrder(fx.superAdmin, aggregate.id);
        observe('B2.4', {
            cancel: cancel.cancelOrder,
            allocatedBefore: start.stockAllocated,
            allocatedAfterPay: afterPay.stockAllocated,
            allocatedAfterCancel: afterCancel.stockAllocated,
            onHandAfterCancel: afterCancel.stockOnHand,
            movementsSincePay: afterCancel.movements.slice(afterPay.movements.length),
            sellerOrderState: sellerAfter.state,
            aggregateState: aggAfter.state,
            sellerOrderStatesOnAggregate: aggAfter.sellerOrders.map((o: any) => o.state),
        });
        // Observed baseline (pinned): the seller Order is cancelled, but no Release or Cancellation is created,
        // allocated stock is not returned, and the aggregate Order stays PaymentSettled.
        expect(cancel.cancelOrder.__typename).toBe('Order');
        expect(sellerAfter.state).toBe('Cancelled');
        expect(afterCancel.stockAllocated).toBe(afterPay.stockAllocated);
        expect(afterCancel.stockOnHand).toBe(afterPay.stockOnHand);
        expect(afterCancel.movements.slice(afterPay.movements.length)).toEqual([]);
        expect(aggAfter.state).toBe('PaymentSettled');
        finding('B2.4', {
            summary: 'Cancelling a seller Order line before fulfilment does not release the allocated stock and does not change the aggregate Order.',
            planExpected: 'allocated returns to its previous value',
            sourceReading: 'forRelease locates stock from Allocation rows of the same OrderLine (aggregate line), the cancelled line is the seller Order line.',
            status: 'open: not fixed in PR B (tests only); needs owner decision',
        });
    });

    it('B2.5 oversell: adding more than is on hand is refused and leaves the cart and stock unchanged', async () => {
        const start = await stockOf(fx, 'A-PHYS-2');
        expect(start.stockOnHand - start.stockAllocated).toBe(2);
        const res = await addItem(fx.buyers.b1.shop, variantId(fx, 'A-PHYS-2'), 3);
        observe('B2.5', { typename: res.__typename, quantityAvailable: res.quantityAvailable, cartLines: res.order?.lines?.length ?? null });
        expect(res.__typename).toBe('InsufficientStockError');
        expect(res.quantityAvailable).toBe(2);
        const cart = await activeOrder(fx.buyers.b1.shop);
        expect((cart?.lines ?? []).reduce((n: number, l: any) => n + l.quantity, 0)).toBeLessThanOrEqual(2);
        expect(await stockOf(fx, 'A-PHYS-2')).toEqual(start);
    });

    it('B2.5b two buyers hold the last units: the second payment (OBSERVATION: where it is refused)', async () => {
        const start = await stockOf(fx, 'A-PHYS-2');
        const one = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [{ sku: 'A-PHYS-2', quantity: 2 }]);
        const two = await checkoutUpToPayment(fx, fx.buyers.b2, 'b2', [{ sku: 'A-PHYS-2', quantity: 2 }]);
        clearRecordedEvents();
        const first = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        const second = two.stoppedAt ? undefined : await pay(fx.buyers.b2.shop, fx.paymentMethodCode);
        const end = await stockOf(fx, 'A-PHYS-2');
        await new Promise(resolve => setTimeout(resolve, 500));
        const shortfalls = recordedEvents.filter(e => e.name === 'StockShortfallEvent' && e.source === 'delivered-after-commit');
        observe('B2.5b-shortfall', { StockShortfallEventsDelivered: shortfalls.map(e => e.detail) });
        observe('B2.5b', {
            firstStoppedAt: one.stoppedAt ?? null,
            secondStoppedAt: two.stoppedAt ?? null,
            secondArranging: two.steps.arranging?.transitionError ?? two.steps.arranging?.state,
            first: first.state,
            second: second ? { typename: second.__typename, state: second.state, message: second.message ?? second.paymentErrorMessage } : null,
            allocatedStart: start.stockAllocated,
            allocatedEnd: end.stockAllocated,
            onHandEnd: end.stockOnHand,
        });
        expect(first.state).toBe('PaymentSettled');
        if (second && second.state === 'PaymentSettled') {
            finding('B2.5b', {
                summary: 'Two carts each holding the last 2 units both reached PaymentSettled; stock was allocated for only one of them.',
                unitsSold: 4,
                unitsOnHand: end.stockOnHand,
                allocatedEnd: end.stockAllocated,
                status: 'open: Vendure core does not re-check stock at payment; no marketplace guard does either. Needs owner decision.',
            });
        }
        if (second && second.state === 'PaymentSettled') {
            // Vendure 3.9 core reports the shortfall through StockShortfallEvent (it neither refunds nor cancels).
            expect(shortfalls).toHaveLength(1);
        }
        // Hard assertion: stock is never allocated beyond what was on hand.
        expect(end.stockAllocated).toBeLessThanOrEqual(end.stockOnHand);
    });

    it('B2.6 a declined payment leaves no residue; the same order can then be paid', async () => {
        const start = await stockOf(fx, 'A-PHYS-1');
        const { stoppedAt } = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [{ sku: 'A-PHYS-1', quantity: 1 }]);
        expect(stoppedAt).toBeUndefined();
        const declined = await pay(fx.buyers.b1.shop, fx.paymentMethodCode, { shouldDecline: true });
        expect(declined.__typename).toBe('PaymentDeclinedError');
        const current = await activeOrder(fx.buyers.b1.shop);
        expect(current.state).toBe('ArrangingPayment');
        expect(await stockOf(fx, 'A-PHYS-1')).toEqual(start);
        const agg = await readOrder(fx.superAdmin, current.id);
        expect(agg.sellerOrders).toHaveLength(0);
        observe('B2.6', { payments: agg.payments, state: agg.state });
        expect(agg.payments.every((p: any) => p.state !== 'Settled')).toBe(true);

        const retry = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        expect(retry.state).toBe('PaymentSettled');
        expect((await stockOf(fx, 'A-PHYS-1')).stockAllocated).toBe(start.stockAllocated + 1);
    });

    it('B2.6b an errored payment (shouldError) also leaves no residue', async () => {
        const start = await stockOf(fx, 'A-PHYS-1');
        await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [{ sku: 'A-PHYS-1', quantity: 1 }]);
        const failed = await pay(fx.buyers.b1.shop, fx.paymentMethodCode, { shouldError: true });
        observe('B2.6b', { typename: failed.__typename, message: failed.paymentErrorMessage ?? failed.message });
        expect(['PaymentFailedError', 'PaymentDeclinedError']).toContain(failed.__typename);
        const current = await activeOrder(fx.buyers.b1.shop);
        expect(current.state).toBe('ArrangingPayment');
        expect(await stockOf(fx, 'A-PHYS-1')).toEqual(start);
        expect((await readOrder(fx.superAdmin, current.id)).sellerOrders).toHaveLength(0);
    });

    it('B2.7 refused transitions leave no residue (shipping method missing; readiness revoked after add)', async () => {
        const historyOf = async (orderId: string) => {
            const r = await fx.superAdmin.query(
                gql`query ($id: ID!) { order(id: $id) { history(options: { take: 100 }) { items { type data } } } }`,
                { id: orderId },
            );
            return r.order.history.items.map((h: { type: string; data?: { to?: string } }) => `${h.type}:${h.data?.to ?? ''}`);
        };

        // a) no shipping method (refused by Vendure core)
        const startA = await stockOf(fx, 'A-PHYS-1');
        await addItem(fx.buyers.b1.shop, variantId(fx, 'A-PHYS-1'), 1);
        await setShippingAddress(fx.buyers.b1.shop, 'b1');
        const cartA = await activeOrder(fx.buyers.b1.shop);
        const historyBeforeA = await historyOf(cartA.id);
        const refusedA = await transitionOrder(fx.buyers.b1.shop, 'ArrangingPayment');
        expect(refusedA.__typename).toBe('OrderStateTransitionError');
        expect((await activeOrder(fx.buyers.b1.shop)).state).toBe('AddingItems');
        expect(await stockOf(fx, 'A-PHYS-1')).toEqual(startA);
        expect((await readOrder(fx.superAdmin, cartA.id)).sellerOrders).toHaveLength(0);
        // The cart may be an order that was used before; the refusal must add no history entry.
        expect(await historyOf(cartA.id)).toEqual(historyBeforeA);
        await resetCart(fx.buyers.b1.shop);

        // b) readiness revoked after the line was added (refused by the marketplace payment guard)
        await setPaymentReadiness(fx.superAdmin, fx.sellers.U, true);
        try {
            const startU = await stockOf(fx, 'U-SVC-1');
            expect((await addItem(fx.buyers.b1.shop, variantId(fx, 'U-SVC-1'), 1)).__typename).toBe('Order');
            await setShippingAddress(fx.buyers.b1.shop, 'b1');
            const eligible = await eligibleShippingMethods(fx.buyers.b1.shop);
            await setShippingMethods(fx.buyers.b1.shop, eligible.map(m => m.id));
            const cartB = await activeOrder(fx.buyers.b1.shop);
            await setPaymentReadiness(fx.superAdmin, fx.sellers.U, false);
            const historyBeforeB = await historyOf(cartB.id);
            const refusedB = await transitionOrder(fx.buyers.b1.shop, 'ArrangingPayment');
            expect(refusedB.transitionError).toBe('Seller readiness does not allow prepaid payment transition.');
            expect((await activeOrder(fx.buyers.b1.shop)).state).toBe('AddingItems');
            expect(await stockOf(fx, 'U-SVC-1')).toEqual(startU);
            expect((await readOrder(fx.superAdmin, cartB.id)).sellerOrders).toHaveLength(0);
            expect(await historyOf(cartB.id)).toEqual(historyBeforeB);
        } finally {
            await resetCart(fx.buyers.b1.shop);
            if ((await readSellerFields(fx.superAdmin, fx.sellers.U.sellerId)).testIntegrationVerified !== false) {
                await setPaymentReadiness(fx.superAdmin, fx.sellers.U, false);
            }
        }
    });

    it('B2.8.0 transaction-boundary discovery on a successful mixed-seller payment (no failure injected; OBSERVATION)', async () => {
        const { stoppedAt } = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [
            { sku: 'A-PHYS-1', quantity: 1 },
            { sku: 'B-PHYS-1', quantity: 1 },
        ]);
        expect(stoppedAt).toBeUndefined();
        clearRecordedEvents();
        const paid = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        expect(paid.state).toBe('PaymentSettled');
        await new Promise(resolve => setTimeout(resolve, 500)); // let the event bus deliver
        const sequence = recordedEvents.map(e => ({ seq: e.seq, ms: e.ms, source: e.source, name: e.name, tx: e.tx, ...e.detail }));
        observe('B2.8.0', { aggregateId: paid.id, sequence });
        // The reading this step confirms (B2.8.1 and B2.8.2 depend on it): everything the payment call writes or
        // publishes runs in ONE database transaction, in this order.
        const published = recordedEvents.filter(e => e.source !== 'delivered-after-commit');
        const txIds = new Set(published.map(e => e.tx));
        expect(txIds.size).toBe(1);
        expect([...txIds][0]).not.toBeNull();
        expect(recordedEvents.filter(e => e.source === 'delivered-after-commit').every(e => e.tx === null)).toBe(true);
        const at = (pred: (e: (typeof recordedEvents)[number]) => boolean) => recordedEvents.find(pred)!.seq;
        const placed = at(e => e.source === 'published' && e.name === 'OrderPlacedEvent');
        const firstSellerInsert = at(e => e.source === 'db-insert' && e.name === 'Order' && e.detail.type === 'Seller');
        const firstAllocation = at(e => e.source === 'db-insert' && e.name === 'Allocation');
        const stockEvent = at(e => e.source === 'published' && e.name === 'StockMovementEvent');
        expect(placed).toBeLessThan(firstSellerInsert);
        expect(firstSellerInsert).toBeLessThan(firstAllocation);
        expect(firstAllocation).toBeLessThan(stockEvent);
        expect(recordedEvents.filter(e => e.source === 'db-insert' && e.name === 'Order' && e.detail.type === 'Seller')).toHaveLength(2);
    });
});

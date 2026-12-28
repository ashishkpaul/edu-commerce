import { createTestEnvironment } from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkoutUpToPayment, pay, readOrder, resetCart } from '../../../../test-harness/checkout-helpers';
import { EventRecorderPlugin } from '../../../../test-harness/event-recorder.plugin';
import { observe } from '../../../../test-harness/e2e-report';
import { createMarketplaceE2eConfig, currentIdStrategy } from '../../../../test-harness/marketplace-e2e-config';
import { buildMarketplaceFixture, INITIAL_DATA, MarketplaceFixture } from '../../../../test-harness/marketplace-fixture';
import { D3_INJECTED_MESSAGE, d3Policy, OptionAD3PolicyPlugin } from '../../../../test-harness/option-a-d3-policy.plugin';
import { OptionAProofPlugin } from '../../../../test-harness/option-a-proof.plugin';
import { addManualFulfilment, readOrderAs, stockOf, transitionFulfilment } from '../../../../test-harness/stock-helpers';

/**
 * D3: test-only proof of the owner-approved aggregate-cancel policy under Option A (28 Dec 2026), on top of the
 * OA wiring (docs/architecture/STOCK-INTEGRITY-DESIGN.md sections 3 and 5). The policy lives in
 * test-harness/option-a-d3-policy.plugin.ts; no application code or configuration changes.
 *   Before fulfilment: the aggregate cancel cancels each cancellable seller Order and releases its allocations.
 *   After fulfilment has started: each seller Order is handled separately; completed lines keep their Sale.
 * No refund, payment or gateway operation is performed or asserted away: payments are only read to show they are
 * untouched. Plugin order: marketplace, Option A, then the D3 policy.
 */
describe(`D3 Option A aggregate-cancel policy proof [ids=${currentIdStrategy()}]`, () => {
    const config = createMarketplaceE2eConfig({}, 3063, [EventRecorderPlugin, OptionAProofPlugin, OptionAD3PolicyPlugin]);
    const { server } = createTestEnvironment(config);
    let fx: MarketplaceFixture;

    beforeAll(async () => {
        await server.init({ initialData: INITIAL_DATA, customerCount: 0 });
        fx = await buildMarketplaceFixture(config, server, { readiness: 'defer' });
    }, 240_000);
    afterAll(async () => {
        d3Policy.disable();
        await server.destroy();
    });
    beforeEach(async () => {
        d3Policy.disable();
        await resetCart(fx.buyers.b1.shop);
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

    const cancelAggregate = (id: string, reason: string) =>
        fx.superAdmin.query(
            gql`
                mutation ($input: CancelOrderInput!) {
                    cancelOrder(input: $input) { __typename ... on Order { id state } ... on ErrorResult { errorCode message } }
                }
            `,
            { input: { orderId: id, cancelShipping: false, reason } },
        );

    /** Payment states and refund count of the aggregate: read only, to show the policy never touches payments. */
    async function paymentsOf(id: string) {
        const res = await fx.superAdmin.query(
            gql`query ($id: ID!) { order(id: $id) { payments { state refunds { id } } } }`,
            { id },
        );
        return res.order.payments.map((p: any) => ({ state: p.state, refunds: p.refunds.length }));
    }

    const since = (s: { movements: string[] }, base: { movements: string[] }) => s.movements.slice(base.movements.length);

    it('D3.0 control, policy off: aggregate cancel leaves the seller Order live and the allocation held (the OA5 gap)', async () => {
        const start = await stockOf(fx, 'A-PHYS-1');
        const aggregate = await payLines([{ sku: 'A-PHYS-1', quantity: 1 }]);
        const afterPay = await stockOf(fx, 'A-PHYS-1');
        const cancel = await cancelAggregate(aggregate.id, 'e2e D3.0');
        const afterCancel = await stockOf(fx, 'A-PHYS-1');
        const after = await readOrder(fx.superAdmin, aggregate.id);
        observe('D3.0', { aggregate: after.state, sellerOrders: after.sellerOrders.map((o: any) => o.state), movements: since(afterCancel, afterPay) });
        expect(cancel.cancelOrder.state).toBe('Cancelled');
        expect(after.sellerOrders.map((o: any) => o.state)).toEqual(['PaymentSettled']);
        expect(since(afterCancel, afterPay)).toEqual([]);
        expect(afterCancel.stockAllocated).toBe(start.stockAllocated + 1);
        // Tidy up so later cases start from a known stock level: the seller cancels the line itself (OA3 form).
        const lines = (await readOrderAs(fx.sellers.A.admin, after.sellerOrders[0].id)).lines;
        await fx.sellers.A.admin.query(
            gql`mutation ($input: CancelOrderInput!) { cancelOrder(input: $input) { __typename } }`,
            { input: { orderId: after.sellerOrders[0].id, lines: [{ orderLineId: lines[0].id, quantity: 1 }], reason: 'e2e D3.0 tidy' } },
        );
        expect((await stockOf(fx, 'A-PHYS-1')).stockAllocated).toBe(start.stockAllocated);
    });

    it('D3.1 before fulfilment: aggregate cancel cancels both seller Orders and releases every allocation; payments untouched', async () => {
        d3Policy.enable();
        const start = { A: await stockOf(fx, 'A-PHYS-1'), B: await stockOf(fx, 'B-PHYS-1') };
        const aggregate = await payLines([
            { sku: 'A-PHYS-1', quantity: 1 },
            { sku: 'B-PHYS-1', quantity: 2 },
        ]);
        const afterPay = { A: await stockOf(fx, 'A-PHYS-1'), B: await stockOf(fx, 'B-PHYS-1') };
        expect(afterPay.A.stockAllocated).toBe(start.A.stockAllocated + 1);
        expect(afterPay.B.stockAllocated).toBe(start.B.stockAllocated + 2);
        const paymentsBefore = await paymentsOf(aggregate.id);

        const cancel = await cancelAggregate(aggregate.id, 'e2e D3.1');
        const after = await readOrder(fx.superAdmin, aggregate.id);
        const end = { A: await stockOf(fx, 'A-PHYS-1'), B: await stockOf(fx, 'B-PHYS-1') };
        const paymentsAfter = await paymentsOf(aggregate.id);
        observe('D3.1', {
            aggregate: after.state,
            sellerOrders: after.sellerOrders.map((o: any) => o.state),
            movementsA: since(end.A, afterPay.A),
            movementsB: since(end.B, afterPay.B),
            decisions: [...d3Policy.decisions],
            paymentsBefore,
            paymentsAfter,
        });
        expect(cancel.cancelOrder.state).toBe('Cancelled');
        expect(after.sellerOrders.map((o: any) => o.state)).toEqual(['Cancelled', 'Cancelled']);
        expect(since(end.A, afterPay.A)).toEqual(['RELEASE:1']);
        expect(since(end.B, afterPay.B)).toEqual(['RELEASE:2']);
        expect(end.A.stockAllocated).toBe(start.A.stockAllocated);
        expect(end.B.stockAllocated).toBe(start.B.stockAllocated);
        expect(end.A.stockOnHand).toBe(start.A.stockOnHand);
        expect(end.B.stockOnHand).toBe(start.B.stockOnHand);
        // No refund or payment operation: the payment rows are exactly as they were.
        expect(paymentsAfter).toEqual(paymentsBefore);
        expect(paymentsAfter.every((p: any) => p.refunds === 0)).toBe(true);
    });

    it('D3.2 after fulfilment started: the fulfilled seller Order is left alone and keeps its Sale; the other is cancelled and released', async () => {
        d3Policy.enable();
        const start = { A: await stockOf(fx, 'A-PHYS-1'), B: await stockOf(fx, 'B-PHYS-1') };
        const aggregate = await payLines([
            { sku: 'A-PHYS-1', quantity: 1 },
            { sku: 'B-PHYS-1', quantity: 2 },
        ]);
        const sellerA = sellerOrderFor(aggregate, 'A');
        const sellerB = sellerOrderFor(aggregate, 'B');
        const linesA = (await readOrderAs(fx.sellers.A.admin, sellerA.id)).lines;
        const fulfilment = await addManualFulfilment(fx.sellers.A.admin, [{ orderLineId: linesA[0].id, quantity: 1 }], 'E2E-D3-2');
        expect(fulfilment.__typename).toBe('Fulfillment');
        const afterFulfil = { A: await stockOf(fx, 'A-PHYS-1'), B: await stockOf(fx, 'B-PHYS-1') };

        const cancel = await cancelAggregate(aggregate.id, 'e2e D3.2');
        const after = await readOrder(fx.superAdmin, aggregate.id);
        const end = { A: await stockOf(fx, 'A-PHYS-1'), B: await stockOf(fx, 'B-PHYS-1') };
        const stateOf = (id: string) => after.sellerOrders.find((o: any) => String(o.id) === String(id)).state;
        observe('D3.2', {
            aggregate: after.state,
            sellerA: stateOf(sellerA.id),
            sellerB: stateOf(sellerB.id),
            movementsA: since(end.A, afterFulfil.A),
            movementsB: since(end.B, afterFulfil.B),
            decisions: [...d3Policy.decisions],
        });
        expect(cancel.cancelOrder.state).toBe('Cancelled');
        expect(stateOf(sellerA.id)).not.toBe('Cancelled');
        expect(stateOf(sellerB.id)).toBe('Cancelled');
        // Seller A: its Sale stays; the aggregate cancel adds no movement.
        expect(since(afterFulfil.A, start.A)).toEqual(['ALLOCATION:1', 'SALE:-1']);
        expect(since(end.A, afterFulfil.A)).toEqual([]);
        expect(end.A.stockOnHand).toBe(start.A.stockOnHand - 1);
        // Seller B: released in full.
        expect(since(end.B, afterFulfil.B)).toEqual(['RELEASE:2']);
        expect(end.B.stockAllocated).toBe(start.B.stockAllocated);
        // The fulfilled seller Order stays workable on its own: its Fulfillment can still ship.
        const shipped = await transitionFulfilment(fx.sellers.A.admin, fulfilment.id, 'Shipped');
        expect(shipped.state).toBe('Shipped');
        expect(since(await stockOf(fx, 'A-PHYS-1'), end.A)).toEqual([]);
    });

    // D3.3 records a deliberate defer-to-seller outcome: the unfulfilled line's allocation is NOT released by the
    // aggregate cancel; the seller releases it by cancelling that line. Automatic release is an open policy choice.
    it('D3.3 partial fulfilment inside one seller Order: it is left alone; the seller then cancels the unfulfilled line and only that line is released', async () => {
        d3Policy.enable();
        const start = { p1: await stockOf(fx, 'A-PHYS-1'), p2: await stockOf(fx, 'A-PHYS-2') };
        const aggregate = await payLines([
            { sku: 'A-PHYS-1', quantity: 1 },
            { sku: 'A-PHYS-2', quantity: 1 },
        ]);
        const sellerA = sellerOrderFor(aggregate, 'A');
        const lines = (await readOrderAs(fx.sellers.A.admin, sellerA.id)).lines;
        const line1 = lines.find((l: any) => l.productVariant.sku === 'A-PHYS-1');
        const line2 = lines.find((l: any) => l.productVariant.sku === 'A-PHYS-2');
        const fulfilment = await addManualFulfilment(fx.sellers.A.admin, [{ orderLineId: line1.id, quantity: 1 }], 'E2E-D3-3');
        expect(fulfilment.__typename).toBe('Fulfillment');
        const afterFulfil = { p1: await stockOf(fx, 'A-PHYS-1'), p2: await stockOf(fx, 'A-PHYS-2') };

        const cancel = await cancelAggregate(aggregate.id, 'e2e D3.3');
        const after = await readOrder(fx.superAdmin, aggregate.id);
        const afterAgg = { p1: await stockOf(fx, 'A-PHYS-1'), p2: await stockOf(fx, 'A-PHYS-2') };
        const sellerState = after.sellerOrders.find((o: any) => String(o.id) === String(sellerA.id)).state;
        observe('D3.3', {
            aggregate: after.state,
            sellerA: sellerState,
            p1Movements: since(afterAgg.p1, afterFulfil.p1),
            p2Movements: since(afterAgg.p2, afterFulfil.p2),
            p2AllocatedHeld: afterAgg.p2.stockAllocated - start.p2.stockAllocated,
            decisions: [...d3Policy.decisions],
        });
        expect(cancel.cancelOrder.state).toBe('Cancelled');
        expect(sellerState).not.toBe('Cancelled');
        expect(since(afterAgg.p1, afterFulfil.p1)).toEqual([]);
        expect(since(afterAgg.p2, afterFulfil.p2)).toEqual([]);
        // The unfulfilled line's allocation is still held: that seller Order is the seller's to finish or cancel.
        expect(afterAgg.p2.stockAllocated).toBe(start.p2.stockAllocated + 1);

        const sellerCancel = await fx.sellers.A.admin.query(
            gql`
                mutation ($input: CancelOrderInput!) {
                    cancelOrder(input: $input) { __typename ... on Order { id state } ... on ErrorResult { errorCode message } }
                }
            `,
            { input: { orderId: sellerA.id, lines: [{ orderLineId: line2.id, quantity: 1 }], reason: 'e2e D3.3 seller' } },
        );
        const end = { p1: await stockOf(fx, 'A-PHYS-1'), p2: await stockOf(fx, 'A-PHYS-2') };
        observe('D3.3', { sellerCancel: sellerCancel.cancelOrder, p1Movements: since(end.p1, afterAgg.p1), p2Movements: since(end.p2, afterAgg.p2) });
        expect(sellerCancel.cancelOrder.__typename).toBe('Order');
        expect(since(end.p2, afterAgg.p2)).toEqual(['RELEASE:1']);
        expect(end.p2.stockAllocated).toBe(start.p2.stockAllocated);
        // The completed line is untouched: its Sale remains.
        expect(since(end.p1, afterAgg.p1)).toEqual([]);
        expect(end.p1.stockOnHand).toBe(start.p1.stockOnHand - 1);
    });

    it('D3.4 atomicity: a failure after the first seller Order is cancelled rolls back the aggregate cancel and every release', async () => {
        d3Policy.enable();
        d3Policy.failAfterFirstCancel = true;
        const start = { A: await stockOf(fx, 'A-PHYS-1'), B: await stockOf(fx, 'B-PHYS-1') };
        const aggregate = await payLines([
            { sku: 'A-PHYS-1', quantity: 1 },
            { sku: 'B-PHYS-1', quantity: 1 },
        ]);
        const afterPay = { A: await stockOf(fx, 'A-PHYS-1'), B: await stockOf(fx, 'B-PHYS-1') };
        const failed = await cancelAggregate(aggregate.id, 'e2e D3.4').catch((e: any) => ({ cancelOrder: { __typename: 'Thrown', message: String(e?.message ?? e) } }));
        const after = await readOrder(fx.superAdmin, aggregate.id);
        const end = { A: await stockOf(fx, 'A-PHYS-1'), B: await stockOf(fx, 'B-PHYS-1') };
        observe('D3.4', { failed: failed.cancelOrder.__typename, aggregate: after.state, sellerOrders: after.sellerOrders.map((o: any) => o.state), decisions: [...d3Policy.decisions] });
        expect(failed.cancelOrder.__typename).toBe('Thrown');
        expect(failed.cancelOrder.message).toContain(D3_INJECTED_MESSAGE);
        expect(after.state).toBe('PaymentSettled');
        expect(after.sellerOrders.map((o: any) => o.state)).toEqual(['PaymentSettled', 'PaymentSettled']);
        expect(end).toEqual(afterPay);
        // Without the injected failure the same cancel then succeeds and releases everything.
        d3Policy.failAfterFirstCancel = false;
        const retry = await cancelAggregate(aggregate.id, 'e2e D3.4 retry');
        expect(retry.cancelOrder.state).toBe('Cancelled');
        const done = { A: await stockOf(fx, 'A-PHYS-1'), B: await stockOf(fx, 'B-PHYS-1') };
        expect(done.A.stockAllocated).toBe(start.A.stockAllocated);
        expect(done.B.stockAllocated).toBe(start.B.stockAllocated);
    });
});

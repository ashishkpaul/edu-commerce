import { createTestEnvironment } from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkoutUpToPayment, pay, readOrder, resetCart } from '../../../../test-harness/checkout-helpers';
import { finding, observe } from '../../../../test-harness/e2e-report';
import { attempt } from '../../../../test-harness/isolation-helpers';
import { createMarketplaceE2eConfig, currentIdStrategy } from '../../../../test-harness/marketplace-e2e-config';
import { buildMarketplaceFixture, INITIAL_DATA, MarketplaceFixture } from '../../../../test-harness/marketplace-fixture';
import { addManualFulfilment, readOrderAs, stockOf, transitionFulfilment } from '../../../../test-harness/stock-helpers';

/**
 * B4: fulfilment regression baseline for PR C. Plan: docs/testing/PR-B-BASELINE-TEST-PLAN.md section 7.
 * Vendure's default Fulfillment process and `manual-fulfillment` only by default. With E2E_WITH_DISPATCH_PLUGIN=1 the
 * dispatch plugin is registered and also lists the (creation-refused) `local-hub` handler; every other assertion is unchanged.
 */
describe(`B4 fulfilment regression [ids=${currentIdStrategy()}]`, () => {
    const config = createMarketplaceE2eConfig();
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
    });

    async function place(lines: Array<{ sku: string; quantity: number }>) {
        const { stoppedAt } = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', lines);
        expect(stoppedAt).toBeUndefined();
        const paid = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        expect(paid.state).toBe('PaymentSettled');
        const agg = await readOrder(fx.superAdmin, paid.id);
        const seller = (key: 'A' | 'B') =>
            agg.sellerOrders.find((o: any) => o.channels.some((c: any) => c.code === fx.sellers[key].channelCode));
        return { aggregateId: agg.id as string, a: seller('A'), b: seller('B') };
    }
    const states = async (p: { aggregateId: string; a?: any; b?: any }) => {
        const agg = await readOrder(fx.superAdmin, p.aggregateId);
        return {
            aggregate: agg.state as string,
            sellerOrders: Object.fromEntries(
                agg.sellerOrders.map((o: any) => [o.channels.map((c: any) => c.code).find((c: string) => c !== '__default_channel__'), o.state]),
            ) as Record<string, string>,
        };
    };
    const lineIds = async (admin: any, orderId: string) => {
        const o = await readOrderAs(admin, orderId);
        return Object.fromEntries(o.lines.map((l: any) => [l.productVariant.sku, { id: l.id, quantity: l.quantity }])) as Record<string, { id: string; quantity: number }>;
    };
    const A = () => fx.sellers.A.admin;

    it('B4.1 manual fulfilment path: Pending on creation, then Shipped, Delivered', async () => {
        const p = await place([{ sku: 'A-PHYS-1', quantity: 1 }]);
        const lines = await lineIds(A(), p.a.id);
        const f = await addManualFulfilment(A(), [{ orderLineId: lines['A-PHYS-1'].id, quantity: 1 }], 'TRACK-B41');
        expect(f.__typename).toBe('Fulfillment');
        expect(f.state).toBe('Pending');
        const shipped = await transitionFulfilment(A(), f.id, 'Shipped');
        expect(shipped).toMatchObject({ __typename: 'Fulfillment', state: 'Shipped' });
        const delivered = await transitionFulfilment(A(), f.id, 'Delivered');
        expect(delivered).toMatchObject({ __typename: 'Fulfillment', state: 'Delivered' });
        const handlers = await fx.superAdmin.query(gql`query { fulfillmentHandlers { code } }`);
        observe('B4.8', { fulfillmentHandlers: handlers.fulfillmentHandlers.map((h: any) => h.code) });
        const expectedHandlers = process.env.E2E_WITH_DISPATCH_PLUGIN === '1' ? ['manual-fulfillment', 'local-hub'] : ['manual-fulfillment'];
        expect(handlers.fulfillmentHandlers.map((h: any) => h.code)).toEqual(expectedHandlers);
    });

    it('B4.2 and B4.3 seller Order roll-up and the aggregate Order (OBSERVATION compared with the default process)', async () => {
        const p = await place([{ sku: 'A-PHYS-1', quantity: 2 }, { sku: 'A-PHYS-2', quantity: 1 }]);
        const lines = await lineIds(A(), p.a.id);
        const trail: Array<{ step: string; aggregate: string; seller: string }> = [];
        const snap = async (step: string) => {
            const s = await states(p);
            trail.push({ step, aggregate: s.aggregate, seller: s.sellerOrders[fx.sellers.A.channelCode] });
        };
        await snap('paid');
        const f1 = await addManualFulfilment(A(), [{ orderLineId: lines['A-PHYS-1'].id, quantity: 1 }]); // half of line 1
        await snap('f1 created (half of line 1)');
        await transitionFulfilment(A(), f1.id, 'Shipped');
        await snap('f1 shipped');
        const f2 = await addManualFulfilment(A(), [
            { orderLineId: lines['A-PHYS-1'].id, quantity: 1 },
            { orderLineId: lines['A-PHYS-2'].id, quantity: 1 },
        ]);
        await snap('f2 created (rest)');
        await transitionFulfilment(A(), f2.id, 'Shipped');
        await snap('f2 shipped (all shipped)');
        await transitionFulfilment(A(), f1.id, 'Delivered');
        await snap('f1 delivered');
        await transitionFulfilment(A(), f2.id, 'Delivered');
        await snap('f2 delivered (all delivered)');
        observe('B4.2', { trail });

        const defaultProcess: Record<string, string> = {
            'f1 shipped': 'PartiallyShipped',
            'f2 shipped (all shipped)': 'Shipped',
            'f1 delivered': 'PartiallyDelivered',
            'f2 delivered (all delivered)': 'Delivered',
        };
        const differences = trail.filter(t => defaultProcess[t.step] && t.seller !== defaultProcess[t.step]);
        // Observed seller Order states are pinned below once confirmed; any difference is recorded.
        if (differences.length) finding('B4.2', { summary: 'Seller Order roll-up differs from the default order process', differences, status: 'open' });
        // Pinned: the seller Order follows Vendure's default roll-up exactly.
        expect(differences).toEqual([]);
        expect(trail.map(t => t.seller)).toEqual([
            'PaymentSettled', 'PaymentSettled', 'PartiallyShipped', 'PartiallyShipped', 'Shipped', 'PartiallyDelivered', 'Delivered',
        ]);
        // Pinned: the aggregate Order does not follow its seller Orders.
        expect([...new Set(trail.map(t => t.aggregate))]).toEqual(['PaymentSettled']);
        finding('B4.3', {
            summary: 'The aggregate Order stays PaymentSettled while its seller Order goes through PartiallyShipped, Shipped, PartiallyDelivered and Delivered.',
            planExpected: 'observe and record; the owner decides whether this is acceptable',
            status: 'open: owner decision (affects buyer order status, Reviews eligibility, ADR-004)',
        });
    });

    it('B4.4 two sellers fulfil independently', async () => {
        const p = await place([{ sku: 'A-PHYS-1', quantity: 1 }, { sku: 'B-PHYS-1', quantity: 1 }]);
        const aLines = await lineIds(A(), p.a.id);
        const bLines = await lineIds(fx.sellers.B.admin, p.b.id);
        const stockA = await stockOf(fx, 'A-PHYS-1');
        const stockB = await stockOf(fx, 'B-PHYS-1');
        const fa = await addManualFulfilment(A(), [{ orderLineId: aLines['A-PHYS-1'].id, quantity: 1 }]);
        expect(fa.__typename).toBe('Fulfillment');
        // B has no Fulfillment yet and A's step did not touch B's order or stock.
        expect((await readOrderAs(fx.sellers.B.admin, p.b.id)).fulfillments).toEqual([]);
        expect(await stockOf(fx, 'B-PHYS-1')).toEqual(stockB);
        await transitionFulfilment(A(), fa.id, 'Shipped');
        const fb = await addManualFulfilment(fx.sellers.B.admin, [{ orderLineId: bLines['B-PHYS-1'].id, quantity: 1 }]);
        expect(fb.__typename).toBe('Fulfillment');
        expect(fb.id).not.toBe(fa.id);
        const midStates = await states(p);
        await transitionFulfilment(fx.sellers.B.admin, fb.id, 'Shipped');
        const endStates = await states(p);
        observe('B4.4', { midStates, endStates, stockA: { before: stockA, after: await stockOf(fx, 'A-PHYS-1') }, stockB: { before: stockB, after: await stockOf(fx, 'B-PHYS-1') } });
        expect(midStates.sellerOrders[fx.sellers.B.channelCode]).toBe('PaymentSettled');
        expect(endStates.sellerOrders[fx.sellers.A.channelCode]).toBe(midStates.sellerOrders[fx.sellers.A.channelCode]);
        expect((await readOrderAs(A(), p.a.id)).fulfillments).toHaveLength(1);
        expect((await readOrderAs(fx.sellers.B.admin, p.b.id)).fulfillments).toHaveLength(1);
    });

    it('B4.5 Shipped and Delivered fulfilments can be cancelled by the seller under the default process (the "before" baseline for the dispatch veto)', async () => {
        const p = await place([{ sku: 'A-PHYS-1', quantity: 2 }]);
        const lines = await lineIds(A(), p.a.id);
        const shippedF = await addManualFulfilment(A(), [{ orderLineId: lines['A-PHYS-1'].id, quantity: 1 }]);
        await transitionFulfilment(A(), shippedF.id, 'Shipped');
        const c1 = await transitionFulfilment(A(), shippedF.id, 'Cancelled');
        expect(c1).toMatchObject({ __typename: 'Fulfillment', state: 'Cancelled' });

        const deliveredF = await addManualFulfilment(A(), [{ orderLineId: lines['A-PHYS-1'].id, quantity: 1 }]);
        await transitionFulfilment(A(), deliveredF.id, 'Shipped');
        await transitionFulfilment(A(), deliveredF.id, 'Delivered');
        const c2 = await transitionFulfilment(A(), deliveredF.id, 'Cancelled');
        finding('B4.5', { summary: 'Under the default process a seller can cancel Shipped and Delivered Fulfillments. This is the "before" baseline for the PR C dispatch veto.', status: 'baseline for PR C' });
        observe('B4.5', { shippedToCancelled: c1.state, deliveredToCancelled: c2.__typename === 'Fulfillment' ? c2.state : c2 });
        expect(c2).toMatchObject({ __typename: 'Fulfillment', state: 'Cancelled' });
    });

    it('B4.6 a service-only seller Order: what fulfilment does (OBSERVATION)', async () => {
        const p = await place([{ sku: 'A-SVC-1', quantity: 1 }]);
        const lines = await lineIds(A(), p.a.id);
        const before = await states(p);
        const full = await readOrderAs(A(), p.a.id);
        const shippingLines = (await readOrder(fx.superAdmin, p.aggregateId)).sellerOrders[0].shippingLines.length;
        const f = await attempt(A(), gql`mutation($input: FulfillOrderInput!){ addFulfillmentToOrder(input:$input){ __typename ... on Fulfillment { id state } ... on ErrorResult { errorCode message } } }`, {
            input: { lines: [{ orderLineId: lines['A-SVC-1'].id, quantity: 1 }], handler: { code: 'manual-fulfillment', arguments: [{ name: 'method', value: 'n/a' }, { name: 'trackingCode', value: 'SVC' }] } },
        });
        observe('B4.6', {
            sellerOrderState: full.state,
            shippingLines,
            attempt: f.ok ? f.data.addFulfillmentToOrder : { error: f.code, message: f.message },
            statesBefore: before,
            statesAfter: await states(p),
        });
        // Pinned: a service line can be given a manual Fulfillment (Pending); the seller Order stays PaymentSettled
        // and carries a shipping line (see B1.4).
        expect(f.ok && f.data.addFulfillmentToOrder).toMatchObject({ __typename: 'Fulfillment', state: 'Pending' });
        expect(full.state).toBe('PaymentSettled');
        expect(shippingLines).toBe(1);
        expect((await states(p)).sellerOrders[fx.sellers.A.channelCode]).toBe('PaymentSettled');
    });

    it('B4.7 mixed order: fulfilling only the physical line (OBSERVATION of the seller Order state)', async () => {
        const p = await place([{ sku: 'A-PHYS-1', quantity: 1 }, { sku: 'A-SVC-1', quantity: 1 }]);
        const lines = await lineIds(A(), p.a.id);
        const f = await addManualFulfilment(A(), [{ orderLineId: lines['A-PHYS-1'].id, quantity: 1 }]);
        expect(f.__typename).toBe('Fulfillment');
        const afterCreate = await states(p);
        await transitionFulfilment(A(), f.id, 'Shipped');
        const afterShipped = await states(p);
        await transitionFulfilment(A(), f.id, 'Delivered');
        const afterDelivered = await states(p);
        observe('B4.7', { afterCreate, afterShipped, afterDelivered, serviceLineHasFulfillment: false });
        const a = fx.sellers.A.channelCode;
        expect([afterCreate.sellerOrders[a], afterShipped.sellerOrders[a], afterDelivered.sellerOrders[a]]).toEqual([
            'PaymentSettled', 'PartiallyShipped', 'PartiallyDelivered',
        ]);
        expect(afterDelivered.aggregate).toBe('PaymentSettled');
        finding('B4.7', {
            summary: 'A mixed seller Order whose physical line is delivered stays PartiallyDelivered while the service line has no Fulfillment; it never reaches Delivered unless the service line is also fulfilled.',
            status: 'open: owner decision (matters for Reviews eligibility and ADR-004 roll-up)',
        });
    });

    it('B4.9 permissions: another seller, and buyers, cannot fulfil', async () => {
        const p = await place([{ sku: 'A-PHYS-1', quantity: 1 }, { sku: 'B-PHYS-1', quantity: 1 }]);
        const aLines = await lineIds(A(), p.a.id);
        const mutation = gql`mutation($input: FulfillOrderInput!){ addFulfillmentToOrder(input:$input){ __typename } }`;
        const input = { lines: [{ orderLineId: aLines['A-PHYS-1'].id, quantity: 1 }], handler: { code: 'manual-fulfillment', arguments: [{ name: 'method', value: 'x' }, { name: 'trackingCode', value: 'x' }] } };
        const byB = await attempt(fx.sellers.B.admin, mutation, { input });
        expect(byB.ok).toBe(false);
        expect(byB.code).toBe('ENTITY_NOT_FOUND');
        // A buyer's Shop session has no such mutation in the Shop API schema at all.
        const byBuyer = await attempt(fx.buyers.b1.shop, mutation, { input });
        expect(byBuyer.ok).toBe(false);
        // Control: the owner can.
        expect((await addManualFulfilment(A(), input.lines)).__typename).toBe('Fulfillment');
        expect((await readOrderAs(A(), p.a.id)).fulfillments).toHaveLength(1);
        observe('B4.9', { byOtherSeller: byB.code, byBuyer: `${byBuyer.code}: ${byBuyer.message}` });
    });
});

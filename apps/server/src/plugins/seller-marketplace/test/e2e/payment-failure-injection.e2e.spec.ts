import { createTestEnvironment } from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { activeOrder, checkoutUpToPayment, pay, readOrder, resetCart } from '../../../../test-harness/checkout-helpers';
import { finding, observe } from '../../../../test-harness/e2e-report';
import { clearRecordedEvents, EventRecorderPlugin, recordedEvents } from '../../../../test-harness/event-recorder.plugin';
import { FailureInjectionPlugin, INJECTED_MESSAGE, injector, InjectionPoint } from '../../../../test-harness/failure-injection.plugin';
import { createMarketplaceE2eConfig, currentIdStrategy } from '../../../../test-harness/marketplace-e2e-config';
import { buildMarketplaceFixture, INITIAL_DATA, MarketplaceFixture } from '../../../../test-harness/marketplace-fixture';
import { stockOfAll } from '../../../../test-harness/stock-helpers';

/**
 * B2.8.1 to B2.8.3: failures injected inside the payment transition. Plan: section 5, B2.8.
 * The recorder and the injector are test-only plugins appended after the marketplace plugin. Persisted state is
 * read after the request has finished, through the Admin API only. The recorder's transaction ids are evidence of
 * where things ran; they are never used as proof of rollback.
 */
describe(`B2.8 failure injection [ids=${currentIdStrategy()}]`, () => {
    const config = createMarketplaceE2eConfig({}, 3050, [EventRecorderPlugin, FailureInjectionPlugin]);
    const { server } = createTestEnvironment(config);
    let fx: MarketplaceFixture;
    const SKUS = ['A-PHYS-1', 'B-PHYS-1'];
    const LINES = [
        { sku: 'A-PHYS-1', quantity: 1 },
        { sku: 'B-PHYS-1', quantity: 1 },
    ];

    beforeAll(async () => {
        await server.init({ initialData: INITIAL_DATA, customerCount: 0 });
        fx = await buildMarketplaceFixture(config, server, { readiness: 'defer' });
    }, 240_000);
    afterAll(async () => {
        injector.disarm();
        await server.destroy();
    });
    beforeEach(async () => {
        injector.disarm();
        await resetCart(fx.buyers.b1.shop);
    });

    const sellerOrderCount = async () =>
        (await fx.superAdmin.query(gql`query { orders(options: { filter: { type: { eq: "Seller" } } }) { totalItems } }`)).orders.totalItems as number;

    async function persisted(orderId: string) {
        const o = await readOrder(fx.superAdmin, orderId);
        return {
            state: o.state as string,
            type: o.type as string,
            sellerOrders: o.sellerOrders.map((s: any) => s.state as string),
            payments: o.payments.map((p: any) => ({ state: p.state as string, amount: p.amount as number })),
            sellerOrdersInSystem: await sellerOrderCount(),
            stock: await stockOfAll(fx, SKUS),
        };
    }
    type Persisted = Awaited<ReturnType<typeof persisted>>;

    /** The conclusion is drawn from persisted state only. */
    function conclude(before: Persisted, after: Persisted): 'ROLLED_BACK' | 'COMMITTED' | 'MIXED' {
        const stockUnchanged = JSON.stringify(after.stock) === JSON.stringify(before.stock);
        const none =
            after.state === 'ArrangingPayment' &&
            after.type !== 'Aggregate' &&
            after.sellerOrders.length === 0 &&
            after.payments.every((p: { state: string }) => p.state !== 'Settled') &&
            after.sellerOrdersInSystem === before.sellerOrdersInSystem &&
            stockUnchanged;
        if (none) return 'ROLLED_BACK';
        const allocated = SKUS.every(s => after.stock[s].stockAllocated === before.stock[s].stockAllocated + 1);
        const all =
            after.state === 'PaymentSettled' &&
            after.type === 'Aggregate' &&
            after.sellerOrders.length === 2 &&
            after.payments.filter((p: { state: string }) => p.state === 'Settled').length === 1 &&
            after.sellerOrdersInSystem === before.sellerOrdersInSystem + 2 &&
            allocated;
        return all ? 'COMMITTED' : 'MIXED';
    }

    async function run(point: InjectionPoint | undefined) {
        const { stoppedAt } = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', LINES);
        expect(stoppedAt).toBeUndefined();
        const orderId = (await activeOrder(fx.buyers.b1.shop)).id as string;
        const before = await persisted(orderId);
        expect(before.state).toBe('ArrangingPayment');

        clearRecordedEvents();
        injector.fired.length = 0;
        if (point) injector.arm(point);
        let requestError: { code?: string; message?: string } | undefined;
        let result: any;
        try {
            result = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        } catch (e: any) {
            const first = e?.response?.errors?.[0];
            requestError = { code: first?.extensions?.code, message: first?.message ?? String(e?.message) };
        }
        const fired = [...injector.fired];
        injector.disarm();
        await new Promise(r => setTimeout(r, 500)); // let the event bus deliver anything it is going to deliver
        const after = await persisted(orderId);
        const escaped = recordedEvents
            .filter(e => e.source === 'delivered-after-commit')
            .map(e => e.name);
        const published = recordedEvents.filter(e => e.source === 'published').map(e => e.name);
        const conclusion = conclude(before, after);
        return { orderId, before, after, requestError, result, fired, escaped, published, conclusion };
    }

    for (const [id, point] of [['B2.8.1', 'afterSplit'], ['B2.8.2', 'allocation']] as const) {
        it(`${id} failure injected ${point === 'afterSplit' ? 'after the split, before allocation' : 'at allocation'}: persisted state is consistent`, async () => {
            const r = await run(point);
            observe(`${id}.R`, {
                injectedAt: r.fired,
                requestError: r.requestError ?? (r.result ? { returned: r.result.__typename } : null),
                aggregate: { state: r.after.state, type: r.after.type },
                sellerOrders: r.after.sellerOrders,
                sellerOrdersInSystem: { before: r.before.sellerOrdersInSystem, after: r.after.sellerOrdersInSystem },
                payments: r.after.payments,
                stock: Object.fromEntries(SKUS.map(s => [s, { before: [r.before.stock[s].stockOnHand, r.before.stock[s].stockAllocated], after: [r.after.stock[s].stockOnHand, r.after.stock[s].stockAllocated], movementsAdded: r.after.stock[s].movements.length - r.before.stock[s].movements.length }])),
                conclusionFromPersistedState: r.conclusion,
                eventsPublishedBeforeFailure: r.published,
                eventsDeliveredAfterCommit: r.escaped,
            });
            expect(r.fired).toEqual([point]); // the injector really fired, exactly once
            expect(r.requestError?.message ?? '').toContain(INJECTED_MESSAGE); // and the client saw it
            if (r.conclusion === 'MIXED') {
                finding(id, { summary: 'Mixed persisted state after an injected failure', after: r.after });
            }
            expect(r.conclusion).not.toBe('MIXED'); // pass criterion: consistency
            expect(r.conclusion).toBe('ROLLED_BACK'); // observed: the whole transition is one transaction
            // Nothing that listens to events may have been told the order was placed.
            expect(r.escaped).toEqual([]);

            // The same cart can then be paid normally: nothing from the failed attempt is left behind.
            const retry = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
            expect(retry.state).toBe('PaymentSettled');
            const final = await persisted(r.orderId);
            expect(conclude(r.before, final)).toBe('COMMITTED');
        });
    }

    it('B2.8.3 control: the injector switched off reproduces the normal path (B1.2 and B2.1 outcomes)', async () => {
        const r = await run(undefined);
        expect(r.fired).toEqual([]);
        expect(r.requestError).toBeUndefined();
        expect(r.result.state).toBe('PaymentSettled');
        expect(r.conclusion).toBe('COMMITTED');
        expect(r.after.sellerOrders).toEqual(['PaymentSettled', 'PaymentSettled']);
        // Same movements as B2.2: one Allocation per purchased line.
        for (const s of SKUS) expect(r.after.stock[s].movements.slice(r.before.stock[s].movements.length)).toEqual(['ALLOCATION:1']);
        expect(r.escaped.sort()).toEqual(
            ['OrderPlacedEvent', 'OrderStateTransitionEvent', 'PaymentStateTransitionEvent', 'StockMovementEvent'].sort(),
        );
        observe('B2.8.3', { conclusion: r.conclusion, eventsDelivered: r.escaped });
    });

    it('B2.8.3 control: the injector disarmed after a failed run no longer fires', async () => {
        const failed = await run('afterSplit');
        expect(failed.conclusion).toBe('ROLLED_BACK');
        await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        const next = await run(undefined);
        expect(next.fired).toEqual([]);
        expect(next.conclusion).toBe('COMMITTED');
    });
});

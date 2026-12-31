import { ChannelService, OrderService, RequestContext } from '@vendure/core';
import { createTestEnvironment } from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { checkoutUpToPayment, pay, readOrder, resetCart } from '../../../../test-harness/checkout-helpers';
import {
    DispatchTestLanePlugin,
    DispatchTestLaneService,
    DispatchTestToolsPlugin,
    DispatchTestToolsService,
    dispatchDropFixture,
    fixtureDropCoordinateResolver,
} from '../../../../test-harness/dispatch-test-lane.plugin';
import { createMarketplaceE2eConfig, currentIdStrategy } from '../../../../test-harness/marketplace-e2e-config';
import { buildMarketplaceFixture, INITIAL_DATA, MarketplaceFixture } from '../../../../test-harness/marketplace-fixture';
import { setOrderShippingHandler } from '../../../../test-harness/dispatch-shipping-helpers';
import { readOrderAs, transitionFulfilment } from '../../../../test-harness/stock-helpers';
import { FulfilmentDispatchPlugin } from '../../fulfilment-dispatch.plugin';
import { createSystemWorkerContext } from '../../worker-context';

/**
 * PR B: the registered `local-hub` handler's real `onFulfillmentTransition` and veto, driven through Vendure's real
 * Fulfillment pipeline on PostgreSQL (plan section 3.2 and 3.3). Since PR C2a nothing in the handler is replaced:
 * every Fulfillment is created through the Admin API by an enrolled seller in an enabled zone, with a fixture drop
 * coordinate, so the eligibility guard, the request row and the cancel exclusion are production code too. Statuses the
 * real flow cannot reach yet (`ACCEPTED`, `FAILED`, null, unknown) are set afterwards through the entity repository,
 * the way the worker will. The veto expectations are unchanged from PR B.
 * Run under both ID strategies (E2E_ID_STRATEGY=testing|default).
 */
describe(`PR B local-hub transition matrix [ids=${currentIdStrategy()}]`, () => {
    const config = createMarketplaceE2eConfig({}, 3050, [FulfilmentDispatchPlugin.init({ enabled: true, dropCoordinateResolver: fixtureDropCoordinateResolver }), DispatchTestToolsPlugin, DispatchTestLanePlugin]);
    const { server } = createTestEnvironment(config);
    let fx: MarketplaceFixture;
    let lineId: string;
    let lane: DispatchTestLaneService;
    let tools: DispatchTestToolsService;
    let orders: OrderService;
    let internalCtx: RequestContext;
    let workerCtx: RequestContext;

    const seller = () => fx.sellers.A.admin;
    const admin = () => fx.superAdmin;
    const actors = () => [
        ['seller', seller()],
        ['administrator', admin()],
    ] as const;

    beforeAll(async () => {
        await server.init({ initialData: INITIAL_DATA, customerCount: 0 });
        fx = await buildMarketplaceFixture(config, server, { readiness: 'defer' });
        lane = server.app.get(DispatchTestLaneService);
        tools = server.app.get(DispatchTestToolsService);
        orders = server.app.get(OrderService);
        const channel = await server.app.get(ChannelService).getDefaultChannel();
        internalCtx = new RequestContext({ apiType: 'admin', channel, isAuthorized: true, authorizedAsOwnerOnly: false });
        workerCtx = createSystemWorkerContext(channel);

        // Seed what has no API yet: a pickup point, a drop coordinate, an enabled zone and an approved enrolment.
        await seller().query(
            gql`mutation ($input: SetSellerPickupCoordinatesInput!) { setMySellerPickupCoordinates(input: $input) { hasPickupPoint } }`,
            { input: { latitude: 28.6139, longitude: 77.209, accuracyM: 8 } },
        );
        dispatchDropFixture.coordinate = { latitude: 28.6304, longitude: 77.2177, coordSource: 'BUYER_PIN' };
        const sellerChannel = (await server.app.get(ChannelService).findAll(internalCtx)).items.find(c => c.code === fx.sellers.A.channelCode)!;
        await tools.insertZone(internalCtx, sellerChannel.id, 'matrix-zone', ['110001']);
        await tools.optIn(internalCtx, sellerChannel.id);
        await tools.approve(internalCtx, sellerChannel.id);

        await resetCart(fx.buyers.b1.shop);
        const { stoppedAt } = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [{ sku: 'A-PHYS-1', quantity: 10 }]);
        expect(stoppedAt).toBeUndefined();
        const paid = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        expect(paid.state).toBe('PaymentSettled');
        const agg = await readOrder(admin(), paid.id);
        const sellerOrder = agg.sellerOrders.find((o: any) => o.channels.some((c: any) => c.code === fx.sellers.A.channelCode));
        // ADR-017 section 8 item 1: the order must have been placed with a ShippingMethod mapped to local-hub.
        await setOrderShippingHandler(admin(), seller(), sellerOrder.id, 'local-hub');
        const order = await readOrderAs(seller(), sellerOrder.id);
        lineId = order.lines.find((l: any) => l.productVariant.sku === 'A-PHYS-1').id;
    }, 300_000);
    afterAll(async () => {
        dispatchDropFixture.coordinate = null;
        await server.destroy();
    });

    /**
     * Creates a real `local-hub` Fulfillment through the Admin API, then puts it into `status` the way the worker will.
     * A Fulfillment is always created `QUEUED` with a request row; `ACCEPTED` and `FAILED` move the row too, while null
     * and an unknown value are written to the field alone (they are error states the veto must refuse).
     */
    async function create(status: string | null) {
        const res = await seller().query(
            gql`
                mutation ($input: FulfillOrderInput!) {
                    addFulfillmentToOrder(input: $input) {
                        __typename
                        ... on Fulfillment { id state method }
                        ... on ErrorResult { errorCode message }
                    }
                }
            `,
            { input: { lines: [{ orderLineId: lineId, quantity: 1 }], handler: { code: 'local-hub', arguments: [] } } },
        );
        const f = res.addFulfillmentToOrder;
        expect(f, JSON.stringify(f)).toMatchObject({ __typename: 'Fulfillment', state: 'Pending', method: 'local-hub' });
        const row = await lane.findLatest(internalCtx);
        // Created -> Pending ran through the veto and was allowed; the guard made it QUEUED and created its request row.
        expect(row.state).toBe('Pending');
        expect(row.handlerCode).toBe('local-hub');
        expect(row.customFields.dispatchStatus).toBe('QUEUED');
        expect((await tools.findRequest(internalCtx, row.id))?.state).toBe('QUEUED');
        if (status === 'ACCEPTED' || status === 'FAILED') await lane.setRequestState(internalCtx, row.id, status);
        else if (status !== 'QUEUED') await lane.setStatus(internalCtx, row.id, status);
        expect((await lane.findById(internalCtx, row.id)).customFields.dispatchStatus ?? null).toBe(status);
        return { apiId: f.id as string, rawId: row.id };
    }
    const stateOf = async (f: { rawId: any }) => (await lane.findById(internalCtx, f.rawId)).state;

    async function expectVetoed(f: { apiId: string; rawId: any }, state: string, reason: RegExp) {
        const before = await stateOf(f);
        for (const [who, client] of actors()) {
            const r = await transitionFulfilment(client, f.apiId, state);
            expect(r.__typename, `${who}: ${before} -> ${state}: ${JSON.stringify(r)}`).toBe('FulfillmentStateTransitionError');
            expect(r.transitionError, `${who}: ${before} -> ${state}`).toMatch(reason);
        }
        expect(await stateOf(f), `${before} -> ${state} must not change the state`).toBe(before);
    }

    it('QUEUED: seller and administrator may each cancel a Pending Fulfillment; every other transition is refused for both', async () => {
        const f1 = await create('QUEUED');
        await expectVetoed(f1, 'Shipped', /managed by the delivery provider/);
        await expectVetoed(f1, 'Delivered', /managed by the delivery provider/);
        expect(await transitionFulfilment(seller(), f1.apiId, 'Cancelled')).toMatchObject({ __typename: 'Fulfillment', state: 'Cancelled' });
        const f2 = await create('QUEUED');
        expect(await transitionFulfilment(admin(), f2.apiId, 'Cancelled')).toMatchObject({ __typename: 'Fulfillment', state: 'Cancelled' });
    });

    const refused: Array<[string | null, RegExp]> = [
        ['ACCEPTED', /Request cancellation/],
        ['CANCEL_REQUESTED', /waiting for the provider/],
        ['FAILED', /resolved by an operator/],
        [null, /dispatch state is unknown/],
        ['SOMETHING-ELSE', /dispatch state is unknown/],
    ];
    for (const [status, reason] of refused) {
        it(`${status === null ? 'null (no status)' : status === 'SOMETHING-ELSE' ? 'an unknown value' : status}: cancel, ship and deliver are refused for seller and administrator, and nothing changes`, async () => {
            const f = await create(status);
            await expectVetoed(f, 'Cancelled', reason);
            await expectVetoed(f, 'Shipped', status === null || status === 'SOMETHING-ELSE' ? /dispatch state is unknown/ : /managed by the delivery provider/);
            await expectVetoed(f, 'Delivered', status === null || status === 'SOMETHING-ELSE' ? /dispatch state is unknown/ : /managed by the delivery provider/);
        });
    }

    it('Shipped and Delivered: people cannot move or cancel; a status the veto cannot explain is refused; the worker moves it, through a transaction copy', async () => {
        const f = await create('ACCEPTED');
        // The worker (trusted marker), inside a transaction (the context is copied), ships it.
        const shipped = await tools.transitionInTransaction(workerCtx, f.rawId, 'Shipped');
        expect(shipped).toMatchObject({ state: 'Shipped' });
        await expectVetoed(f, 'Delivered', /managed by the delivery provider/);
        await expectVetoed(f, 'Cancelled', /managed by the delivery provider/);
        // QUEUED cannot exist on a Shipped Fulfillment: refused as inconsistent, not trusted.
        await lane.setStatus(internalCtx, f.rawId, 'QUEUED');
        await expectVetoed(f, 'Cancelled', /does not match the Fulfillment state/);
        await expectVetoed(f, 'Delivered', /does not match the Fulfillment state/);
        await lane.setStatus(internalCtx, f.rawId, 'ACCEPTED');
        const delivered = await tools.transitionInTransaction(workerCtx, f.rawId, 'Delivered');
        expect(delivered).toMatchObject({ state: 'Delivered' });
        await expectVetoed(f, 'Cancelled', /managed by the delivery provider/);
    });

    it('untrusted and reconstructed contexts are refused; the trusted worker context is allowed', async () => {
        const f = await create('FAILED');
        // Ordinary internal context with no user, and a worker context rebuilt from serialised (job) data.
        const rebuilt = RequestContext.deserialize(workerCtx.serialize());
        for (const [name, ctx] of [['internal context with no user', internalCtx], ['context rebuilt from job data', rebuilt]] as const) {
            const r = await orders.transitionFulfillmentToState(ctx, f.rawId, 'Cancelled');
            expect((r as any).transitionError, name).toMatch(/resolved by an operator|managed by the delivery provider/);
            expect(await stateOf(f), name).toBe('Pending');
        }
        // The trusted worker context, copied inside a transaction, is allowed whatever the status (here FAILED).
        const cancelled = await tools.transitionInTransaction(workerCtx, f.rawId, 'Cancelled');
        expect(cancelled).toMatchObject({ state: 'Cancelled' });
        expect(await stateOf(f)).toBe('Cancelled');
    });
});

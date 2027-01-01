import { ChannelService, RequestContext } from '@vendure/core';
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
import { grantSellerDispatchPermission } from '../../../../test-harness/dispatch-api-helpers';
import { setOrderShippingHandler } from '../../../../test-harness/dispatch-shipping-helpers';
import { readOrderAs, transitionFulfilment } from '../../../../test-harness/stock-helpers';
import { FulfilmentDispatchPlugin } from '../../fulfilment-dispatch.plugin';

/**
 * PR C2a, end to end on PostgreSQL through the Admin API. The production `local-hub` handler is used unchanged; the
 * only test additions are a fixture drop coordinate (no real source exists), zone and enrolment setup through the
 * production operator and seller Admin API, and the shop-location capture the seller does through the real mutation.
 * Proves: a Fulfillment is created only when every eligibility condition holds; every refusal creates neither a
 * Fulfillment nor a request row; the request row is created with the Fulfillment; a person cancels what is still
 * queued, and cannot cancel what a worker is sending; a missing request record fails closed.
 * Run under both ID strategies (E2E_ID_STRATEGY=testing|default).
 */
describe(`PR C2a local-hub eligibility and request creation [ids=${currentIdStrategy()}]`, () => {
    const config = createMarketplaceE2eConfig({}, 3050, [
        FulfilmentDispatchPlugin.init({ enabled: true, dropCoordinateResolver: fixtureDropCoordinateResolver }),
        DispatchTestToolsPlugin,
        DispatchTestLanePlugin,
    ]);
    const { server } = createTestEnvironment(config);
    const SAVE_ZONE = gql`mutation ($input: SaveDispatchZoneInput!) { saveDispatchZone(input: $input) { id } }`;
    const ENABLE_ZONE = gql`
        mutation ($channelId: ID!, $zoneCode: String!, $enabled: Boolean!, $reason: String!) {
            setDispatchZoneEnabled(channelId: $channelId, zoneCode: $zoneCode, enabled: $enabled, reason: $reason) { id }
        }
    `;
    const OPT_IN = gql`mutation { optInToDispatch { channelId } }`;
    const APPROVE = gql`mutation ($channelId: ID!, $reason: String!) { approveDispatchSeller(channelId: $channelId, reason: $reason) { channelId } }`;
    let fx: MarketplaceFixture;
    let tools: DispatchTestToolsService;
    let lane: DispatchTestLaneService;
    let ctx: RequestContext;
    let channelA: any;
    let channelB: any;
    let lineA1: string; // seller A, buyer b1 (pincode 110001)
    let lineB1: string; // seller B, buyer b1
    let lineA2: string; // seller A, buyer b2 (pincode 400001)
    let sellerOrderA1: string; // the seller Order that holds lineA1

    const A = () => fx.sellers.A.admin;
    const B = () => fx.sellers.B.admin;
    const admin = () => fx.superAdmin;

    const NEAR = { latitude: 28.6304, longitude: 77.2177, coordSource: 'BUYER_PIN' as const }; // about 2 km from the shop
    const FAR = { latitude: 28.7041, longitude: 77.1025, coordSource: 'BUYER_PIN' as const }; // about 13 km

    beforeAll(async () => {
        await server.init({ initialData: INITIAL_DATA, customerCount: 0 });
        fx = await buildMarketplaceFixture(config, server, { readiness: 'defer' });
        tools = server.app.get(DispatchTestToolsService);
        lane = server.app.get(DispatchTestLaneService);
        const channels = server.app.get(ChannelService);
        const channel = await channels.getDefaultChannel();
        ctx = new RequestContext({ apiType: 'admin', channel, isAuthorized: true, authorizedAsOwnerOnly: false });
        const all = (await channels.findAll(ctx)).items;
        channelA = all.find(c => c.code === fx.sellers.A.channelCode)!;
        channelB = all.find(c => c.code === fx.sellers.B.channelCode)!;

        // Seller A: shop location captured through the real mutation. Seller B has a pickup profile but no location yet.
        await A().query(
            gql`mutation ($input: SetSellerPickupCoordinatesInput!) { setMySellerPickupCoordinates(input: $input) { hasPickupPoint } }`,
            { input: { latitude: 28.6139, longitude: 77.209, accuracyM: 8 } },
        );

        let lastSellerOrderId = '';
        const sellerLine = async (paid: any, sellerKey: 'A' | 'B', sku: string) => {
            const agg = await readOrder(admin(), paid.id);
            const so = agg.sellerOrders.find((o: any) => o.channels.some((c: any) => c.code === fx.sellers[sellerKey].channelCode));
            // ADR-017 section 8 item 1: orders must have been placed with a ShippingMethod mapped to local-hub.
            // (The mapping test below flips this and back; every other test runs with it in place.)
            await setOrderShippingHandler(admin(), fx.sellers[sellerKey].admin, so.id, 'local-hub');
            lastSellerOrderId = so.id;
            const order = await readOrderAs(fx.sellers[sellerKey].admin, so.id);
            return order.lines.find((l: any) => l.productVariant.sku === sku).id as string;
        };
        await resetCart(fx.buyers.b1.shop);
        const one = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [{ sku: 'A-PHYS-1', quantity: 8 }, { sku: 'B-PHYS-1', quantity: 2 }]);
        expect(one.stoppedAt).toBeUndefined();
        const paid1 = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        lineA1 = await sellerLine(paid1, 'A', 'A-PHYS-1');
        sellerOrderA1 = lastSellerOrderId;
        lineB1 = await sellerLine(paid1, 'B', 'B-PHYS-1');
        await resetCart(fx.buyers.b2.shop);
        const two = await checkoutUpToPayment(fx, fx.buyers.b2, 'b2', [{ sku: 'A-PHYS-1', quantity: 1 }]);
        expect(two.stoppedAt).toBeUndefined();
        const paid2 = await pay(fx.buyers.b2.shop, fx.paymentMethodCode);
        lineA2 = await sellerLine(paid2, 'A', 'A-PHYS-1');
    }, 400_000);
    afterAll(async () => {
        dispatchDropFixture.coordinate = null;
        await server.destroy();
    });

    /** Tries to create a `local-hub` Fulfillment for one unit of a line, as `client`. Returns the mutation result. */
    const tryCreate = async (client: any, orderLineId: string) =>
        (
            await client.query(
                gql`
                    mutation ($input: FulfillOrderInput!) {
                        addFulfillmentToOrder(input: $input) {
                            __typename
                            ... on Fulfillment { id state method }
                            ... on CreateFulfillmentError { errorCode message fulfillmentHandlerError }
                            ... on ErrorResult { errorCode message }
                        }
                    }
                `,
                { input: { lines: [{ orderLineId, quantity: 1 }], handler: { code: 'local-hub', arguments: [] } } },
            )
        ).addFulfillmentToOrder;

    const counts = async () => ({ fulfilments: await tools.countLocalHubFulfillments(ctx), requests: await tools.countRequests(ctx) });
    /** Asserts a refusal: a CreateFulfillmentError with the given text, and nothing created. */
    async function expectRefused(client: any, line: string, text: RegExp) {
        const before = await counts();
        const r = await tryCreate(client, line);
        expect(r.__typename, JSON.stringify(r)).toBe('CreateFulfillmentError');
        expect(r.fulfillmentHandlerError).toMatch(text);
        expect(await counts()).toEqual(before);
    }

    it('seeding: with no zone, no enrolment and no switch it is refused; each missing piece is reported in turn', async () => {
        await expectRefused(A(), lineA1, /not switched on for your shop/); // no enabled zone
        // The zone and the enrolment are made through the production operator and seller Admin API.
        const apiChannelA = fx.sellers.A.channelId;
        await admin().query(SAVE_ZONE, { input: { channelId: apiChannelA, zoneCode: 'zone-a', pincodeAllowlist: ['110001'], reason: 'e2e seeding' } });
        await admin().query(ENABLE_ZONE, { channelId: apiChannelA, zoneCode: 'zone-a', enabled: true, reason: 'e2e seeding' });
        await expectRefused(A(), lineA1, /has not opted in/);
        await grantSellerDispatchPermission(admin(), apiChannelA);
        await A().query(OPT_IN);
        await expectRefused(A(), lineA1, /not yet been approved/);
        await admin().query(APPROVE, { channelId: apiChannelA, reason: 'e2e seeding' });
        dispatchDropFixture.coordinate = NEAR;
    });

    it('the order shipping method must be mapped to local-hub: with everything else in place, another handler is refused', async () => {
        // Zone, opt-in, approval, pickup point and drop coordinate all hold (previous test), so only the mapping is wrong.
        await setOrderShippingHandler(admin(), A(), sellerOrderA1, 'manual-fulfillment');
        try {
            await expectRefused(A(), lineA1, /not placed with a local hub delivery option/);
        } finally {
            // Mapped again: the next test is the positive control, the very same order creating its Fulfillment.
            await setOrderShippingHandler(admin(), A(), sellerOrderA1, 'local-hub');
        }
    });

    it('an eligible order creates the Fulfillment as QUEUED and its request row in the same step', async () => {
        const r = await tryCreate(A(), lineA1);
        expect(r, JSON.stringify(r)).toMatchObject({ __typename: 'Fulfillment', state: 'Pending', method: 'local-hub' });
        const f = await lane.findLatest(ctx);
        expect(f.customFields.dispatchStatus).toBe('QUEUED');
        const row = await tools.findRequest(ctx, f.id);
        expect(row).toMatchObject({
            state: 'QUEUED',
            attempt: 1,
            provider: 'local-hub',
            sendAttempts: 0,
            providerReference: null,
            lockedUntil: null,
            zoneCode: 'zone-a',
            maxDistanceKm: 7,
            pincodeAllowlist: ['110001'],
        });
        expect(String(row!.channelId)).toBe(String(channelA.id));
        expect(row!.dispatchRequestId).toMatch(/^dr_[0-9a-f-]{36}$/);
        expect(row!.distanceMetres).toBeGreaterThan(1500);
        expect(row!.distanceMetres).toBeLessThan(3000);
        expect(await counts()).toEqual({ fulfilments: 1, requests: 1 });
    });

    it('the global switch is a live kill switch: off refuses at once, on resumes', async () => {
        const options = (FulfilmentDispatchPlugin as unknown as { options: { enabled: boolean } }).options;
        options.enabled = false;
        try {
            await expectRefused(A(), lineA1, /not available yet/);
        } finally {
            options.enabled = true;
        }
        const r = await tryCreate(A(), lineA1);
        expect(r.__typename).toBe('Fulfillment');
        expect((await counts()).requests).toBe(2);
    });

    it('a zone switched off, or another Channel\'s zone, does not serve this seller', async () => {
        await tools.setZoneEnabled(ctx, channelA.id, 'zone-a', false);
        await tools.insertZone(ctx, channelB.id, 'zone-b', ['110001']); // enabled, but for seller B
        await expectRefused(A(), lineA1, /not switched on for your shop/);
        await tools.setZoneEnabled(ctx, channelA.id, 'zone-a', true);
    });

    it('a suspended seller is refused, and is served again once reinstated; each change is audited', async () => {
        await tools.suspend(ctx, channelA.id);
        await expectRefused(A(), lineA1, /paused for your shop/);
        await tools.reinstate(ctx, channelA.id);
        expect((await tryCreate(A(), lineA1)).__typename).toBe('Fulfillment');
        expect(await tools.auditActions(ctx, channelA.id)).toEqual(['ZONE_CREATED', 'ZONE_ENABLED', 'OPTED_IN', 'APPROVED', 'SUSPENDED', 'REINSTATED']);
    });

    it('pincodes: the shop and the delivery address must both be on the allowlist', async () => {
        await tools.setZonePincodes(ctx, channelA.id, 'zone-a', ['400001']);
        await expectRefused(A(), lineA1, /Your shop is outside/); // pickup 110001 is not allowed
        await tools.setZonePincodes(ctx, channelA.id, 'zone-a', ['110001']);
        await expectRefused(A(), lineA2, /delivery address is outside/); // buyer b2 is in 400001
    });

    it('no drop coordinate fails closed, and so does a trip over the cap, even when the zone allows more', async () => {
        dispatchDropFixture.coordinate = null;
        await expectRefused(A(), lineA1, /delivery location for this order is not available/);
        dispatchDropFixture.coordinate = FAR;
        await expectRefused(A(), lineA1, /too far/);
        await tools.setZoneMaxDistanceKm(ctx, channelA.id, 'zone-a', 50); // a zone may lower the cap, never raise it
        await expectRefused(A(), lineA1, /too far/);
        await tools.setZoneMaxDistanceKm(ctx, channelA.id, 'zone-a', 7);
        dispatchDropFixture.coordinate = NEAR;
    });

    it('seller B: refused until it has a zone, has opted in, is approved and has a shop location; then served', async () => {
        await tools.setZoneEnabled(ctx, channelB.id, 'zone-b', false);
        await expectRefused(B(), lineB1, /not switched on for your shop/);
        await tools.setZoneEnabled(ctx, channelB.id, 'zone-b', true);
        await expectRefused(B(), lineB1, /has not opted in/);
        await tools.optIn(ctx, channelB.id);
        await expectRefused(B(), lineB1, /not yet been approved/);
        await tools.approve(ctx, channelB.id);
        await expectRefused(B(), lineB1, /pickup profile is incomplete/); // no captured shop location
        await B().query(
            gql`mutation ($input: SetSellerPickupCoordinatesInput!) { setMySellerPickupCoordinates(input: $input) { hasPickupPoint } }`,
            { input: { latitude: 28.6139, longitude: 77.209, accuracyM: 10 } },
        );
        const ok = await tryCreate(B(), lineB1);
        expect(ok.__typename, JSON.stringify(ok)).toBe('Fulfillment');
        const f = await lane.findLatest(ctx);
        expect(String((await tools.findRequest(ctx, f.id))!.channelId)).toBe(String(channelB.id));
    });

    it('a seller cannot dispatch another seller\'s order, and the Super Admin on the default Channel is not a seller shop', async () => {
        const before = await counts();
        await expect(tryCreate(B(), lineA1)).rejects.toThrow(); // the line is not in seller B's Channel
        expect(await counts()).toEqual(before);
        await expectRefused(admin(), lineA1, /from a seller shop/);
    });

    it('cancelling before it is sent: the request is cancelled with the Fulfillment and can never be claimed', async () => {
        const created = await tryCreate(A(), lineA1);
        expect(created.__typename).toBe('Fulfillment');
        const f = await lane.findLatest(ctx);
        const row = (await tools.findRequest(ctx, f.id))!;
        expect(await transitionFulfilment(A(), created.id, 'Cancelled')).toMatchObject({ __typename: 'Fulfillment', state: 'Cancelled' });
        expect((await tools.findRequest(ctx, f.id))!.state).toBe('CANCELLED');
        expect(await tools.claimForSending(ctx, row.dispatchRequestId)).toBe(false);
    });

    it('cancelling while it is being sent is refused for seller and administrator, and nothing changes', async () => {
        const created = await tryCreate(A(), lineA1);
        expect(created.__typename).toBe('Fulfillment');
        const f = await lane.findLatest(ctx);
        const row = (await tools.findRequest(ctx, f.id))!;
        expect(await tools.claimForSending(ctx, row.dispatchRequestId)).toBe(true); // a worker has taken it
        const apiId = created.id as string;
        for (const client of [A(), admin()]) {
            const r = await transitionFulfilment(client, apiId, 'Cancelled');
            expect(r.__typename).toBe('FulfillmentStateTransitionError');
            expect(r.transitionError).toMatch(/being sent to the provider right now/);
        }
        const after = (await tools.findRequest(ctx, f.id))!;
        expect(after.state).toBe('SENDING');
        expect(after.sendAttempts).toBe(1);
        expect((await lane.findById(ctx, f.id)).state).toBe('Pending');
        expect((await lane.findById(ctx, f.id)).customFields.dispatchStatus).toBe('QUEUED'); // SENDING is shown as QUEUED
    });

    it('a local-hub Fulfillment with no request record cannot be cancelled by a person (fails closed)', async () => {
        const created = await tryCreate(A(), lineA1);
        expect(created.__typename).toBe('Fulfillment');
        const f = await lane.findLatest(ctx);
        await tools.deleteRequest(ctx, f.id);
        const r = await transitionFulfilment(A(), created.id, 'Cancelled');
        expect(r.__typename).toBe('FulfillmentStateTransitionError');
        expect(r.transitionError).toMatch(/no dispatch record/);
        expect((await lane.findById(ctx, f.id)).state).toBe('Pending');
    });

    it('a person still cannot ship or deliver a queued local-hub Fulfillment', async () => {
        const created = await tryCreate(A(), lineA1);
        expect(created.__typename).toBe('Fulfillment');
        const apiId = created.id as string;
        for (const state of ['Shipped', 'Delivered']) {
            const r = await transitionFulfilment(A(), apiId, state);
            expect(r.__typename).toBe('FulfillmentStateTransitionError');
            expect(r.transitionError).toMatch(/managed by the delivery provider/);
        }
    });
});

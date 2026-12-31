import { ChannelService, RequestContext } from '@vendure/core';
import { createTestEnvironment } from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { checkoutUpToPayment, pay, readOrder, resetCart } from '../../../../test-harness/checkout-helpers';
import { createMarketplaceE2eConfig, currentIdStrategy } from '../../../../test-harness/marketplace-e2e-config';
import { buildMarketplaceFixture, INITIAL_DATA, MarketplaceFixture } from '../../../../test-harness/marketplace-fixture';
import { addManualFulfilment, readOrderAs, transitionFulfilment } from '../../../../test-harness/stock-helpers';
import { DispatchTestToolsPlugin, DispatchTestToolsService } from '../../../../test-harness/dispatch-test-lane.plugin';
import { FulfilmentDispatchPlugin } from '../../fulfilment-dispatch.plugin';

/**
 * Production-configuration guard (PR B plan section 3.3 item 5, kept and widened in PR C2a). `FulfilmentDispatchPlugin`
 * is registered as `vendure-config.ts` does: the global switch is OFF and there is no drop-coordinate source. The only
 * addition is `DispatchTestToolsPlugin`, which replaces nothing and exists because e2e specs may not import the
 * database connection. Run under both ID strategies.
 *
 * Proves that registering the `local-hub` handler, selecting it on a shipping method (the Dashboard "Fulfillment
 * handler" dropdown), and even seeding an enabled zone and an approved enrolment cannot create a Fulfillment or a
 * dispatch request while the switch is off, that `manual-fulfillment` is unaffected, and that `dispatchStatus` is
 * read-only and not in the Shop API.
 */
describe(`local-hub production guard, switch off [ids=${currentIdStrategy()}]`, () => {
    const config = createMarketplaceE2eConfig({}, 3050, [FulfilmentDispatchPlugin.init({ enabled: false }), DispatchTestToolsPlugin]);
    const { server } = createTestEnvironment(config);
    let fx: MarketplaceFixture;
    let sellerOrderId: string;
    let lines: Record<string, string>;

    const seller = () => fx.sellers.A.admin;
    const admin = () => fx.superAdmin;

    beforeAll(async () => {
        await server.init({ initialData: INITIAL_DATA, customerCount: 0 });
        fx = await buildMarketplaceFixture(config, server, { readiness: 'defer' });
        await resetCart(fx.buyers.b1.shop);
        const { stoppedAt } = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [{ sku: 'A-PHYS-1', quantity: 3 }]);
        expect(stoppedAt).toBeUndefined();
        const paid = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        const agg = await readOrder(admin(), paid.id);
        sellerOrderId = agg.sellerOrders.find((o: any) => o.channels.some((c: any) => c.code === fx.sellers.A.channelCode)).id;
        const order = await readOrderAs(seller(), sellerOrderId);
        lines = Object.fromEntries(order.lines.map((l: any) => [l.productVariant.sku, l.id]));
    }, 300_000);
    afterAll(async () => {
        await server.destroy();
    });

    const tryLocalHub = (client: any) =>
        client.query(
            gql`
                mutation ($input: FulfillOrderInput!) {
                    addFulfillmentToOrder(input: $input) {
                        __typename
                        ... on Fulfillment { id state }
                        ... on CreateFulfillmentError { errorCode message fulfillmentHandlerError }
                        ... on ErrorResult { errorCode message }
                    }
                }
            `,
            { input: { lines: [{ orderLineId: lines['A-PHYS-1'], quantity: 1 }], handler: { code: 'local-hub', arguments: [] } } },
        );
    const fulfilmentCount = async () => (await readOrderAs(seller(), sellerOrderId)).fulfillments.length;

    it('registers local-hub beside manual-fulfillment (manual first, so provisioning still picks it)', async () => {
        const res = await admin().query(gql`query { fulfillmentHandlers { code description } }`);
        expect(res.fulfillmentHandlers.map((h: any) => h.code)).toEqual(['manual-fulfillment', 'local-hub']);
    });

    it('refuses creation for a seller and an administrator, and creates no Fulfillment', async () => {
        for (const [who, client] of [['seller', seller()], ['administrator', admin()]] as const) {
            const r = (await tryLocalHub(client)).addFulfillmentToOrder;
            expect(r.__typename, who).toBe('CreateFulfillmentError');
            expect(r.fulfillmentHandlerError, who).toMatch(/not available yet/);
        }
        expect(await fulfilmentCount()).toBe(0);
    });

    it('selecting local-hub on a shipping method (the Dashboard handler dropdown) cannot start a dispatch', async () => {
        const created = await admin().query(
            gql`
                mutation ($input: CreateShippingMethodInput!) {
                    createShippingMethod(input: $input) { id code fulfillmentHandlerCode }
                }
            `,
            {
                input: {
                    code: 'local-hub-dropdown-check',
                    fulfillmentHandler: 'local-hub',
                    checker: { code: 'default-shipping-eligibility-checker', arguments: [{ name: 'orderMinimum', value: '0' }] },
                    calculator: {
                        code: 'default-shipping-calculator',
                        arguments: [
                            { name: 'rate', value: '0' },
                            { name: 'includesTax', value: 'auto' },
                            { name: 'taxRate', value: '0' },
                        ],
                    },
                    translations: [{ languageCode: 'en', name: 'Local hub check', description: '' }],
                },
            },
        );
        expect(created.createShippingMethod.fulfillmentHandlerCode).toBe('local-hub');
        // Fulfilling with that handler is still refused, and nothing was created.
        const r = (await tryLocalHub(seller())).addFulfillmentToOrder;
        expect(r.__typename).toBe('CreateFulfillmentError');
        expect(await fulfilmentCount()).toBe(0);
    });

    it('with the global switch off, an enabled zone and an approved enrolment still do not make the handler usable', async () => {
        const channels = server.app.get(ChannelService);
        const channel = await channels.getDefaultChannel();
        const ctx = new RequestContext({ apiType: 'admin', channel, isAuthorized: true, authorizedAsOwnerOnly: false });
        const tools = server.app.get(DispatchTestToolsService);
        const sellerChannel = (await channels.findAll(ctx)).items.find(c => c.code === fx.sellers.A.channelCode)!;
        await tools.insertEnabledZone(ctx, sellerChannel.id, 'guard-zone', ['110001']);
        await tools.optIn(ctx, sellerChannel.id);
        await tools.approve(ctx, sellerChannel.id);
        const r = (await tryLocalHub(seller())).addFulfillmentToOrder;
        expect(r.__typename).toBe('CreateFulfillmentError');
        expect(r.fulfillmentHandlerError).toMatch(/not available yet/);
        expect(await tools.countLocalHubFulfillments(ctx)).toBe(0);
        expect(await tools.countRequests(ctx)).toBe(0);
    });

    it('manual-fulfillment is unchanged beside it: Pending, Shipped, Delivered', async () => {
        const f = await addManualFulfilment(seller(), [{ orderLineId: lines['A-PHYS-1'], quantity: 1 }], 'PRB-GUARD-1');
        expect(f).toMatchObject({ __typename: 'Fulfillment', state: 'Pending' });
        expect(await transitionFulfilment(seller(), f.id, 'Shipped')).toMatchObject({ state: 'Shipped' });
        expect(await transitionFulfilment(seller(), f.id, 'Delivered')).toMatchObject({ state: 'Delivered' });
    });

    it('dispatchStatus is not in the Shop API and is not writable through any Admin API input', async () => {
        const schemaQuery = gql`query { __schema { types { name kind fields { name } inputFields { name } } } }`;
        const shop = (await fx.buyers.b1.shop.query(schemaQuery)).__schema.types;
        const shopHits = shop.filter((t: any) => [...(t.fields ?? []), ...(t.inputFields ?? [])].some((f: any) => f.name === 'dispatchStatus'));
        expect(shopHits.map((t: any) => t.name)).toEqual([]);

        const adminTypes = (await admin().query(schemaQuery)).__schema.types;
        const hits = adminTypes.filter((t: any) => [...(t.fields ?? []), ...(t.inputFields ?? [])].some((f: any) => f.name === 'dispatchStatus'));
        // Readable on the Admin API's Fulfillment custom fields, and in no input type.
        expect(hits.map((t: any) => `${t.kind}:${t.name}`)).toEqual(['OBJECT:FulfillmentCustomFields']);
    });
});

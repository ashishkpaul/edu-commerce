import { createTestEnvironment, SimpleGraphQLClient } from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addItem, checkoutUpToPayment, pay, readOrder, variantId } from '../../../../test-harness/checkout-helpers';
import { newClient } from '../../../../test-harness/e2e-clients';
import { finding, observe } from '../../../../test-harness/e2e-report';
import { attempt, outcomeOf, recordDenial } from '../../../../test-harness/isolation-helpers';
import { createMarketplaceE2eConfig, currentIdStrategy } from '../../../../test-harness/marketplace-e2e-config';
import {
    buildMarketplaceFixture,
    BUYER_PASSWORD,
    INITIAL_DATA,
    MarketplaceFixture,
    SELLER_PASSWORD,
} from '../../../../test-harness/marketplace-fixture';
import { addManualFulfilment, readOrderAs, stockOf } from '../../../../test-harness/stock-helpers';

/**
 * B3: Channel isolation. Plan: docs/testing/PR-B-BASELINE-TEST-PLAN.md section 6.
 * Every denied case names its mechanism, has a control that proves that mechanism, and re-reads the state.
 */
describe(`B3 channel isolation [ids=${currentIdStrategy()}]`, () => {
    const config = createMarketplaceE2eConfig();
    const { server } = createTestEnvironment(config);
    let fx: MarketplaceFixture;
    // Orders created once: b1 buys from A and B; b2 buys from A only.
    let mixed: { aggregateId: string; aOrderId: string; bOrderId: string };
    let aOnly: { aggregateId: string; aOrderId: string };

    const uniq = <T,>(xs: T[]) => [...new Set(xs)];
    const aProducts = () => uniq(Object.values(fx.sellers.A.variants).map(v => v.productId));
    const bProducts = () => uniq(Object.values(fx.sellers.B.variants).map(v => v.productId));
    
    /** Seller A's own administrator session, scoped to another Channel's token. */
    async function adminOnChannel(seller: 'A' | 'B', channelOf: 'A' | 'B' | 'default'): Promise<SimpleGraphQLClient> {
        const token = channelOf === 'default' ? fx.defaultToken : fx.sellers[channelOf].channelToken;
        const c = newClient(config, 'admin', token);
        const login = await c.asUserWithCredentials(fx.sellers[seller].email, SELLER_PASSWORD).then(() => 'ok', (e: Error) => e.message);
        if (login !== 'ok') observe('B3.login', { seller, channelOf, login });
        // SimpleGraphQLClient replaces the Channel token with the user's first Channel after login; put ours back.
        c.setChannelToken(token);
        // The client must really send the Channel under test (activeChannel itself is refused outside A's Channels).
        expect((c as unknown as { headers: Record<string, string> }).headers[config.apiOptions.channelTokenKey as string]).toBe(token);
        return c;
    }
    const shopFor = async (token: string, buyer?: 'b1' | 'b2') => {
        const c = newClient(config, 'shop', token);
        if (buyer) await c.asUserWithCredentials(fx.buyers[buyer].email, BUYER_PASSWORD);
        return c;
    };
    const ids = (items: Array<{ id: string }>) => items.map(i => i.id).sort();

    beforeAll(async () => {
        await server.init({ initialData: INITIAL_DATA, customerCount: 0 });
        fx = await buildMarketplaceFixture(config, server, { readiness: 'apply' });

        const co1 = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [
            { sku: 'A-PHYS-1', quantity: 1 },
            { sku: 'B-PHYS-1', quantity: 1 },
        ]);
        expect(co1.stoppedAt).toBeUndefined();
        const p1 = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        const agg1 = await readOrder(fx.superAdmin, p1.id);
        const byCh = (code: string) => agg1.sellerOrders.find((o: any) => o.channels.some((c: any) => c.code === code)).id;
        mixed = { aggregateId: agg1.id, aOrderId: byCh(fx.sellers.A.channelCode), bOrderId: byCh(fx.sellers.B.channelCode) };

        const co2 = await checkoutUpToPayment(fx, fx.buyers.b2, 'b2', [{ sku: 'A-PHYS-1', quantity: 1 }]);
        expect(co2.stoppedAt).toBeUndefined();
        const p2 = await pay(fx.buyers.b2.shop, fx.paymentMethodCode);
        const agg2 = await readOrder(fx.superAdmin, p2.id);
        aOnly = { aggregateId: agg2.id, aOrderId: agg2.sellerOrders[0].id };
    }, 300_000);
    afterAll(async () => {
        await server.destroy();
    });

    const PRODUCTS = gql`query { products(options: { take: 100 }) { items { id } } }`;

    it('B3.1 read products', async () => {
        // Allowed
        const a = await fx.sellers.A.admin.query(PRODUCTS);
        expect(ids(a.products.items)).toEqual([...aProducts()].sort());
        const all = await fx.superAdmin.query(PRODUCTS);
        expect(all.products.items.length).toBe(aProducts().length + bProducts().length + uniq(Object.values(fx.sellers.U.variants).map(v => v.productId)).length);

        // Denied 1: A's session with B's Channel token
        const crossToken = await adminOnChannel('A', 'B');
        const denied1 = await attempt(crossToken, PRODUCTS);
        expect(denied1.ok).toBe(false);
        expect(denied1.code).toBe('FORBIDDEN');
        recordDenial('B3.1a', 'PERMISSION', { outcome: outcomeOf(denied1) }, 'same call with A\'s own Channel token returns A\'s products; B\'s admin with B\'s token returns B\'s products');
        const bOwn = await fx.sellers.B.admin.query(PRODUCTS);
        expect(ids(bOwn.products.items)).toEqual([...bProducts()].sort());

        // Denied 2: B's product by ID in Channel A
        const bProductId = bProducts()[0];
        const denied2 = await attempt(fx.sellers.A.admin, gql`query($id: ID!){ product(id:$id){ id } }`, { id: bProductId });
        expect(denied2.ok && denied2.data.product).toBeFalsy();
        recordDenial('B3.1b', 'CHANNEL_CONTEXT', { outcome: outcomeOf(denied2, d => d.product === null) }, 'B\'s admin reads the same product ID through Channel B');
        const control = await fx.sellers.B.admin.query(gql`query($id: ID!){ product(id:$id){ id } }`, { id: bProductId });
        expect(control.product.id).toBe(bProductId);
    });

    it('B3.2 write products', async () => {
        const aProductId = aProducts()[0];
        const bProductId = bProducts()[0];
        const rename = gql`mutation($input: UpdateProductInput!){ updateProduct(input:$input){ id translations { languageCode name } } }`;
        const nameOf = async (client: SimpleGraphQLClient, id: string) =>
            (await client.query(gql`query($id: ID!){ product(id:$id){ translations { name } } }`, { id })).product.translations[0].name;

        // Allowed
        const ok = await attempt(fx.sellers.A.admin, rename, { input: { id: aProductId, translations: [{ languageCode: 'en', name: 'Alpha renamed by A' }] } });
        expect(ok.ok).toBe(true);
        expect(await nameOf(fx.sellers.A.admin, aProductId)).toBe('Alpha renamed by A');

        // Denied 1: B's product, ID known, in Channel A
        const beforeB = await nameOf(fx.sellers.B.admin, bProductId);
        const denied1 = await attempt(fx.sellers.A.admin, rename, { input: { id: bProductId, translations: [{ languageCode: 'en', name: 'hijacked' }] } });
        expect(denied1.ok).toBe(false);
        recordDenial('B3.2a', 'CHANNEL_CONTEXT', { outcome: outcomeOf(denied1) }, 'A renames A\'s own product with the same mutation (succeeds above)');
        expect(await nameOf(fx.sellers.B.admin, bProductId)).toBe(beforeB);

        // Denied 2: create a product using B's Channel token
        const countB = async () => (await fx.sellers.B.admin.query(PRODUCTS)).products.items.length;
        const before = await countB();
        const crossToken = await adminOnChannel('A', 'B');
        const denied2 = await attempt(crossToken, gql`mutation($input: CreateProductInput!){ createProduct(input:$input){ id } }`, {
            input: { translations: [{ languageCode: 'en', name: 'Injected', slug: 'injected-by-a', description: '' }] },
        });
        expect(denied2.ok).toBe(false);
        expect(denied2.code).toBe('FORBIDDEN');
        recordDenial('B3.2b', 'PERMISSION', { outcome: outcomeOf(denied2) }, 'A has no role in Channel B; A\'s create in Channel A is allowed by the same permission');
        expect(await countB()).toBe(before);
    });

    it('B3.3 read orders', async () => {
        const read = gql`query($id: ID!){ order(id:$id){ id type } }`;
        // Allowed
        expect((await fx.sellers.A.admin.query(read, { id: mixed.aOrderId })).order.id).toBe(mixed.aOrderId);
        // Denied: B's seller Order and the aggregate, by ID, in Channel A
        for (const [label, id, control] of [
            ['B3.3a', mixed.bOrderId, () => fx.sellers.B.admin.query(read, { id: mixed.bOrderId })],
            ['B3.3b', mixed.aggregateId, () => fx.superAdmin.query(read, { id: mixed.aggregateId })],
        ] as const) {
            const denied = await attempt(fx.sellers.A.admin, read, { id });
            expect(denied.ok ? denied.data.order : null).toBeNull();
            recordDenial(label, 'CHANNEL_CONTEXT', { outcome: outcomeOf(denied, d => d.order === null) }, 'the owner (seller B / Super Admin in the Default Channel) reads the same ID');
            expect((await control()).order.id).toBe(id);
        }
    });

    it('B3.4 write orders and fulfilments', async () => {
        const bLines = (await readOrderAs(fx.sellers.B.admin, mixed.bOrderId)).lines;
        const aggLines = (await readOrderAs(fx.superAdmin, mixed.aggregateId)).lines;
        // Denied first (so the allowed fulfilment cannot influence them)
        const stockB = await stockOf(fx, 'B-PHYS-1');
        const deniedB = await attempt(fx.sellers.A.admin, gql`mutation($input: FulfillOrderInput!){ addFulfillmentToOrder(input:$input){ __typename ... on ErrorResult { message } } }`, {
            input: { lines: [{ orderLineId: bLines[0].id, quantity: 1 }], handler: { code: 'manual-fulfillment', arguments: [{ name: 'method', value: 'x' }, { name: 'trackingCode', value: 'x' }] } },
        });
        const deniedAgg = await attempt(fx.sellers.A.admin, gql`mutation($input: FulfillOrderInput!){ addFulfillmentToOrder(input:$input){ __typename ... on ErrorResult { message } } }`, {
            input: { lines: [{ orderLineId: aggLines[0].id, quantity: 1 }], handler: { code: 'manual-fulfillment', arguments: [{ name: 'method', value: 'x' }, { name: 'trackingCode', value: 'x' }] } },
        });
        for (const [label, d] of [['B3.4a', deniedB], ['B3.4b', deniedAgg]] as const) {
            const refused = !d.ok || d.data.addFulfillmentToOrder.__typename !== 'Fulfillment';
            expect(refused).toBe(true);
            expect(d.ok ? 'result' : d.code).toBe('ENTITY_NOT_FOUND');
            recordDenial(label, 'CHANNEL_CONTEXT', { outcome: d.ok ? `result ${d.data.addFulfillmentToOrder.__typename}` : `error ${d.code}: ${d.message}` }, 'the owner fulfils its own seller Order lines with the same mutation (allowed case below)');
        }
        expect((await readOrderAs(fx.sellers.B.admin, mixed.bOrderId)).fulfillments).toEqual([]);
        expect((await readOrderAs(fx.superAdmin, mixed.aggregateId)).fulfillments).toEqual([]);
        expect((await stockOf(fx, 'B-PHYS-1')).stockAllocated).toBe(stockB.stockAllocated);

        // Allowed: A fulfils A's own seller Order
        const aLines = (await readOrderAs(fx.sellers.A.admin, mixed.aOrderId)).lines;
        const ok = await addManualFulfilment(fx.sellers.A.admin, [{ orderLineId: aLines[0].id, quantity: 1 }]);
        expect(ok.__typename).toBe('Fulfillment');
        expect((await readOrderAs(fx.sellers.A.admin, mixed.aOrderId)).fulfillments).toHaveLength(1);
    });

    it('B3.5 read customers (OBSERVATION of what Channel assignment lets each seller see)', async () => {
        const CUSTOMERS = gql`query { customers(options: { take: 100 }) { items { emailAddress } } }`;
        const emails = (r: Awaited<ReturnType<typeof attempt<any>>>) => (r.ok ? r.data.customers.items.map((c: any) => c.emailAddress).sort() : r.code);
        const seenByA = emails(await attempt(fx.sellers.A.admin, CUSTOMERS));
        const seenByB = emails(await attempt(fx.sellers.B.admin, CUSTOMERS));
        const seenBySuper = emails(await attempt(fx.superAdmin, CUSTOMERS));
        observe('B3.5', { b1: fx.buyers.b1.email, b2: fx.buyers.b2.email, seenByA, seenByB, seenBySuper });
        // Observed: seller roles hold no customer permission, so the query is refused for both sellers.
        expect(seenByA).toBe('FORBIDDEN');
        expect(seenByB).toBe('FORBIDDEN');
        expect(seenBySuper).toEqual(expect.arrayContaining([fx.buyers.b1.email, fx.buyers.b2.email]));
        recordDenial('B3.5', 'PERMISSION', { outcome: 'error FORBIDDEN (seller A and seller B)' }, 'Super Admin lists both customers in the same query shape');
        observe('B3.5-difference', { planExpected: 'A sees customers who ordered from A via Channel assignment', observed: 'sellers cannot read customers at all (no ReadCustomer permission in the seller Role); customer assignment is therefore not exercisable through the Admin API', status: 'open: confirm this is intended' });
    });

    it('B3.6 stock', async () => {
        const LOCS = gql`query { stockLocations(options: { take: 50 }) { items { id name } } }`;
        const a = await fx.sellers.A.admin.query(LOCS);
        const b = await fx.sellers.B.admin.query(LOCS);
        observe('B3.6', { a: a.stockLocations.items.map((l: any) => l.name), b: b.stockLocations.items.map((l: any) => l.name) });
        const bLocIds = b.stockLocations.items.map((l: any) => l.id);
        expect(a.stockLocations.items.length).toBeGreaterThan(0);
        for (const id of bLocIds) expect(a.stockLocations.items.map((l: any) => l.id)).not.toContain(id);

        const deniedRead = await attempt(fx.sellers.A.admin, gql`query($id: ID!){ stockLocation(id:$id){ id name } }`, { id: bLocIds[0] });
        expect(deniedRead.ok ? deniedRead.data.stockLocation : null).toBeNull();
        recordDenial('B3.6a', 'CHANNEL_CONTEXT', { outcome: outcomeOf(deniedRead, d => d.stockLocation === null) }, 'B reads the same stock location ID in Channel B');
        expect((await fx.sellers.B.admin.query(gql`query($id: ID!){ stockLocation(id:$id){ id } }`, { id: bLocIds[0] })).stockLocation.id).toBe(bLocIds[0]);

        const before = await stockOf(fx, 'B-PHYS-1');
        const deniedWrite = await attempt(fx.sellers.A.admin, gql`mutation($input: [UpdateProductVariantInput!]!){ updateProductVariants(input:$input){ id } }`, {
            input: [{ id: variantId(fx, 'B-PHYS-1'), stockOnHand: 9999 }],
        });
        expect(deniedWrite.ok ? deniedWrite.data.updateProductVariants.filter(Boolean).length : 0).toBe(0);
        recordDenial('B3.6b', 'CHANNEL_CONTEXT', { outcome: outcomeOf(deniedWrite) }, 'B updates its own variant\'s stock in Channel B (not executed here: B3.2 shows the same-permission write is allowed)');
        expect(await stockOf(fx, 'B-PHYS-1')).toEqual(before);
    });

    it('B3.7 seller and Channel administration is portal-only', async () => {
        const counts = async () => ({
            sellers: (await fx.superAdmin.query(gql`query { sellers { totalItems } }`)).sellers.totalItems,
            channels: (await fx.superAdmin.query(gql`query { channels { totalItems } }`)).channels.totalItems,
            admins: (await fx.superAdmin.query(gql`query { administrators { totalItems } }`)).administrators.totalItems,
        });
        const before = await counts();
        expect(before.sellers).toBeGreaterThan(0); // Allowed: Super Admin reads Sellers and Channels
        const calls: Array<[string, ReturnType<typeof gql>, Record<string, unknown>]> = [
            ['updateSeller', gql`mutation($input: UpdateSellerInput!){ updateSeller(input:$input){ id } }`, { input: { id: fx.sellers.B.sellerId, name: 'hijacked' } }],
            ['createChannel', gql`mutation($input: CreateChannelInput!){ createChannel(input:$input){ __typename } }`, { input: { code: 'rogue', token: 'rogue-token', defaultLanguageCode: 'en', pricesIncludeTax: false, defaultCurrencyCode: 'INR', availableCurrencyCodes: ['INR'], defaultTaxZoneId: fx.zoneId, defaultShippingZoneId: fx.zoneId } }],
            ['createAdministrator', gql`mutation($input: CreateAdministratorInput!){ createAdministrator(input:$input){ id } }`, { input: { firstName: 'R', lastName: 'G', emailAddress: 'rogue@example.test', password: 'Rogue-pass-1', roleIds: [] } }],
            ['approveSeller', gql`mutation($id: ID!){ approveSeller(sellerId:$id){ status } }`, { id: fx.sellers.B.sellerId }],
        ];
        for (const [name, doc, vars] of calls) {
            const d = await attempt(fx.sellers.A.admin, doc, vars);
            expect(d.ok).toBe(false);
            expect(d.code).toBe('FORBIDDEN');
            recordDenial(`B3.7 ${name}`, 'PERMISSION', { outcome: outcomeOf(d) }, 'Super Admin holds the permission (reads in this test; portal-only writes are exercised in B0/B3.13)');
        }
        expect(await counts()).toEqual(before);
        const sellerB = (await fx.superAdmin.query(gql`query($id: ID!){ seller(id:$id){ name } }`, { id: fx.sellers.B.sellerId })).seller.name;
        expect(sellerB).toBe(fx.sellers.B.businessName);
    });

    it('B3.8 seller readiness', async () => {
        const mine = await fx.sellers.A.admin.query(gql`query { mySellerReadiness { status } }`);
        const mineB = await fx.sellers.B.admin.query(gql`query { mySellerReadiness { status } }`);
        expect(mine.mySellerReadiness.status).toBe('ACTIVE');
        expect(mineB.mySellerReadiness.status).toBe('ACTIVE');
        const queue = gql`query { sellerVerificationQueue { sellerId } }`;
        const denied = await attempt(fx.sellers.A.admin, queue);
        expect(denied.ok).toBe(false);
        expect(denied.code).toBe('FORBIDDEN');
        recordDenial('B3.8a', 'PERMISSION', { outcome: outcomeOf(denied) }, 'Super Admin reads the verification queue');
        expect((await fx.superAdmin.query(queue)).sellerVerificationQueue.length).toBeGreaterThan(0);
        // B's readiness through A's session: A's session with B's token
        const crossToken = await adminOnChannel('A', 'B');
        const cross = await attempt(crossToken, gql`query { mySellerReadiness { sellerId status } }`);
        observe('B3.8b', { outcome: outcomeOf(cross) });
        expect(cross.ok).toBe(false);
        recordDenial('B3.8b', 'PERMISSION', { outcome: outcomeOf(cross) }, 'A reads own readiness with A\'s token (above)');
    });

    it('B3.9 Default Channel context', async () => {
        const all = await fx.superAdmin.query(PRODUCTS);
        expect(all.products.items.length).toBeGreaterThan(aProducts().length);
        const crossToken = await adminOnChannel('A', 'default');
        const before = (await fx.superAdmin.query(PRODUCTS)).products.items.length;
        const denied = await attempt(crossToken, gql`mutation($input: CreateProductInput!){ createProduct(input:$input){ id } }`, {
            input: { translations: [{ languageCode: 'en', name: 'In default', slug: 'in-default-by-a', description: '' }] },
        });
        observe('B3.9', { outcome: outcomeOf(denied) });
        expect(denied.ok).toBe(false);
        recordDenial('B3.9', denied.code === 'FORBIDDEN' ? 'PERMISSION' : 'UNATTRIBUTED', { outcome: outcomeOf(denied) }, 'A creates a product through its own Channel (B3.2)');
        expect((await fx.superAdmin.query(PRODUCTS)).products.items.length).toBe(before);
    });

    it('B3.10 buyers', async () => {
        const mineOrders = async (c: SimpleGraphQLClient) => (await c.query(gql`query { activeCustomer { id orders { items { id code } } addresses { id } } }`)).activeCustomer;
        const b1 = await mineOrders(fx.buyers.b1.shop);
        const b2 = await mineOrders(fx.buyers.b2.shop);
        expect(b1.orders.items.map((o: any) => o.id)).toContain(mixed.aggregateId);
        expect(b2.orders.items.map((o: any) => o.id)).not.toContain(mixed.aggregateId);
        const addrIds1 = b1.addresses.map((a: any) => a.id);
        for (const a of b2.addresses) expect(addrIds1).not.toContain(a.id);

        const b1Code = b1.orders.items.find((o: any) => o.id === mixed.aggregateId).code;
        const deniedCode = await attempt(fx.buyers.b2.shop, gql`query($code: String!){ orderByCode(code:$code){ id } }`, { code: b1Code });
        expect(deniedCode.ok ? deniedCode.data.orderByCode : null).toBeNull();
        recordDenial('B3.10a', deniedCode.ok ? 'OWNERSHIP' : (deniedCode.code === 'FORBIDDEN' ? 'OWNERSHIP' : 'UNATTRIBUTED'), { outcome: outcomeOf(deniedCode, d => d.orderByCode === null) }, 'Buyer 1 reads the same code');
        expect((await fx.buyers.b1.shop.query(gql`query($code: String!){ orderByCode(code:$code){ id } }`, { code: b1Code })).orderByCode.id).toBe(mixed.aggregateId);

        const anon = newClient(config, 'shop', fx.defaultToken);
        const anonCustomer = await attempt(anon, gql`query { activeCustomer { id } }`);
        expect(anonCustomer.ok ? anonCustomer.data.activeCustomer : null).toBeNull();
        recordDenial('B3.10b', 'AUTHENTICATION', { outcome: 'activeCustomer is null for an anonymous session' }, 'the logged-in owner reads activeCustomer (above)');
        // Vendure core's default order-by-code access: the code is a bearer secret for a window after placement.
        const anonOrder = await attempt(anon, gql`query($code: String!){ orderByCode(code:$code){ id } }`, { code: b1Code });
        observe('B3.10c', { outcome: outcomeOf(anonOrder, d => d.orderByCode === null) });
        if (anonOrder.ok && anonOrder.data.orderByCode) {
            expect(anonOrder.data.orderByCode.id).toBe(mixed.aggregateId); // only the exact code opens it
            finding('B3.10c', {
                summary: 'An anonymous Shop API session can read a just-placed Order by its code (Vendure core default OrderByCodeAccessStrategy, 2h window).',
                planExpected: 'anonymous reads: no data',
                status: 'open: core default; decide whether the marketplace needs a stricter strategy',
            });
        }
        // What an anonymous holder of the code can read (Shop API Order fields; personal data fields reported by name only).
        const probe = await attempt(anon, gql`query($code: String!){ orderByCode(code:$code){
            code state totalWithTax
            customer { emailAddress phoneNumber firstName lastName }
            shippingAddress { fullName streetLine1 city postalCode phoneNumber }
            billingAddress { fullName streetLine1 }
            payments { state transactionId method }
            fulfillments { trackingCode state }
            lines { quantity productVariant { sku } }
        } }`, { code: b1Code });
        const filled = (o: any, prefix = ''): string[] =>
            Object.entries(o ?? {}).flatMap(([k, v]) =>
                Array.isArray(v) ? (v.length ? [`${prefix}${k}[]`] : [])
                : v && typeof v === 'object' ? filled(v, `${prefix}${k}.`)
                : v !== null && v !== undefined && v !== '' ? [`${prefix}${k}`] : []);
        observe('B3.10c-exposure', { fieldsReturnedToAnonymousHolder: probe.ok ? filled(probe.data.orderByCode) : outcomeOf(probe) });
        // A guessed or malformed code opens nothing.
        const wrong = await attempt(anon, gql`query { orderByCode(code: "NOT-A-REAL-CODE"){ id } }`);
        expect(wrong.ok ? wrong.data.orderByCode : null).toBeNull();
    });

    it('B3.11 Shop API Channel token', async () => {
        const productQuery = gql`query($id: ID!){ product(id:$id){ id } }`;
        const aProduct = aProducts()[0];
        const viaA = await (await shopFor(fx.sellers.A.channelToken)).query(productQuery, { id: aProduct });
        const viaDefault = await (await shopFor(fx.defaultToken)).query(productQuery, { id: aProduct });
        expect(viaA.product.id).toBe(aProduct);
        expect(viaDefault.product.id).toBe(aProduct);
        const viaB = await attempt(await shopFor(fx.sellers.B.channelToken), productQuery, { id: aProduct });
        expect(viaB.ok ? viaB.data.product : null).toBeNull();
        recordDenial('B3.11', 'CHANNEL_CONTEXT', { outcome: outcomeOf(viaB, d => d.product === null) }, 'the same product ID is returned through Channel A and the Default Channel (above)');
    });

    it('B3.12 isolation invariant: no seller owns more than one Channel', async () => {
        const res = await fx.superAdmin.query(gql`query { singleChannelOwnershipViolations { sellerId } }`);
        observe('B3.12', { violations: res.singleChannelOwnershipViolations.length });
        expect(res.singleChannelOwnershipViolations).toEqual([]);
    });

    it('B3.13 seller lifecycle gate (suspend, then reactivate)', async () => {
        const suspend = gql`mutation($id: ID!, $reason: String!){ suspendSeller(sellerId:$id, reason:$reason){ status } }`;
        const reactivate = gql`mutation($id: ID!){ reactivateSeller(sellerId:$id){ status } }`;
        // Denied for a seller; allowed for the Super Admin
        const deniedBySeller = await attempt(fx.sellers.A.admin, suspend, { id: fx.sellers.B.sellerId, reason: 'e2e' });
        expect(deniedBySeller.ok).toBe(false);
        recordDenial('B3.13a', 'PERMISSION', { outcome: outcomeOf(deniedBySeller) }, 'Super Admin suspends the same seller (below)');

        const bBuyer = fx.buyers.b2.shop;
        try {
            const s = await fx.superAdmin.query(suspend, { id: fx.sellers.B.sellerId, reason: 'e2e B3.13' });
            expect(s.suspendSeller.status).toBe('SUSPENDED');

            const refused = await addItem(bBuyer, variantId(fx, 'B-PHYS-1'), 1);
            expect(refused.__typename).toBe('OrderInterceptorError');
            expect(refused.interceptorError).toBe('This seller account is currently suspended.');
            // Control: another seller's line is still accepted
            expect((await addItem(bBuyer, variantId(fx, 'A-PHYS-1'), 1)).__typename).toBe('Order');

            // Existing orders: the plan expected them to stay readable by the suspended seller.
            const read = await attempt(fx.sellers.B.admin, gql`query($id: ID!){ order(id:$id){ id } }`, { id: mixed.bOrderId });
            observe('B3.13', { suspendedSellerReadsOwnOrder: outcomeOf(read, d => d.order === null) });
            expect(read.ok).toBe(false);
            expect(read.code).toBe('FORBIDDEN');
            recordDenial('B3.13b', 'UNATTRIBUTED', { outcome: outcomeOf(read) }, 'suspendSeller revokes the sessions and detaches the Roles in one step, so session loss and permission loss cannot be told apart from this call; the same order was readable before suspension and after reactivation');
            finding('B3.13', {
                summary: 'Suspending a seller detaches its Roles and revokes its sessions, so the seller cannot read its existing orders while suspended.',
                planExpected: 'existing orders remain readable by B',
                status: 'open: confirm intended (it also blocks fulfilment of paid orders during suspension)',
            });
        } finally {
            const r = await fx.superAdmin.query(reactivate, { id: fx.sellers.B.sellerId });
            expect(r.reactivateSeller.status).toBe('ACTIVE');
            // opposite after reactivation
            const ok = await addItem(bBuyer, variantId(fx, 'B-PHYS-1'), 1);
            expect(ok.__typename).toBe('Order');
            // Does reactivation restore the seller's own access? Re-login, then read.
            const again = newClient(config, 'admin');
            const login = await again.asUserWithCredentials(fx.sellers.B.email, SELLER_PASSWORD).then(() => 'ok', (e: Error) => e.message);
            const readAgain = login === 'ok' ? await attempt(again, gql`query($id: ID!){ order(id:$id){ id } }`, { id: mixed.bOrderId }) : undefined;
            observe('B3.13-reactivated', { login, read: readAgain ? outcomeOf(readAgain, d => d.order === null) : null });
            expect(readAgain?.ok).toBe(true);
            expect(readAgain?.data?.order?.id).toBe(mixed.bOrderId);
        }
    });
});

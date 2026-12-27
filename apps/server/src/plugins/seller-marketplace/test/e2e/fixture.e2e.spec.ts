import { createTestEnvironment } from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newClient } from '../../../../test-harness/e2e-clients';
import { finding, internalId, isEncodedId, observe } from '../../../../test-harness/e2e-report';
import { createMarketplaceE2eConfig, currentIdStrategy } from '../../../../test-harness/marketplace-e2e-config';
import {
    buildMarketplaceFixture,
    INITIAL_DATA,
    MarketplaceFixture,
    readSellerFields,
    setPaymentReadiness,
} from '../../../../test-harness/marketplace-fixture';

/**
 * B0: fixture verification and ID-strategy compatibility.
 * Plan: docs/testing/PR-B-BASELINE-TEST-PLAN.md sections 2.3 and 3.
 * Runs once with Vendure's `T_` strategy (default) and once with Vendure's production default
 * (`E2E_ID_STRATEGY=default`); the two runs are separate processes and reported independently.
 */
describe(`B0 fixture and ID compatibility [ids=${currentIdStrategy()}]`, () => {
    const config = createMarketplaceE2eConfig();
    const { server } = createTestEnvironment(config);
    let fx: MarketplaceFixture;
    const testing = currentIdStrategy() === 'testing';

    beforeAll(async () => {
        await server.init({ initialData: INITIAL_DATA, customerCount: 0 });
        fx = await buildMarketplaceFixture(config, server, { readiness: 'defer' });
    }, 240_000);
    afterAll(async () => {
        await server.destroy();
    });

    // ---- fixture verification -------------------------------------------------------------

    it('B0.F1 provisions three sellers through the real application flow, ACTIVE and email-verified', async () => {
        for (const key of ['A', 'B', 'U'] as const) {
            const s = fx.sellers[key];
            const cf = await readSellerFields(fx.superAdmin, s.sellerId);
            expect(cf.status).toBe('ACTIVE');
            expect(cf.emailVerified).toBe(true);
            expect(cf.shippingConfiguredAt).toBeTruthy();
            expect(cf.shipFromPostalCode).toBe('110001');
        }
    });

    it('B0.F2 each seller Channel has a shipping method and a stock location from provisioning', async () => {
        const { shippingMethods, stockLocations } = await fx.superAdmin.query(gql`
            query { shippingMethods { items { id code } } stockLocations { items { id name } } }
        `);
        const codes = shippingMethods.items.map((m: { code: string }) => m.code);
        expect(codes).toEqual(
            expect.arrayContaining([
                'alpha-academy-standard-shipping',
                'beta-books-standard-shipping',
                'unready-institute-standard-shipping',
            ]),
        );
        expect(stockLocations.items.length).toBeGreaterThanOrEqual(3);
    });

    it('B0.F3 readiness: A and B ready, U unready after the deferred build; the helper changes only one field', async () => {
        const readiness = async (key: 'A' | 'B' | 'U') => {
            const { mySellerReadiness } = await fx.sellers[key].admin.query(gql`
                query { mySellerReadiness { canPublishListings canAcceptPrepaidPayments canListPhysicalGoods testIntegrationVerified } }
            `);
            return mySellerReadiness;
        };
        expect((await readiness('A')).canAcceptPrepaidPayments).toBe(true);
        expect((await readiness('B')).canAcceptPrepaidPayments).toBe(true);
        expect((await readiness('U')).canAcceptPrepaidPayments).toBe(false);

        const on = await setPaymentReadiness(fx.superAdmin, fx.sellers.U, true);
        expect(on.changed).toEqual({ testIntegrationVerified: [false, true] });
        const off = await setPaymentReadiness(fx.superAdmin, fx.sellers.U, false);
        expect(off.changed).toEqual({ testIntegrationVerified: [true, false] });
        // No-op call changes nothing.
        const noop = await setPaymentReadiness(fx.superAdmin, fx.sellers.U, false);
        expect(noop.changed).toEqual({});
    });

    it('B0.F4 catalogue: products exist in the right Channel with the planned stock and classification', async () => {
        const { productVariants: variants } = await fx.sellers.A.admin.query(gql`
            query { productVariants { items { sku stockOnHand stockAllocated trackInventory product { customFields { serviceClassification ownerChannelId } } } } }
        `);
        const bySku = Object.fromEntries(variants.items.map((v: any) => [v.sku, v]));
        expect(Object.keys(bySku).sort()).toEqual(['A-PHYS-1', 'A-PHYS-2', 'A-SVC-1']);
        expect(bySku['A-PHYS-1'].stockOnHand).toBe(10);
        expect(bySku['A-PHYS-2'].stockOnHand).toBe(2);
        expect(bySku['A-PHYS-1'].product.customFields.serviceClassification).toBe('PHYSICAL_GOODS');
        expect(bySku['A-SVC-1'].product.customFields.serviceClassification).toBe('PREPAID_SERVICE');
        expect(bySku['A-SVC-1'].trackInventory).toBe('FALSE');
        const b = await fx.sellers.B.admin.query(gql`query { productVariants { items { sku } } }`);
        expect(b.productVariants.items.map((v: any) => v.sku).sort()).toEqual(['B-PHYS-1', 'B-POST-1', 'B-SVC-1']);
    });

    it('B0.F5 buyers can log in on the Default Channel and have a default address', async () => {
        for (const buyer of [fx.buyers.b1, fx.buyers.b2]) {
            const { activeCustomer } = await buyer.shop.query(gql`
                query { activeCustomer { emailAddress addresses { postalCode defaultShippingAddress } } }
            `);
            expect(activeCustomer.emailAddress).toBe(buyer.email);
            expect(activeCustomer.addresses[0].defaultShippingAddress).toBe(true);
        }
    });

    // ---- ID compatibility (plan section 3) ----------------------------------------------------

    it('B0.1 entity IDs at the API boundary follow the active strategy', async () => {
        const ids: Record<string, unknown> = {
            'Seller.A': fx.sellers.A.sellerId,
            'Channel.A': fx.sellers.A.channelId,
            'Product.A-PHYS': fx.sellers.A.variants['A-PHYS-1'].productId,
            'ProductVariant.A-PHYS-1': fx.sellers.A.variants['A-PHYS-1'].variantId,
            'Customer.b1': fx.buyers.b1.customerId,
        };
        const { stockLocations, shippingMethods, paymentMethods, administrators } = await fx.superAdmin.query(gql`
            query {
                stockLocations { items { id } }
                shippingMethods { items { id } }
                paymentMethods { items { id } }
                administrators { items { id } }
            }
        `);
        ids['StockLocation.first'] = stockLocations.items[0].id;
        ids['ShippingMethod.first'] = shippingMethods.items[0].id;
        ids['PaymentMethod.first'] = paymentMethods.items[0].id;
        ids['Administrator.last'] = administrators.items.at(-1).id;
        const bad = Object.entries(ids).filter(([, id]) => !isEncodedId(id));
        if (bad.length) finding('B0.1', { notEncoded: bad });
        expect(bad).toEqual([]);
        observe('B0.1', { covered: Object.keys(ids), orderAndFulfillmentIdsCoveredIn: 'B1.0 and B4.1' });
    });

    it('B0.2 custom operations that take an ID work with the encoded ID', async () => {
        const a = fx.sellers.A;
        const results: Record<string, unknown> = {};
        const q = async (name: string, client: any, doc: any, vars: any, pick: (r: any) => unknown) => {
            results[name] = pick(await client.query(doc, vars));
        };
        await q('sellerPickupProfile(sellerId)', fx.superAdmin, gql`query($id: ID!){ sellerPickupProfile(sellerId:$id){ postalCode } }`, { id: a.sellerId }, r => r.sellerPickupProfile?.postalCode);
        await q('sellerLifecycleAudits(sellerId)', fx.superAdmin, gql`query($id: ID!){ sellerLifecycleAudits(sellerId:$id){ sellerId newStatus } }`, { id: a.sellerId }, r => r.sellerLifecycleAudits.length > 0 && r.sellerLifecycleAudits.every((x: any) => x.sellerId === a.sellerId));
        await q('marketplaceQuotaSettings(channelId)', fx.superAdmin, gql`query($id: ID){ marketplaceQuotaSettings(channelId:$id){ channelId } }`, { id: a.channelId }, r => r.marketplaceQuotaSettings.channelId);
        await q('mySellerReadiness (seller admin)', a.admin, gql`query { mySellerReadiness { sellerId channelId } }`, {}, r => [r.mySellerReadiness.sellerId, r.mySellerReadiness.channelId]);
        expect(results['sellerPickupProfile(sellerId)']).toBe('110001');
        expect(results['sellerLifecycleAudits(sellerId)']).toBe(true);
        expect(results['marketplaceQuotaSettings(channelId)']).toBe(a.channelId);
        expect(results['mySellerReadiness (seller admin)']).toEqual([a.sellerId, a.channelId]);
        observe('B0.2', results);
    });

    it.skipIf(!testing)('B0.3 raw numeric IDs are recorded per operation, never resolving to another entity', async () => {
        const a = fx.sellers.A;
        const raw = String(internalId(a.sellerId));
        const rawChannel = String(internalId(a.channelId));
        const table: Array<{ operation: string; inputType: string; result: string }> = [];
        const attempt = async (operation: string, inputType: string, run: () => Promise<unknown>, same: (r: any) => boolean) => {
            try {
                const r: any = await run();
                const returned = r && same(r);
                table.push({ operation, inputType, result: returned === undefined ? 'accepted (no entity returned)' : returned ? 'accepted, same entity' : 'accepted, DIFFERENT entity' });
                if (returned === false) finding('B0.3', { operation, result: 'resolved a different entity' });
                expect(returned).not.toBe(false);
            } catch (e: any) {
                table.push({ operation, inputType, result: `rejected: ${String(e.message).slice(0, 80)}` });
            }
        };
        await attempt('sellerPickupProfile', 'ID!', () => fx.superAdmin.query(gql`query($id: ID!){ sellerPickupProfile(sellerId:$id){ postalCode } }`, { id: raw }), r => r.sellerPickupProfile == null ? undefined as any : r.sellerPickupProfile.postalCode === '110001');
        await attempt('sellerLifecycleAudits', 'ID!', () => fx.superAdmin.query(gql`query($id: ID!){ sellerLifecycleAudits(sellerId:$id){ sellerId } }`, { id: raw }), r => r.sellerLifecycleAudits.every((x: any) => x.sellerId === a.sellerId));
        await attempt('marketplaceQuotaSettings', 'ID', () => fx.superAdmin.query(gql`query($id: ID){ marketplaceQuotaSettings(channelId:$id){ channelId } }`, { id: rawChannel }), r => r.marketplaceQuotaSettings.channelId === a.channelId);
        await attempt('seller (core Vendure)', 'ID!', () => fx.superAdmin.query(gql`query($id: ID!){ seller(id:$id){ id } }`, { id: raw }), r => r.seller == null ? undefined as any : r.seller.id === a.sellerId);
        observe('B0.3', table);
    });

    it('B0.4 integer fields that mirror entity IDs are recorded; custom outputs that carry IDs are typed ID', async () => {
        const introspect = gql`
            query {
                __schema {
                    types { name kind fields { name type { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name } } } } } } }
                }
            }
        `;
        const named = (t: any): string => (t && (t.kind === 'NON_NULL' || t.kind === 'LIST') ? named(t.ofType) : t?.name);
        const scan = async (client: any) => {
            const { __schema } = await client.query(introspect);
            const found: string[] = [];
            for (const type of __schema.types) {
                if (type.name.startsWith('__') || !type.fields) continue;
                for (const f of type.fields) {
                    if (/(^id$|Id$|Ids$)/.test(f.name) && ['Int', 'String'].includes(named(f.type)) && !/Input$/.test(type.name)) {
                        found.push(`${type.name}.${f.name}:${named(f.type)}`);
                    }
                }
            }
            return found.sort();
        };
        const admin = await scan(fx.superAdmin);
        const shop = await scan(newClient(config, 'shop'));
        observe('B0.4', { adminIntOrStringIdLikeFields: admin, shopIntOrStringIdLikeFields: shop });
        // The two known mirrors are Int custom fields in the Admin API and absent from the Shop API.
        expect(admin).toContain('SellerCustomFields.primaryChannelId:Int');
        expect(admin).toContain('ProductCustomFields.ownerChannelId:Int');
        expect(shop.filter(f => /primaryChannelId|ownerChannelId/.test(f))).toEqual([]);
        // Typed-ID check for the marketplace readiness outputs.
        const { __type } = await fx.superAdmin.query(gql`
            query { __type(name: "SellerMarketplaceReadiness") { fields { name type { kind name ofType { kind name } } } } }
        `);
        const typeOf = (n: string) => named(__type.fields.find((f: any) => f.name === n).type);
        expect(typeOf('sellerId')).toBe('ID');
        expect(typeOf('channelId')).toBe('ID');
    });

    it('B0.5 integer channel fields mirror the internal Channel ID (primaryChannelId asserted; ownerChannelId recorded)', async () => {
        for (const key of ['A', 'B'] as const) {
            const s = fx.sellers[key];
            const { seller } = await fx.superAdmin.query(
                gql`query($id: ID!){ seller(id:$id){ customFields{ primaryChannelId } } }`,
                { id: s.sellerId },
            );
            expect(seller.customFields.primaryChannelId).toBe(internalId(s.channelId));
            const first = Object.values(s.variants)[0];
            const read = () => s.admin.query(gql`query($id: ID!){ product(id:$id){ customFields{ ownerChannelId } } }`, { id: first.productId });
            // `ownerChannelId` is only written by ServiceProductValidator.validateProductEvent. The event
            // subscribers in that class call a different method (validateProductListingSync) and nothing
            // calls validateProductEvent, so the field is expected to stay null. That is recorded as a
            // finding for the owner; it is not an ID-strategy problem and is not fixed in this PR.
            await new Promise(r => setTimeout(r, 1000));
            const owner = (await read()).product.customFields.ownerChannelId;
            if (owner == null) {
                finding('B0.5', {
                    seller: key,
                    field: 'Product.customFields.ownerChannelId',
                    observed: null,
                    note: 'never populated after create; validateProductEvent (the only writer) has no caller',
                });
            } else {
                expect(owner).toBe(internalId(s.channelId));
            }
            await s.admin.query(
                gql`mutation($input: UpdateProductInput!){ updateProduct(input:$input){ id } }`,
                { input: { id: first.productId, translations: [{ languageCode: 'en', description: 'Updated description' }] } },
            );
            const ownerAfter = (await read()).product.customFields.ownerChannelId;
            expect(ownerAfter ?? null).toBe(owner ?? null);
        }
    });

    it('B0.7 authorization decisions on IDs are identical under either strategy', async () => {
        const a = fx.sellers.A;
        const b = fx.sellers.B;
        const own = await a.admin.query(gql`query($id: ID!){ product(id:$id){ id } }`, { id: a.variants['A-PHYS-1'].productId });
        expect(own.product.id).toBe(a.variants['A-PHYS-1'].productId);
        // B's product requested through A's Channel is not visible (Channel context decides).
        const other = await a.admin.query(gql`query($id: ID!){ product(id:$id){ id } }`, { id: b.variants['B-PHYS-1'].productId });
        expect(other.product).toBeNull();
        // A cannot write to B's product (it is not in A's Channel).
        await expect(
            a.admin.query(gql`mutation($input: UpdateProductInput!){ updateProduct(input:$input){ id } }`, {
                input: { id: b.variants['B-PHYS-1'].productId, translations: [{ languageCode: 'en', description: 'x' }] },
            }),
        ).rejects.toThrow();
        // B's product is unchanged.
        const after = await b.admin.query(gql`query($id: ID!){ product(id:$id){ description } }`, { id: b.variants['B-PHYS-1'].productId });
        expect(after.product.description).not.toBe('x');
    });
});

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
import { newClient } from '../../../../test-harness/e2e-clients';
import { isEncodedId, observe } from '../../../../test-harness/e2e-report';
import { createMarketplaceE2eConfig, currentIdStrategy } from '../../../../test-harness/marketplace-e2e-config';
import {
    buildMarketplaceFixture,
    clearShippingConfiguration,
    configurePickupProfile,
    BUYER_PASSWORD,
    INITIAL_DATA,
    readSellerFields,
    MarketplaceFixture,
    setPaymentReadiness,
} from '../../../../test-harness/marketplace-fixture';

/**
 * B1: marketplace checkout and order split on the Default Channel.
 * Plan: docs/testing/PR-B-BASELINE-TEST-PLAN.md section 4. Dummy payment only.
 * Seller U is built unready (readiness 'defer'); A and B are ready.
 */
describe(`B1 checkout and split [ids=${currentIdStrategy()}]`, () => {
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
        await resetCart(fx.buyers.b2.shop);
    });

    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    const skus = (o: any) => o.lines.map((l: any) => l.productVariant.sku).sort();

    it('B1.1 single-seller physical order on the Default Channel: one seller Order owned by that seller', async () => {
        const { stoppedAt, steps } = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [{ sku: 'A-PHYS-1', quantity: 2 }]);
        expect(stoppedAt).toBeUndefined();
        const paid = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        expect(paid.__typename).toBe('Order');
        expect(paid.state).toBe('PaymentSettled');

        const aggregate = await readOrder(fx.superAdmin, paid.id);
        expect(aggregate.type).toBe('Aggregate');
        expect(aggregate.sellerOrders).toHaveLength(1);
        const seller = aggregate.sellerOrders[0];
        expect(seller.type).toBe('Seller');
        expect(seller.channels.map((c: any) => c.code)).toContain(fx.sellers.A.channelCode);
        expect(skus(seller)).toEqual(['A-PHYS-1']);
        expect(seller.lines[0].quantity).toBe(2);
        expect(seller.lines[0].linePriceWithTax).toBe(100000);
        expect(seller.totalWithTax).toBe(aggregate.totalWithTax);
        expect(aggregate.payments).toHaveLength(1);
        expect(aggregate.payments[0].state).toBe('Settled');
        expect(aggregate.payments[0].amount).toBe(aggregate.totalWithTax);
        expect(steps.eligible.map((m: any) => m.code)).toContain('alpha-academy-standard-shipping');
    });

    let mixedAggregateId: string;
    it('B1.2 mixed-seller order is split into one seller Order per seller', async () => {
        const { stoppedAt } = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [
            { sku: 'A-PHYS-1', quantity: 1 },
            { sku: 'B-PHYS-1', quantity: 2 },
            { sku: 'A-SVC-1', quantity: 1 },
            { sku: 'B-SVC-1', quantity: 1 },
        ]);
        expect(stoppedAt).toBeUndefined();
        const paid = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        expect(paid.state).toBe('PaymentSettled');
        mixedAggregateId = paid.id;

        const aggregate = await readOrder(fx.superAdmin, paid.id);
        expect(aggregate.type).toBe('Aggregate');
        expect(aggregate.channels.map((c: any) => c.code)).toEqual(['__default_channel__']);
        expect(aggregate.sellerOrders).toHaveLength(2);
        const byChannel = Object.fromEntries(
            aggregate.sellerOrders.map((o: any) => [o.channels.map((c: any) => c.code).find((c: string) => c !== '__default_channel__'), o]),
        );
        const a = byChannel[fx.sellers.A.channelCode];
        const b = byChannel[fx.sellers.B.channelCode];
        expect(skus(a)).toEqual(['A-PHYS-1', 'A-SVC-1']);
        expect(skus(b)).toEqual(['B-PHYS-1', 'B-SVC-1']);
        expect(a.shippingLines.map((s: any) => s.shippingMethod.code)).toEqual(['alpha-academy-standard-shipping']);
        expect(b.shippingLines.map((s: any) => s.shippingMethod.code)).toEqual(['beta-books-standard-shipping']);
        expect(a.type).toBe('Seller');
        expect(b.type).toBe('Seller');
        // State is copied from the aggregate at split time.
        expect(a.state).toBe('PaymentSettled');
        expect(b.state).toBe('PaymentSettled');
        expect(a.totalWithTax + b.totalWithTax).toBe(aggregate.totalWithTax);
        expect(aggregate.totalWithTax).toBe(280000);
        // B1.0: order IDs follow the active strategy.
        for (const id of [aggregate.id, a.id, b.id]) expect(isEncodedId(id)).toBe(true);
    });

    it('B1.3 seller-scoped shipping eligibility follows the cart contents', async () => {
        await addItem(fx.buyers.b1.shop, variantId(fx, 'A-PHYS-1'), 1);
        await setShippingAddress(fx.buyers.b1.shop, 'b1');
        const onlyA = (await eligibleShippingMethods(fx.buyers.b1.shop)).map(m => m.code);
        expect(onlyA).toContain('alpha-academy-standard-shipping');
        expect(onlyA).not.toContain('beta-books-standard-shipping');
        await addItem(fx.buyers.b1.shop, variantId(fx, 'B-PHYS-1'), 1);
        const both = (await eligibleShippingMethods(fx.buyers.b1.shop)).map(m => m.code);
        expect(both).toEqual(expect.arrayContaining(['alpha-academy-standard-shipping', 'beta-books-standard-shipping']));
    });

    it('B1.4 service-only order: observe what checkout requires and where it ends (OBSERVATION)', async () => {
        const observation: Record<string, unknown> = {};
        for (const shipping of ['none', 'all-eligible'] as const) {
            await resetCart(fx.buyers.b2.shop);
            const { stoppedAt, steps } = await checkoutUpToPayment(fx, fx.buyers.b2, 'b2', [{ sku: 'A-SVC-1', quantity: 1 }], {
                shipping,
            });
            const row: Record<string, unknown> = {
                stoppedAt: stoppedAt ?? null,
                transitionError: steps.arranging?.transitionError,
                eligible: steps.eligible?.map((m: any) => m.code),
            };
            if (stoppedAt === undefined) {
                const paid = await pay(fx.buyers.b2.shop, fx.paymentMethodCode);
                row.payment = { type: paid.__typename, state: paid.state };
                if (paid.__typename === 'Order') {
                    const agg = await readOrder(fx.superAdmin, paid.id);
                    row.sellerOrders = agg.sellerOrders.map((o: any) => ({
                        type: o.type,
                        state: o.state,
                        channels: o.channels.map((c: any) => c.code),
                        shippingLines: o.shippingLines.length,
                    }));
                }
            }
            observation[shipping] = row;
        }
        observe('B1.4', observation);
        // Structural only: the observation never becomes a business expectation.
        expect(Object.keys(observation)).toEqual(['none', 'all-eligible']);
    });

    it('B1.5 who can read the result of the mixed order (OBSERVATION of visibility, hard assertions on exclusion)', async () => {
        const mine = async (client: any) => {
            const { orders } = await client.query(gql`query { orders { items { id type } } }`);
            return orders.items.map((o: any) => `${o.type}:${o.id}`);
        };
        const aggregate = await readOrder(fx.superAdmin, mixedAggregateId);
        const aId = aggregate.sellerOrders.find((o: any) => o.channels.some((c: any) => c.code === fx.sellers.A.channelCode)).id;
        const bId = aggregate.sellerOrders.find((o: any) => o.channels.some((c: any) => c.code === fx.sellers.B.channelCode)).id;
        const aSees = await mine(fx.sellers.A.admin);
        const bSees = await mine(fx.sellers.B.admin);
        const superSees = await mine(fx.superAdmin);
        observe('B1.5', { sellerA: aSees, sellerB: bSees, superAdmin: superSees, aggregate: mixedAggregateId });
        expect(aSees).toContain(`Seller:${aId}`);
        expect(aSees).not.toContain(`Seller:${bId}`);
        expect(bSees).toContain(`Seller:${bId}`);
        expect(bSees).not.toContain(`Seller:${aId}`);
        expect(superSees).toEqual(expect.arrayContaining([`Aggregate:${mixedAggregateId}`, `Seller:${aId}`, `Seller:${bId}`]));
        // Buyer 2 never sees Buyer 1's orders.
        const { activeCustomer } = await fx.buyers.b2.shop.query(gql`query { activeCustomer { orders { items { id } } } }`);
        expect(activeCustomer.orders.items.map((o: any) => o.id)).not.toContain(mixedAggregateId);
        const own = await fx.buyers.b1.shop.query(gql`query { activeCustomer { orders { items { id type } } } }`);
        expect(own.activeCustomer.orders.items.map((o: any) => o.id)).toContain(mixedAggregateId);
    });

    it('B1.6 amounts reconcile between the aggregate and the seller Orders (0% tax)', async () => {
        const aggregate = await readOrder(fx.superAdmin, mixedAggregateId);
        const sellers = aggregate.sellerOrders;
        expect(sum(sellers.map((o: any) => o.subTotalWithTax))).toBe(aggregate.subTotalWithTax);
        expect(sum(sellers.map((o: any) => o.shippingWithTax))).toBe(aggregate.shippingWithTax);
        expect(sum(sellers.map((o: any) => o.totalWithTax))).toBe(aggregate.totalWithTax);
        // 1x500 + 2x300 + 1x1000 + 1x700 = 2800 rupees, no shipping charge, no tax.
        expect(aggregate.subTotalWithTax).toBe(280000);
        expect(aggregate.totalWithTax).toBe(aggregate.subTotal);
    });

    it('B1.7 payment representation on the split (OBSERVATION; hard assertion: no overpayment)', async () => {
        const aggregate = await readOrder(fx.superAdmin, mixedAggregateId);
        const sellerPaid = sum(
            aggregate.sellerOrders.flatMap((o: any) => o.payments.filter((p: any) => p.state === 'Settled').map((p: any) => p.amount)),
        );
        observe('B1.7', {
            aggregatePayments: aggregate.payments,
            sellerOrderPayments: aggregate.sellerOrders.map((o: any) => ({ id: o.id, payments: o.payments })),
        });
        expect(aggregate.payments).toHaveLength(1);
        expect(aggregate.payments[0].state).toBe('Settled');
        expect(aggregate.payments[0].amount).toBe(aggregate.totalWithTax);
        expect(sellerPaid).toBeLessThanOrEqual(aggregate.payments[0].amount);
    });

    const emptyCart = async () =>
        expect(((await activeOrder(fx.buyers.b1.shop))?.lines ?? []).length).toBe(0);

    it('B1.8 a POSTPAID_SERVICE line is refused when it is added (interceptor); the payment-guard layer is not reachable from the Shop API', async () => {
        const res = await addItem(fx.buyers.b1.shop, variantId(fx, 'B-POST-1'), 1);
        expect(res.__typename).toBe('OrderInterceptorError');
        expect(res.interceptorError).toBe(
            'Postpaid services cannot be added to cart or checked out online. Please submit a service enquiry instead.',
        );
        await emptyCart();
        // The transition guard's POSTPAID message ('Order contains a POSTPAID_SERVICE line...') needs a postpaid line
        // already in the order, which the interceptor prevents. It is covered by the guard's unit tests only.
        observe('B1.8', { guardLayerReachableFromShopApi: false });
    });

    it('B1.9a seller readiness is enforced twice: at add-to-cart (interceptor) and at payment (guard), independently of the shortcut', async () => {
        // 1. Unready seller U: the line is refused when added.
        const refusedAdd = await addItem(fx.buyers.b1.shop, variantId(fx, 'U-SVC-1'), 1);
        expect(refusedAdd.__typename).toBe('OrderInterceptorError');
        expect(refusedAdd.interceptorError).toBe('This seller is not yet configured to accept prepaid payments.');
        await emptyCart();

        // 2. The shortcut changes exactly one field; the same line is then accepted.
        const on = await setPaymentReadiness(fx.superAdmin, fx.sellers.U, true);
        expect(on.changed).toEqual({ testIntegrationVerified: [false, true] });
        try {
            const added = await addItem(fx.buyers.b1.shop, variantId(fx, 'U-SVC-1'), 1);
            expect(added.__typename).toBe('Order');

            // 3. Readiness is revoked after the line is in the cart (with its shipping method, which core requires
            //    even for a service line): the payment guard refuses the transition.
            await setShippingAddress(fx.buyers.b1.shop, 'b1');
            const eligible = await eligibleShippingMethods(fx.buyers.b1.shop);
            expect((await setShippingMethods(fx.buyers.b1.shop, eligible.map(m => m.id))).__typename).toBe('Order');
            const off = await setPaymentReadiness(fx.superAdmin, fx.sellers.U, false);
            expect(off.changed).toEqual({ testIntegrationVerified: [true, false] });
            const refused = await transitionOrder(fx.buyers.b1.shop, 'ArrangingPayment');
            observe('B1.9a', { guardRefusal: refused.transitionError ?? refused.message, typename: refused.__typename });
            expect(refused.__typename).toBe('OrderStateTransitionError');
            expect(refused.transitionError).toBe('Seller readiness does not allow prepaid payment transition.');
            expect((await activeOrder(fx.buyers.b1.shop)).state).toBe('AddingItems');
        } finally {
            await resetCart(fx.buyers.b1.shop);
            const final = await readSellerFields(fx.superAdmin, fx.sellers.U.sellerId);
            if (final.testIntegrationVerified !== false) await setPaymentReadiness(fx.superAdmin, fx.sellers.U, false);
        }
    });

    it('B1.9b physical goods also need shipping configuration (both layers); the real pickup-profile route restores it', async () => {
        await setPaymentReadiness(fx.superAdmin, fx.sellers.U, true);
        try {
            const first = await addItem(fx.buyers.b1.shop, variantId(fx, 'U-PHYS-1'), 1);
            expect(first.__typename).toBe('Order');

            const cleared = await clearShippingConfiguration(fx.superAdmin, fx.sellers.U);
            expect(Object.keys(cleared.changed).sort()).toEqual(['shipFromPostalCode', 'shippingConfiguredAt']);

            // Interceptor layer: a second physical line is refused.
            const refusedAdd = await addItem(fx.buyers.b1.shop, variantId(fx, 'U-PHYS-1'), 1);
            expect(refusedAdd.__typename).toBe('OrderInterceptorError');
            expect(refusedAdd.interceptorError).toBe('This seller has not completed shipping configuration for physical goods.');

            // Guard layer: the line already in the cart cannot enter payment.
            await setShippingAddress(fx.buyers.b1.shop, 'b1');
            const eligible = await eligibleShippingMethods(fx.buyers.b1.shop);
            await setShippingMethods(fx.buyers.b1.shop, eligible.map(m => m.id));
            const refused = await transitionOrder(fx.buyers.b1.shop, 'ArrangingPayment');
            observe('B1.9b', { guardRefusal: refused.transitionError ?? refused.message, typename: refused.__typename, eligible: eligible.map(m => m.code) });
            expect(refused.__typename).toBe('OrderStateTransitionError');
            expect(refused.transitionError).toBe('Seller has not completed shipping configuration for physical goods.');

            // The way back is the real route.
            await configurePickupProfile(fx.sellers.U);
            const accepted = await transitionOrder(fx.buyers.b1.shop, 'ArrangingPayment');
            expect(accepted.__typename).toBe('Order');
            expect(accepted.state).toBe('ArrangingPayment');
        } finally {
            await resetCart(fx.buyers.b1.shop);
            await setPaymentReadiness(fx.superAdmin, fx.sellers.U, false);
        }
    });

    it('B1.10 physical goods cannot enter payment without a shipping method (refused by Vendure core before the marketplace guard)', async () => {
        await addItem(fx.buyers.b1.shop, variantId(fx, 'A-PHYS-1'), 1);
        await setShippingAddress(fx.buyers.b1.shop, 'b1');
        const refused = await transitionOrder(fx.buyers.b1.shop, 'ArrangingPayment');
        expect(refused.__typename).toBe('OrderStateTransitionError');
        expect(refused.transitionError).toBe('Cannot transition Order to the "ArrangingPayment" state without a ShippingMethod');
        expect((await activeOrder(fx.buyers.b1.shop)).state).toBe('AddingItems');
        observe('B1.10', { refusedBy: 'vendure-core default order process', marketplaceGuardMessageReached: false });
    });

    it('B1.11 an order placed in a seller Channel is not split (OBSERVATION of its type; hard assertion: no extra Orders)', async () => {
        // A dummy PaymentMethod in Seller A's Channel, for this test only (created by the Super Admin).
        const adminOnSellerChannel = newClient(config, 'admin', fx.sellers.A.channelToken);
        await adminOnSellerChannel.asSuperAdmin();
        await adminOnSellerChannel.query(
            gql`mutation($input: CreatePaymentMethodInput!){ createPaymentMethod(input:$input){ id code } }`,
            {
                input: {
                    code: 'e2e-seller-a-dummy',
                    enabled: true,
                    handler: { code: 'dummy-payment-handler', arguments: [{ name: 'automaticSettle', value: 'true' }] },
                    translations: [{ languageCode: 'en', name: 'Seller A dummy', description: '' }],
                },
            },
        );
        const { orders: before } = await fx.superAdmin.query(gql`query { orders { totalItems } }`);
        const shop = newClient(config, 'shop', fx.sellers.A.channelToken);
        await shop.asUserWithCredentials(fx.buyers.b1.email, BUYER_PASSWORD);
        const sellerBuyer = { ...fx.buyers.b1, shop };
        const { stoppedAt, steps } = await checkoutUpToPayment(fx, sellerBuyer, 'b1', [{ sku: 'A-SVC-1', quantity: 1 }]);
        observe('B1.11', { stoppedAt: stoppedAt ?? null, arrangingError: steps.arranging?.transitionError });
        expect(stoppedAt).toBeUndefined();
        const paid = await pay(shop, 'e2e-seller-a-dummy');
        observe('B1.11', { payment: { type: paid.__typename, state: paid.state, orderType: paid.type } });
        expect(paid.__typename).toBe('Order');
        const { orders: after } = await fx.superAdmin.query(gql`query { orders { totalItems } }`);
        // Exactly one new Order: no split happened.
        expect(after.totalItems - before.totalItems).toBe(1);
        const read = await readOrder(fx.superAdmin, paid.id);
        expect(read.sellerOrders).toHaveLength(0);
    });

    it("B1.12 a seller Channel cart cannot take another seller's variant", async () => {
        const shop = newClient(config, 'shop', fx.sellers.A.channelToken);
        await shop.asUserWithCredentials(fx.buyers.b2.email, BUYER_PASSWORD);
        const own = await addItem(shop, variantId(fx, 'A-PHYS-1'), 1);
        expect(own.__typename).toBe('Order');
        const res = await addItem(shop, variantId(fx, 'B-PHYS-1'), 1);
        observe('B1.12', { typename: res.__typename, code: res.errorCode, message: res.message, interceptorError: res.interceptorError });
        expect(res.__typename).not.toBe('Order');
        const cart = await activeOrder(shop);
        expect(skus(cart)).toEqual(['A-PHYS-1']);
        await resetCart(shop);
    });
});

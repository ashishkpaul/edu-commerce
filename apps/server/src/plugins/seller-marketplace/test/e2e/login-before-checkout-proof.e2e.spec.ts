import { DefaultGuestCheckoutStrategy, DefaultOrderByCodeAccessStrategy } from '@vendure/core';
import { createTestEnvironment } from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
    activeOrder,
    addItem,
    eligibleShippingMethods,
    pay,
    resetCart,
    setShippingAddress,
    setShippingMethods,
    transitionOrder,
    variantId,
} from '../../../../test-harness/checkout-helpers';
import { newClient } from '../../../../test-harness/e2e-clients';
import { observe } from '../../../../test-harness/e2e-report';
import { attempt, outcomeOf } from '../../../../test-harness/isolation-helpers';
import { createMarketplaceE2eConfig, currentIdStrategy } from '../../../../test-harness/marketplace-e2e-config';
import { BUYER_PASSWORD, buildMarketplaceFixture, INITIAL_DATA, MarketplaceFixture } from '../../../../test-harness/marketplace-fixture';

/**
 * L: test-only proof of the "login before checkout" policy using Vendure's own configuration (no custom code):
 * DefaultGuestCheckoutStrategy({ allowGuestCheckouts: false }) and DefaultOrderByCodeAccessStrategy('0s').
 * The overrides exist only in this test's configuration; application configuration is unchanged.
 * Complements G1 to G6 (baseline) in guest-checkout.e2e.spec.ts (PR #98).
 */
describe(`L login before checkout [ids=${currentIdStrategy()}]`, () => {
    const config = createMarketplaceE2eConfig(
        {
            orderOptions: {
                guestCheckoutStrategy: new DefaultGuestCheckoutStrategy({ allowGuestCheckouts: false }),
                orderByCodeAccessStrategy: new DefaultOrderByCodeAccessStrategy('0s'),
            },
        },
        3064,
    );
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

    const guestClient = () => newClient(config, 'shop', fx.defaultToken);
    const setCustomer = (c: ReturnType<typeof guestClient>, email: string) =>
        attempt(
            c,
            gql`
                mutation ($input: CreateCustomerInput!) {
                    setCustomerForOrder(input: $input) { __typename ... on ErrorResult { errorCode message } }
                }
            `,
            { input: { emailAddress: email, firstName: 'Guest', lastName: 'Buyer' } },
        );

    it('L1 a guest can still browse, add to cart and view the cart', async () => {
        const guest = guestClient();
        expect((await guest.query(gql`query { products(options: { take: 3 }) { totalItems } }`)).products.totalItems).toBeGreaterThan(0);
        expect((await addItem(guest, variantId(fx, 'A-PHYS-1'), 2)).__typename).toBe('Order');
        const cart = await activeOrder(guest);
        expect(cart.lines).toHaveLength(1);
        observe('L1', { lines: cart.lines.length, quantity: cart.lines[0].quantity });
    });

    it('L2 a guest cannot attach contact details to the order', async () => {
        const guest = guestClient();
        await addItem(guest, variantId(fx, 'A-PHYS-1'), 1);
        const res = await setCustomer(guest, 'guest-l2@example.test');
        observe('L2', { outcome: res.ok ? res.data.setCustomerForOrder : outcomeOf(res) });
        expect(res.ok).toBe(true);
        expect(res.data.setCustomerForOrder.__typename).toBe('GuestCheckoutError');
    });

    it('L3 a guest cannot reach ArrangingPayment, with the same steps G3 used to reach PaymentSettled', async () => {
        const guest = guestClient();
        await addItem(guest, variantId(fx, 'A-PHYS-1'), 1);
        const cust = await setCustomer(guest, 'guest-l3@example.test');
        const address = await setShippingAddress(guest, 'b1');
        const eligible = await eligibleShippingMethods(guest);
        if (eligible.length) await setShippingMethods(guest, eligible.map(m => m.id));
        const arranging = await transitionOrder(guest, 'ArrangingPayment');
        observe('L3', {
            setCustomer: cust.ok ? cust.data.setCustomerForOrder.__typename : outcomeOf(cust),
            addressEntryByGuest: address.__typename,
            arrangingPayment: arranging.__typename === 'Order' ? `Order:${arranging.state}` : `${arranging.__typename}:${arranging.transitionError ?? arranging.message ?? ''}`,
        });
        expect(arranging.__typename).toBe('OrderStateTransitionError');
        const cart = await activeOrder(guest);
        expect(cart.state).toBe('AddingItems');
    });

    it('L4 login keeps the guest cart, then the buyer completes checkout and pays', async () => {
        const guest = guestClient();
        expect((await addItem(guest, variantId(fx, 'B-PHYS-1'), 2)).__typename).toBe('Order');
        const login = await guest.query(
            gql`mutation ($u: String!, $p: String!) { login(username: $u, password: $p) { __typename ... on CurrentUser { id } } }`,
            { u: fx.buyers.b2.email, p: BUYER_PASSWORD },
        );
        expect(login.login.__typename).toBe('CurrentUser');
        guest.setChannelToken(fx.defaultToken);
        const cart = await activeOrder(guest);
        expect(cart.lines.map((l: any) => `${l.productVariant.sku}:${l.quantity}`)).toContain('B-PHYS-1:2');
        await setShippingAddress(guest, 'b2');
        const eligible = await eligibleShippingMethods(guest);
        await setShippingMethods(guest, eligible.map(m => m.id));
        const arranging = await transitionOrder(guest, 'ArrangingPayment');
        expect(arranging.__typename).toBe('Order');
        const paid = await pay(guest, fx.paymentMethodCode);
        expect(paid.state).toBe('PaymentSettled');
        const own = await guest.query(gql`query ($c: String!) { orderByCode(code: $c) { id } }`, { c: paid.code });
        expect(own.orderByCode.id).toBe(paid.id);
        observe('L4', { arranging: arranging.state, payment: paid.state, ownerReadsOrder: true });
    });

    it('L5 order-by-code: another buyer and an anonymous holder are refused', async () => {
        const { stoppedAt } = await (async () => {
            await addItem(fx.buyers.b1.shop, variantId(fx, 'A-PHYS-1'), 1);
            await setShippingAddress(fx.buyers.b1.shop, 'b1');
            const eligible = await eligibleShippingMethods(fx.buyers.b1.shop);
            await setShippingMethods(fx.buyers.b1.shop, eligible.map(m => m.id));
            const arranging = await transitionOrder(fx.buyers.b1.shop, 'ArrangingPayment');
            return { stoppedAt: arranging.__typename === 'Order' ? undefined : 'arranging' };
        })();
        expect(stoppedAt).toBeUndefined();
        const paid = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        const q = gql`query ($c: String!) { orderByCode(code: $c) { id } }`;
        const other = await attempt(fx.buyers.b2.shop, q, { c: paid.code });
        const anon = await attempt(guestClient(), q, { c: paid.code });
        observe('L5', { otherBuyer: outcomeOf(other, d => d.orderByCode === null), anonymous: outcomeOf(anon, d => d.orderByCode === null) });
        expect(other.ok ? other.data.orderByCode : null).toBeNull();
        expect(anon.ok ? anon.data.orderByCode : null).toBeNull();
        expect((await fx.buyers.b1.shop.query(q, { c: paid.code })).orderByCode.id).toBe(paid.id);
    });
});

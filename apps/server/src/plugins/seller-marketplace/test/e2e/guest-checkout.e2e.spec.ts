import { createTestEnvironment } from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
    activeOrder,
    addItem,
    checkoutUpToPayment,
    eligibleShippingMethods,
    pay,
    resetCart,
    setShippingAddress,
    setShippingMethods,
    transitionOrder,
    variantId,
} from '../../../../test-harness/checkout-helpers';
import { newClient } from '../../../../test-harness/e2e-clients';
import { finding, observe } from '../../../../test-harness/e2e-report';
import { attempt, outcomeOf } from '../../../../test-harness/isolation-helpers';
import { createMarketplaceE2eConfig, currentIdStrategy } from '../../../../test-harness/marketplace-e2e-config';
import {
    BUYER_PASSWORD,
    buildMarketplaceFixture,
    INITIAL_DATA,
    MarketplaceFixture,
} from '../../../../test-harness/marketplace-fixture';

/**
 * G: guest and anonymous checkout paths against the baseline (tests only; nothing here changes production code).
 * Context: docs/adr/ADR-021 says a buyer must be authenticated to reach ArrangingPayment on the Default Channel,
 * and docs/architecture/ORDER-BY-CODE-ACCESS-NOTE.md (PR #96) asks whether any guest flow is legitimate.
 * The payment method here is Vendure's dummy handler, which is test-only; production uses the Razorpay handler.
 */
describe(`G guest checkout [ids=${currentIdStrategy()}]`, () => {
    const config = createMarketplaceE2eConfig({}, 3060);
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
                    setCustomerForOrder(input: $input) {
                        __typename
                        ... on Order { id customer { emailAddress } }
                        ... on ErrorResult { errorCode message }
                    }
                }
            `,
            { input: { emailAddress: email, firstName: 'Guest', lastName: 'Buyer' } },
        );

    it('G1 a guest can browse and add a product to a cart', async () => {
        const guest = guestClient();
        const products = await guest.query(gql`query { products(options: { take: 5 }) { totalItems } }`);
        expect(products.products.totalItems).toBeGreaterThan(0);
        const added = await addItem(guest, variantId(fx, 'A-PHYS-1'), 1);
        expect(added.__typename).toBe('Order');
        const current = await activeOrder(guest);
        expect(current.lines).toHaveLength(1);
        observe('G1', { addTypename: added.__typename, lines: current.lines.length, state: current.state });
    });

    it('G2 a guest can enter contact details (setCustomerForOrder)', async () => {
        const guest = guestClient();
        await addItem(guest, variantId(fx, 'A-PHYS-1'), 1);
        const res = await setCustomer(guest, 'guest1@example.test');
        observe('G2', { outcome: res.ok ? res.data.setCustomerForOrder.__typename : outcomeOf(res) });
        expect(res.ok).toBe(true);
        expect(res.data.setCustomerForOrder.__typename).toBe('Order');
        expect(res.data.setCustomerForOrder.customer.emailAddress).toBe('guest1@example.test');
    });

    it('G3 how far a guest gets: shipping, ArrangingPayment, and payment (observation of the current baseline)', async () => {
        const guest = guestClient();
        const steps: Record<string, string> = {};
        const added = await addItem(guest, variantId(fx, 'A-PHYS-1'), 1);
        steps.add = added.__typename;
        const cust = await setCustomer(guest, 'guest2@example.test');
        steps.setCustomer = cust.ok ? cust.data.setCustomerForOrder.__typename : outcomeOf(cust);
        const addr = await attempt(
            guest,
            gql`
                mutation ($input: CreateAddressInput!) {
                    setOrderShippingAddress(input: $input) { __typename ... on Order { id } ... on ErrorResult { errorCode message } }
                }
            `,
            { input: { fullName: 'Guest Buyer', streetLine1: '1 Guest Road', city: 'Delhi', postalCode: '110001', countryCode: 'IN' } },
        );
        steps.address = addr.ok ? addr.data.setOrderShippingAddress.__typename : outcomeOf(addr);
        const eligible = await eligibleShippingMethods(guest);
        steps.eligibleMethods = String(eligible.length);
        const shipping = eligible.length ? await setShippingMethods(guest, eligible.map(m => m.id)) : undefined;
        steps.shipping = shipping?.__typename ?? 'none eligible';
        const arranging = await transitionOrder(guest, 'ArrangingPayment');
        steps.arrangingPayment = arranging.__typename === 'Order' ? `Order:${arranging.state}` : `${arranging.__typename}:${arranging.transitionError ?? arranging.message ?? ''}`;
        let paid: any;
        if (arranging.__typename === 'Order') {
            paid = await pay(guest, fx.paymentMethodCode);
            steps.payment = paid.__typename === 'Order' ? `Order:${paid.state}` : `${paid.__typename}:${paid.message ?? paid.paymentErrorMessage ?? ''}`;
        }
        observe('G3', steps);
        // Pinned baseline: nothing at the order level stops an unauthenticated buyer with a customer email set.
        expect(steps).toMatchObject({
            setCustomer: 'Order',
            address: 'Order',
            arrangingPayment: 'Order:ArrangingPayment',
            payment: 'Order:PaymentSettled',
        });
        finding('G3', {
            summary: 'An unauthenticated guest (setCustomerForOrder only) reached ArrangingPayment and, with the harness dummy handler, PaymentSettled on a marketplace Order. ADR-021 says a buyer must be authenticated to reach ArrangingPayment; no order-level guard enforces it (order-transition.guard.ts has no activeUserId check). In production only the Razorpay gateway-order resolvers require an authenticated owner.',
            caveat: 'The dummy payment handler is test-only. Whether a guest can settle through the Razorpay handler was not tested here.',
            status: 'open: enforcement at the transition needs owner approval and its own PR',
        });
    });

    it('G4 logging in keeps the anonymous cart (merge into the customer cart)', async () => {
        const guest = guestClient();
        const added = await addItem(guest, variantId(fx, 'B-PHYS-1'), 2);
        expect(added.__typename).toBe('Order');
        // A raw login mutation on the same session: the test client's asUserWithCredentials logs out first, which would drop the guest cart.
        const login = await guest.query(
            gql`
                mutation ($u: String!, $p: String!) {
                    login(username: $u, password: $p) { __typename ... on CurrentUser { id } ... on ErrorResult { message } }
                }
            `,
            { u: fx.buyers.b2.email, p: BUYER_PASSWORD },
        );
        expect(login.login.__typename).toBe('CurrentUser');
        guest.setChannelToken(fx.defaultToken); // the client swaps to the user's first channel after login
        const after = await activeOrder(guest);
        const quantities = (after?.lines ?? []).map((l: any) => `${l.productVariant.sku}:${l.quantity}`);
        observe('G4', { linesAfterLogin: quantities });
        expect(quantities).toContain('B-PHYS-1:2');
    });

    it('G5 a logged-in buyer pays and retrieves the order by code; another buyer is refused', async () => {
        const { stoppedAt } = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [{ sku: 'A-PHYS-1', quantity: 1 }]);
        expect(stoppedAt).toBeUndefined();
        const paid = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        expect(paid.state).toBe('PaymentSettled');
        const own = await fx.buyers.b1.shop.query(gql`query ($c: String!) { orderByCode(code: $c) { id code customer { emailAddress } } }`, { c: paid.code });
        expect(own.orderByCode.id).toBe(paid.id);
        const other = await attempt(fx.buyers.b2.shop, gql`query ($c: String!) { orderByCode(code: $c) { id } }`, { c: paid.code });
        expect(other.ok ? other.data.orderByCode : null).toBeNull();
        observe('G5', { owner: 'reads', otherBuyer: outcomeOf(other, d => d.orderByCode === null) });
    });

    it('G6 an anonymous caller holding the code of a just-placed order (baseline: allowed within the default window)', async () => {
        const { stoppedAt } = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [{ sku: 'A-PHYS-1', quantity: 1 }]);
        expect(stoppedAt).toBeUndefined();
        const paid = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        const anon = await attempt(guestClient(), gql`query ($c: String!) { orderByCode(code: $c) { id customer { emailAddress } } }`, { c: paid.code });
        observe('G6', { outcome: outcomeOf(anon, d => d.orderByCode === null) });
        expect(anon.ok && anon.data.orderByCode?.id).toBe(paid.id);
        finding('G6', {
            summary: 'Default Vendure access: no active user can read a registered customer\'s order by code for 2 hours after placement.',
            status: 'open: configuration change (O1) needs owner approval; see docs/architecture/ORDER-BY-CODE-ACCESS-NOTE.md',
        });
    });
});

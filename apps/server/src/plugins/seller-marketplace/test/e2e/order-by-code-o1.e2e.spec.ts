import { DefaultOrderByCodeAccessStrategy } from '@vendure/core';
import { createTestEnvironment } from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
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
import { observe } from '../../../../test-harness/e2e-report';
import { attempt, outcomeOf } from '../../../../test-harness/isolation-helpers';
import { createMarketplaceE2eConfig, currentIdStrategy } from '../../../../test-harness/marketplace-e2e-config';
import { buildMarketplaceFixture, INITIAL_DATA, MarketplaceFixture } from '../../../../test-harness/marketplace-fixture';

/**
 * O1 proof (docs/architecture/ORDER-BY-CODE-ACCESS-NOTE.md): the same checks as B3.10 and G6 with Vendure's own
 * DefaultOrderByCodeAccessStrategy configured with a '0s' anonymous window. The override exists only in this test's
 * configuration; application configuration is unchanged.
 */
describe(`O1 order-by-code with a 0s anonymous window [ids=${currentIdStrategy()}]`, () => {
    const config = createMarketplaceE2eConfig(
        { orderOptions: { orderByCodeAccessStrategy: new DefaultOrderByCodeAccessStrategy('0s') } },
        3061,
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

    it('O1.1 owner reads, another buyer is refused, an anonymous holder of the code is refused', async () => {
        await resetCart(fx.buyers.b1.shop);
        const { stoppedAt } = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [{ sku: 'A-PHYS-1', quantity: 1 }]);
        expect(stoppedAt).toBeUndefined();
        const paid = await pay(fx.buyers.b1.shop, fx.paymentMethodCode);
        expect(paid.state).toBe('PaymentSettled');
        const query = gql`query ($c: String!) { orderByCode(code: $c) { id code } }`;

        const own = await fx.buyers.b1.shop.query(query, { c: paid.code });
        expect(own.orderByCode.id).toBe(paid.id);

        const other = await attempt(fx.buyers.b2.shop, query, { c: paid.code });
        expect(other.ok ? other.data.orderByCode : null).toBeNull();

        const anon = await attempt(newClient(config, 'shop', fx.defaultToken), query, { c: paid.code });
        expect(anon.ok ? anon.data.orderByCode : null).toBeNull();
        observe('O1.1', { owner: 'reads', otherBuyer: outcomeOf(other, d => d.orderByCode === null), anonymous: outcomeOf(anon, d => d.orderByCode === null) });
    });

    it('O1.2 consequence: a guest who paid cannot read the confirmation by code either (only relevant if a guest flow is ever enabled)', async () => {
        const guest = newClient(config, 'shop', fx.defaultToken);
        await addItem(guest, variantId(fx, 'A-PHYS-1'), 1);
        await guest.query(
            gql`mutation ($input: CreateCustomerInput!) { setCustomerForOrder(input: $input) { __typename } }`,
            { input: { emailAddress: 'guest-o1@example.test', firstName: 'Guest', lastName: 'Buyer' } },
        );
        await setShippingAddress(guest, 'b1');
        const eligible = await eligibleShippingMethods(guest);
        await setShippingMethods(guest, eligible.map(m => m.id));
        await transitionOrder(guest, 'ArrangingPayment');
        const paid = await pay(guest, fx.paymentMethodCode);
        const read = await attempt(guest, gql`query ($c: String!) { orderByCode(code: $c) { id } }`, { c: paid.code });
        observe('O1.2', { guestPayment: paid.state, guestReadsOwnOrder: outcomeOf(read, d => d.orderByCode === null) });
        expect(read.ok ? read.data.orderByCode : null).toBeNull();
    });
});

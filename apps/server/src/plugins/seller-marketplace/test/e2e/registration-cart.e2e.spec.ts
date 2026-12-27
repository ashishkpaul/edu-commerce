import { AccountRegistrationEvent, EventBus } from '@vendure/core';
import { createTestEnvironment } from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { activeOrder, addItem, variantId } from '../../../../test-harness/checkout-helpers';
import { newClient } from '../../../../test-harness/e2e-clients';
import { observe } from '../../../../test-harness/e2e-report';
import { attempt } from '../../../../test-harness/isolation-helpers';
import { createMarketplaceE2eConfig, currentIdStrategy } from '../../../../test-harness/marketplace-e2e-config';
import { buildMarketplaceFixture, INITIAL_DATA, MarketplaceFixture } from '../../../../test-harness/marketplace-fixture';

/**
 * R: what happens to a guest cart when a new buyer registers and verifies the account.
 * The storefront's verifyAccountAction calls verifyCustomerAccount WITHOUT the guest session token and then
 * replaces the auth cookie with the returned token. R1 and R2 reproduce those two server-side situations so
 * the storefront fix can be chosen on evidence. Tests only; no production code changes.
 */
describe(`R guest cart through registration and verification [ids=${currentIdStrategy()}]`, () => {
    const config = createMarketplaceE2eConfig({}, 3065);
    const { server } = createTestEnvironment(config);
    let fx: MarketplaceFixture;
    const verificationTokens: Record<string, string> = {};

    beforeAll(async () => {
        await server.init({ initialData: INITIAL_DATA, customerCount: 0 });
        fx = await buildMarketplaceFixture(config, server, { readiness: 'defer' });
        server.app.get(EventBus).ofType(AccountRegistrationEvent).subscribe(event => {
            const token = event.user.getNativeAuthenticationMethod().verificationToken;
            if (token) verificationTokens[event.user.identifier] = token;
        });
    }, 240_000);
    afterAll(async () => {
        await server.destroy();
    });

    const guestClient = () => newClient(config, 'shop', fx.defaultToken);
    const register = (c: ReturnType<typeof guestClient>, email: string) =>
        c.query(
            gql`mutation ($input: RegisterCustomerInput!) { registerCustomerAccount(input: $input) { __typename ... on ErrorResult { message } } }`,
            { input: { emailAddress: email, password: 'E2e-new-buyer-1', firstName: 'New', lastName: 'Buyer' } },
        );
    const verify = (c: ReturnType<typeof guestClient>, token: string) =>
        attempt(
            c,
            gql`mutation ($t: String!, $p: String) { verifyCustomerAccount(token: $t, password: $p) { __typename ... on CurrentUser { id } ... on ErrorResult { message } } }`,
            { t: token, p: undefined },
        );
    const waitForToken = async (email: string) => {
        for (let i = 0; i < 100 && !verificationTokens[email]; i++) await new Promise(r => setTimeout(r, 50));
        expect(verificationTokens[email]).toBeTruthy();
        return verificationTokens[email];
    };
    const skus = (o: any) => (o?.lines ?? []).map((l: any) => `${l.productVariant.sku}:${l.quantity}`);

    it('R0 an unverified buyer cannot log in (verification is required)', async () => {
        const c = guestClient();
        const email = 'new-r0@example.test';
        expect((await register(c, email)).registerCustomerAccount.__typename).toBe('Success');
        await waitForToken(email);
        const login = await c.query(
            gql`mutation ($u: String!, $p: String!) { login(username: $u, password: $p) { __typename } }`,
            { u: email, p: 'E2e-new-buyer-1' },
        );
        observe('R0', { login: login.login.__typename });
        expect(login.login.__typename).toBe('NotVerifiedError');
    });

    it('R1 verification WITH the guest session token: the guest cart is merged into the verified buyer', async () => {
        const guest = guestClient();
        expect((await addItem(guest, variantId(fx, 'B-PHYS-1'), 2)).__typename).toBe('Order');
        const email = 'new-r1@example.test';
        await register(guest, email);
        const res = await verify(guest, await waitForToken(email));
        guest.setChannelToken(fx.defaultToken);
        const cart = await activeOrder(guest);
        observe('R1', { verify: res.ok ? res.data.verifyCustomerAccount.__typename : res.code, cart: skus(cart) });
        expect(res.ok && res.data.verifyCustomerAccount.__typename).toBe('CurrentUser');
        expect(skus(cart)).toContain('B-PHYS-1:2');
    });

    it('R2 verification WITHOUT the guest token (what the storefront does today): the verified session has no cart; the cart stays in the guest session', async () => {
        const guest = guestClient();
        expect((await addItem(guest, variantId(fx, 'B-PHYS-1'), 3)).__typename).toBe('Order');
        const email = 'new-r2@example.test';
        await register(guest, email);
        const fresh = guestClient(); // a client with no session, like a server action that sends no token
        const res = await verify(fresh, await waitForToken(email));
        fresh.setChannelToken(fx.defaultToken);
        const verifiedCart = await activeOrder(fresh);
        const strandedCart = await activeOrder(guest);
        observe('R2', { verify: res.ok ? res.data.verifyCustomerAccount.__typename : res.code, verifiedSessionCart: skus(verifiedCart), guestSessionCart: skus(strandedCart) });
        expect(res.ok && res.data.verifyCustomerAccount.__typename).toBe('CurrentUser');
        expect(skus(verifiedCart)).toEqual([]);
        expect(skus(strandedCart)).toContain('B-PHYS-1:3');
    });
});

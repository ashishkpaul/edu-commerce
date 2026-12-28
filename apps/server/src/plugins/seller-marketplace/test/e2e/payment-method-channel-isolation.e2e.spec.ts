import { createTestEnvironment, SimpleGraphQLClient } from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkoutUpToPayment, resetCart } from '../../../../test-harness/checkout-helpers';
import { newClient } from '../../../../test-harness/e2e-clients';
import { finding, observe } from '../../../../test-harness/e2e-report';
import { attempt } from '../../../../test-harness/isolation-helpers';
import { createMarketplaceE2eConfig, currentIdStrategy } from '../../../../test-harness/marketplace-e2e-config';
import { buildMarketplaceFixture, INITIAL_DATA, MarketplaceFixture } from '../../../../test-harness/marketplace-fixture';

/**
 * Seller PaymentMethod Channel isolation: a read-only security investigation (28-29 Dec 2026), not a change.
 * It records how Vendure 3.9.0 behaves in the marketplace configuration so the behaviour is reproducible. Nothing
 * here changes payment code; the cases pin CURRENT behaviour and are findings, not endorsements. Mock handler only
 * (`dummy-payment-handler`); no real gateway and no real credentials. Write-up: docs/security/PAYMENT-METHOD-CHANNEL-ISOLATION.md.
 */
describe(`PaymentMethod Channel isolation [ids=${currentIdStrategy()}]`, () => {
    const config = createMarketplaceE2eConfig({}, 3064);
    const { server } = createTestEnvironment(config);
    let fx: MarketplaceFixture;

    const codes = ['e2e-seller-a-method', 'e2e-assigned-method'];
    const create = (client: SimpleGraphQLClient, code: string) =>
        attempt(
            client,
            gql`
                mutation ($input: CreatePaymentMethodInput!) {
                    createPaymentMethod(input: $input) { id code enabled }
                }
            `,
            {
                input: {
                    code,
                    enabled: true,
                    handler: { code: 'dummy-payment-handler', arguments: [{ name: 'automaticSettle', value: 'true' }] },
                    translations: [{ languageCode: 'en', name: `E2E ${code}`, description: '' }],
                },
            },
        );
    const list = async (client: SimpleGraphQLClient): Promise<string[]> =>
        (
            await client.query(gql`query { paymentMethods { items { code } } }`)
        ).paymentMethods.items.map((p: { code: string }) => p.code).sort();
    const del = (client: SimpleGraphQLClient, id: string) =>
        attempt(client, gql`mutation ($id: ID!) { deletePaymentMethod(id: $id) { result message } }`, { id });
    const eligibleAtMarketplaceCheckout = async (): Promise<string[]> => {
        const res = await fx.buyers.b1.shop.query(gql`query { eligiblePaymentMethods { code isEligible } }`);
        return res.eligiblePaymentMethods.map((m: { code: string }) => m.code).sort();
    };

    /** A Super Admin session whose active Channel is the given token (the "operator acting inside a seller Channel" case). */
    async function superAdminOn(token: string): Promise<SimpleGraphQLClient> {
        const c = newClient(config, 'admin');
        await c.asSuperAdmin();
        c.setChannelToken(token);
        return c;
    }

    beforeAll(async () => {
        await server.init({ initialData: INITIAL_DATA, customerCount: 0 });
        fx = await buildMarketplaceFixture(config, server, { readiness: 'defer' });
    }, 240_000);
    afterAll(async () => {
        await server.destroy();
    });

    it('P1 a seller owner can read payment methods but cannot create, update, delete or assign them', async () => {
        const a = fx.sellers.A.admin;
        const created = await create(a, 'e2e-denied');
        const updated = await attempt(a, gql`mutation { updatePaymentMethod(input: { id: "1", enabled: false }) { id } }`);
        const deleted = await del(a, '1');
        const assigned = await attempt(
            a,
            gql`mutation ($input: AssignPaymentMethodsToChannelInput!) { assignPaymentMethodsToChannel(input: $input) { id } }`,
            { input: { paymentMethodIds: ['1'], channelId: fx.sellers.A.channelId } },
        );
        observe('P1', { created: created.code, updated: updated.code, deleted: deleted.code, assigned: assigned.code });
        for (const r of [created, updated, deleted, assigned]) {
            expect(r.ok).toBe(false);
            expect(r.code).toBe('FORBIDDEN');
        }
        expect(await list(a)).toEqual([]); // the platform's Default-Channel method is not in the seller Channel
    });

    it('P2 a method created by an operator while a seller Channel is active is also assigned to Default and is eligible at marketplace checkout', async () => {
        const opInA = await superAdminOn(fx.sellers.A.channelToken);
        const made = await create(opInA, codes[0]);
        expect(made.ok).toBe(true);
        const defaultView = await list(fx.superAdmin);
        const aView = await list(fx.sellers.A.admin);
        const bView = await list(fx.sellers.B.admin);
        await resetCart(fx.buyers.b1.shop);
        const { stoppedAt } = await checkoutUpToPayment(fx, fx.buyers.b1, 'b1', [{ sku: 'A-PHYS-1', quantity: 1 }]);
        expect(stoppedAt).toBeUndefined();
        const eligible = await eligibleAtMarketplaceCheckout();
        await resetCart(fx.buyers.b1.shop);
        observe('P2', { defaultView, aView, bView, eligibleAtMarketplaceCheckout: eligible });
        expect(aView).toContain(codes[0]);
        expect(bView).not.toContain(codes[0]); // read isolation between sellers holds
        // The finding: it is also in Default, and so offered to any marketplace buyer, whatever seller they buy from.
        expect(defaultView).toContain(codes[0]);
        expect(eligible).toContain(codes[0]);
        finding(
            'P2',
            'A PaymentMethod created while a seller Channel is active is also assigned to the Default Channel (core assignToCurrentChannel), so it is an eligible payment method at marketplace checkout for every seller, and a seller owner is not shown that.',
        );
    });

    it('P3 deleting it with the seller Channel token only unassigns that Channel; it stays in Default and stays eligible', async () => {
        const opInA = await superAdminOn(fx.sellers.A.channelToken);
        const id = (await fx.superAdmin.query(gql`query { paymentMethods { items { id code } } }`)).paymentMethods.items.find(
            (p: any) => p.code === codes[0],
        ).id;
        const deleted = await del(opInA, id);
        const aView = await list(fx.sellers.A.admin);
        const defaultView = await list(fx.superAdmin);
        observe('P3', { result: deleted.data?.deletePaymentMethod, aView, defaultView });
        expect(deleted.data.deletePaymentMethod.result).toBe('DELETED');
        expect(aView).not.toContain(codes[0]);
        expect(defaultView).toContain(codes[0]);
        finding(
            'P3',
            'deletePaymentMethod with a seller Channel token reports DELETED but only removes the Channel assignment; the method remains in Default (and eligible at marketplace checkout) until it is deleted with the Default Channel token.',
        );
        // Cleanup with the Default token (core only deletes outright from Default).
        const final = await del(fx.superAdmin, id);
        expect(final.data.deletePaymentMethod.result).toBe('DELETED');
        expect(await list(fx.superAdmin)).not.toContain(codes[0]);
    });

    it('P4 control: a method created in Default and then assigned to one seller Channel is visible to that seller only, and is also still in Default', async () => {
        const made = await create(fx.superAdmin, codes[1]);
        expect(made.ok).toBe(true);
        const id = made.data.createPaymentMethod.id;
        const assigned = await attempt(
            fx.superAdmin,
            gql`mutation ($input: AssignPaymentMethodsToChannelInput!) { assignPaymentMethodsToChannel(input: $input) { id } }`,
            { input: { paymentMethodIds: [id], channelId: fx.sellers.A.channelId } },
        );
        expect(assigned.ok).toBe(true);
        const aView = await list(fx.sellers.A.admin);
        const bView = await list(fx.sellers.B.admin);
        const defaultView = await list(fx.superAdmin);
        observe('P4', { aView, bView, defaultView });
        expect(aView).toContain(codes[1]);
        expect(bView).not.toContain(codes[1]);
        expect(defaultView).toContain(codes[1]);
        // Core refuses to delete it from Default while a seller Channel still uses it (no force flag exposed in the Admin API).
        const refused = await del(fx.superAdmin, id);
        observe('P4', { deleteFromDefaultWhileAssigned: refused.data?.deletePaymentMethod });
        expect(refused.data.deletePaymentMethod.result).toBe('NOT_DELETED');
    });
});

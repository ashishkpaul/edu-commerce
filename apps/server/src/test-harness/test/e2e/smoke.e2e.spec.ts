import { DefaultJobQueuePlugin, InitialData, LanguageCode } from '@vendure/core';
import { createTestEnvironment } from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SellerMarketplacePlugin } from '../../../plugins/seller-marketplace';
import { createE2eConfig } from '../../e2e-config';

/**
 * Smoke test for the end-to-end harness itself (Vendure 3.9.0, PostgreSQL).
 * It proves the harness can: create a throwaway database, boot Vendure with the marketplace plugin
 * through Vendure's own test server, log in as Super Admin and reach both APIs.
 * It proves nothing about marketplace behaviour; the baseline suites do that.
 */
describe('e2e harness smoke', () => {
    const config = createE2eConfig({
        plugins: [
            DefaultJobQueuePlugin,
            SellerMarketplacePlugin.init({
                isDev: true,
                otpHmacSecret: 'e2e-otp-secret-not-a-real-secret',
                notificationDispatcher: async () => undefined,
            }),
        ],
    });
    const { server, adminClient, shopClient } = createTestEnvironment(config);

    beforeAll(async () => {
        await server.init({ initialData: E2E_INITIAL_DATA, customerCount: 0 });
        await adminClient.asSuperAdmin();
    });

    afterAll(async () => {
        await server.destroy();
    });

    it('runs on PostgreSQL, not the default sql.js', async () => {
        expect(config.dbConnectionOptions.type).toBe('postgres');
        const { activeAdministrator } = await adminClient.query(gql`
            query { activeAdministrator { id emailAddress } }
        `);
        expect(activeAdministrator.emailAddress).toBeTruthy();
    });

    it('has the Default Channel from initial data', async () => {
        const { channels } = await adminClient.query(gql`
            query { channels { items { code token } } }
        `);
        expect(channels.items.map((c: { code: string }) => c.code)).toContain('__default_channel__');
    });

    it('registered the marketplace plugin in the Shop API schema', async () => {
        const { __type } = await shopClient.query(gql`
            query { __type(name: "Mutation") { fields { name } } }
        `);
        const names = __type.fields.map((f: { name: string }) => f.name);
        expect(names).toContain('startSellerApplication');
    });
});

const E2E_INITIAL_DATA: InitialData = {
    defaultLanguage: LanguageCode.en,
    defaultZone: 'Asia',
    taxRates: [{ name: 'No tax', percentage: 0 }],
    shippingMethods: [],
    paymentMethods: [],
    countries: [{ name: 'India', code: 'IN', zone: 'Asia' }],
    collections: [],
};

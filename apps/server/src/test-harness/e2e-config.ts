import { mergeConfig, PartialVendureConfig } from '@vendure/core';
import type { VendureConfig } from '@vendure/core';
import { PostgresInitializer, registerInitializer, testConfig } from '@vendure/testing';
import { resolveE2eDatabase } from './pg-guard';

/**
 * Base configuration for end-to-end tests: Vendure's own `testConfig` on a disposable local
 * PostgreSQL. It deliberately does NOT import `vendure-config.ts`, so no production setting,
 * secret, Redis queue, asset bucket or e-mail transport can leak in. Plugins under test are
 * passed in explicitly.
 *
 * Remember that `mergeConfig` replaces arrays. If a test sets `shippingOptions.fulfillmentHandlers`
 * it must include `manualFulfillmentHandler` itself.
 */
export function createE2eConfig(
    overrides: PartialVendureConfig = {},
    port = 3050,
): Required<VendureConfig> {
    const db = resolveE2eDatabase(process.env);
    registerInitializer('postgres', new PostgresInitializer());
    return mergeConfig(
        mergeConfig(testConfig, {
            apiOptions: { port },
            authOptions: { superadminCredentials: { identifier: 'superadmin', password: 'superadmin1' } },
            dbConnectionOptions: {
                type: 'postgres',
                host: db.host,
                port: db.port,
                username: db.username,
                password: db.password,
                // Set to true by PostgresInitializer on its own throwaway `e2e_<file>` database only.
                synchronize: false,
                logging: false,
            },
        }),
        overrides,
    );
}

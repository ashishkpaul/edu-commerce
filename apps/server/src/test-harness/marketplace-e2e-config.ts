import {
    AutoIncrementIdStrategy,
    DefaultJobQueuePlugin,
    DefaultSearchPlugin,
    dummyPaymentHandler,
    PartialVendureConfig,
    VendureConfig,
} from '@vendure/core';
import { createE2eConfig } from './e2e-config';
import { SellerMarketplacePlugin } from '../plugins/seller-marketplace';
import { FulfilmentDispatchPlugin } from '../plugins/fulfilment-dispatch/fulfilment-dispatch.plugin';

export type E2eIdStrategy = 'testing' | 'default';

/**
 * Which ID strategy a run uses. Chosen once, when the config is built, from `E2E_ID_STRATEGY`:
 * `testing` (default) is Vendure's `T_` test strategy; `default` is Vendure's own auto-increment
 * strategy, which is what production uses. The two runs are separate vitest invocations; the
 * strategy is never switched inside a process.
 */
export function currentIdStrategy(env: Record<string, string | undefined> = process.env): E2eIdStrategy {
    const raw = env.E2E_ID_STRATEGY ?? 'testing';
    if (raw !== 'testing' && raw !== 'default') {
        throw new Error(`E2E_ID_STRATEGY must be "testing" or "default", got "${raw}".`);
    }
    return raw;
}

// Fake, test-only values. Never real credentials.
export const E2E_OTP_HMAC_SECRET = 'e2e-otp-hmac-secret-not-a-real-secret';
export const E2E_EMAIL_TOKEN_KEY = 'e2e-email-token-key-not-a-real-secret';

/**
 * Marketplace configuration for the baseline suites: PR A's disposable-server config plus the
 * marketplace plugin and Vendure's dummy payment handler. It does not load vendure-config.ts.
 * See docs/testing/PR-B-BASELINE-TEST-PLAN.md section 2.2 for what is deliberately not booted.
 */
export function createMarketplaceE2eConfig(
    overrides: PartialVendureConfig = {},
    port = 3050,
    /** Test-only plugins appended after the marketplace plugin (event recorders and the like). */
    extraPlugins: NonNullable<PartialVendureConfig['plugins']> = [],
): Required<VendureConfig> {
    // The OTP is delivered as an AES-GCM token; the fixture decrypts it with the application's own
    // function, which reads this variable. Test-process only.
    process.env.EMAIL_TOKEN_ENCRYPTION_KEY = E2E_EMAIL_TOKEN_KEY;
    const config = createE2eConfig(
        {
            plugins: [
                DefaultJobQueuePlugin,
                DefaultSearchPlugin,
                SellerMarketplacePlugin.init({
                    isDev: true,
                    otpHmacSecret: E2E_OTP_HMAC_SECRET,
                    enableSellerApplications: true,
                    enableLegacySellerRegistration: false,
                    requirePhoneVerification: false,
                    // The real default (true) is kept: sellers are approved through approveSeller.
                    notificationDispatcher: async () => undefined,
                }),
                ...extraPlugins,
                // Test-only opt-in (PR A check A1): register the disabled dispatch foundation exactly as vendure-config.ts does.
                ...(process.env.E2E_WITH_DISPATCH_PLUGIN === '1' && !extraPlugins.includes(FulfilmentDispatchPlugin as never)
                    ? [FulfilmentDispatchPlugin.init({ enabled: false })]
                    : []),
            ],
            paymentOptions: { paymentMethodHandlers: [dummyPaymentHandler] },
            ...overrides,
        },
        port,
    );
    if (currentIdStrategy() === 'default') {
        // Vendure's own production default; nothing is wrapped or weakened.
        config.entityOptions.entityIdStrategy = new AutoIncrementIdStrategy();
    }
    return config;
}

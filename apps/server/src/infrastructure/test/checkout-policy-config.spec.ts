import { DefaultGuestCheckoutStrategy, DefaultOrderByCodeAccessStrategy } from '@vendure/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Loads the REAL `vendure-config.ts` and checks the checkout policy (ADR-021 Amendment 1, DEC-103) is what the
 * application actually runs with. The e2e harness builds its own configuration and does not load this file, so
 * this test is what stops the e2e proof and production configuration drifting apart.
 */
async function loadRealConfig(env: Record<string, string>) {
    vi.resetModules();
    for (const [key, value] of Object.entries(env)) {
        vi.stubEnv(key, value);
    }
    // Held in a variable on purpose: see review-gate-config.spec.ts.
    const configPath = '../../vendure-config';
    const mod = await import(/* @vite-ignore */ configPath);
    return mod.config as import('@vendure/core').VendureConfig;
}

const DEV_ENV = { APP_ENV: 'dev', MCP_TOKEN_SECRET: 'm'.repeat(32) };

// Made-up values only. Same complete production environment `assertProdEnv` accepts as in review-gate-config.spec.ts;
// keep the two in step if a required production variable is added.
const PRODUCTION_ENV: Record<string, string> = {
    APP_ENV: 'production',
    COOKIE_SECRET: 'cookie-secret-value',
    OTP_HMAC_SECRET: 'otp-secret-value',
    SUPERADMIN_USERNAME: 'ops',
    SUPERADMIN_PASSWORD: 'a-strong-password-1',
    CORS_ORIGINS: 'https://saa9vi.com',
    STOREFRONT_URL: 'https://saa9vi.com',
    DASHBOARD_URL: 'https://core.saa9vi.com/dashboard',
    EMAIL_FROM_ADDRESS: '"Saa9vi" <noreply@saa9vi.com>',
    EMAIL_TRANSPORT: 'smtp',
    SMTP_HOST: 'smtp.internal',
    SMTP_USER: 'smtp-user',
    SMTP_PASS: 'smtp-pass',
    SELLER_NOTIFICATION_RECIPIENTS: 'ops@saa9vi.com',
    RECAPTCHA_SECRET_KEY: 'recaptcha',
    EMAIL_TOKEN_ENCRYPTION_KEY: 'a'.repeat(44),
    MCP_TOKEN_SECRET: 'm'.repeat(32),
    ASSET_URL_PREFIX: 'https://core.saa9vi.com/assets/',
    RAZORPAY_CREDENTIAL_ENCRYPTION_KEY: 'r'.repeat(48),
    BBB_SERVER_SECRET_ENCRYPTION_KEY: 'b'.repeat(48),
    DB_HOST: 'db.internal',
    DB_PORT: '5432',
    DB_NAME: 'saa9vi',
    DB_USERNAME: 'saa9vi',
    DB_PASSWORD: 'db-password',
    REDIS_HOST: 'redis.internal',
    REDIS_PASSWORD: 'redis-password',
    REDIS_QUEUE_PREFIX: 'saa9vi-prod',
    S3_BUCKET: 'saa9vi-prod-assets',
    S3_REGION: 'ap-mumbai-1',
    S3_ACCESS_KEY_ID: 's3-access-key',
    S3_SECRET_ACCESS_KEY: 's3-secret-key',
    S3_ENDPOINT: 'https://objectstorage.example.test',
    S3_FORCE_PATH_STYLE: 'true',
};


describe('checkout policy in the real vendure-config', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('guest checkout is disabled', async () => {
        const config = await loadRealConfig(DEV_ENV);
        const strategy = config.orderOptions?.guestCheckoutStrategy as DefaultGuestCheckoutStrategy;
        expect(strategy).toBeInstanceOf(DefaultGuestCheckoutStrategy);
        expect((strategy as unknown as { options: { allowGuestCheckouts: boolean } }).options.allowGuestCheckouts).toBe(false);
    }, 60_000);

    it('anonymous order-by-code access is disabled; the owner keeps access', async () => {
        const config = await loadRealConfig(DEV_ENV);
        const strategy = config.orderOptions?.orderByCodeAccessStrategy as DefaultOrderByCodeAccessStrategy;
        expect(strategy).toBeInstanceOf(DefaultOrderByCodeAccessStrategy);
        const justPlaced = { orderPlacedAt: new Date(), customer: { user: { id: 7 } } } as never;
        const anonymous = { activeUserId: undefined } as never;
        const owner = { activeUserId: 7 } as never;
        const otherBuyer = { activeUserId: 8 } as never;
        expect(strategy.canAccessOrder(anonymous, justPlaced)).toBe(false);
        expect(strategy.canAccessOrder(owner, justPlaced)).toBe(true);
        expect(strategy.canAccessOrder(otherBuyer, justPlaced)).toBe(false);
    }, 60_000);

    it.each([
        ['development', DEV_ENV],
        ['production', PRODUCTION_ENV],
    ])('the policy is identical in %s (no environment switch)', async (_name, env) => {
        const config = await loadRealConfig(env);
        const guest = config.orderOptions?.guestCheckoutStrategy as DefaultGuestCheckoutStrategy;
        expect(guest).toBeInstanceOf(DefaultGuestCheckoutStrategy);
        expect((guest as unknown as { options: { allowGuestCheckouts: boolean } }).options.allowGuestCheckouts).toBe(false);
        const byCode = config.orderOptions?.orderByCodeAccessStrategy as DefaultOrderByCodeAccessStrategy;
        expect(byCode).toBeInstanceOf(DefaultOrderByCodeAccessStrategy);
        const justPlaced = { orderPlacedAt: new Date(), customer: { user: { id: 7 } } } as never;
        expect(byCode.canAccessOrder({ activeUserId: undefined } as never, justPlaced)).toBe(false);
        expect(byCode.canAccessOrder({ activeUserId: 7 } as never, justPlaced)).toBe(true);
    }, 60_000);
});

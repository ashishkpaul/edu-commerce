import { afterEach, describe, expect, it, vi } from 'vitest';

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


async function loadConfig(env: Record<string, string | undefined>) {
    vi.resetModules();
    for (const [key, value] of Object.entries(env)) {
        vi.stubEnv(key, value ?? '');
        if (value === undefined) {
            delete process.env[key];
        }
    }
    // Paths are held in variables so the test tsconfig does not pull `vendure-config.ts` into its type check.
    const pluginPath = '@vendure/asset-server-plugin';
    const configPath = '../../vendure-config';
    const { AssetServerPlugin } = await import(/* @vite-ignore */ pluginPath);
    await import(/* @vite-ignore */ configPath);
    return AssetServerPlugin.options as { storageStrategyFactory?: unknown; assetUrlPrefix?: string };
}

describe('asset storage through the real vendure-config', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('production with every S3 setting uses the S3 strategy and the configured asset URL prefix', async () => {
        const options = await loadConfig(PRODUCTION_ENV);
        expect(typeof options.storageStrategyFactory).toBe('function');
        expect(options.assetUrlPrefix).toBe('https://core.saa9vi.com/assets/');
    }, 60_000);

    it.each(['S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'])('production without %s refuses to start, naming the variable', async name => {
        await expect(loadConfig({ ...PRODUCTION_ENV, [name]: undefined })).rejects.toThrow(new RegExp(name));
    }, 60_000);

    it('development keeps local disk even when S3 settings exist', async () => {
        const options = await loadConfig({ ...PRODUCTION_ENV, APP_ENV: 'dev' });
        expect(options.storageStrategyFactory).toBeUndefined();
    }, 60_000);
});

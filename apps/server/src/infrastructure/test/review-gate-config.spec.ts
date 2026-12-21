import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Loads the REAL `vendure-config.ts` with a complete production environment (the same one `assertProdEnv`
 * accepts), so the review-submission gate is checked end to end through the real configuration, including the
 * case where `REVIEWS_SUBMISSION_OPEN` is missing entirely. Task 13.6, DEC-074 item 3.
 */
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

async function loadGate(env: Record<string, string | undefined>) {
    vi.resetModules();
    for (const [key, value] of Object.entries({ REVIEWS_SUBMISSION_OPEN: undefined, ...env })) {
        vi.stubEnv(key, value ?? '');
        if (value === undefined) {
            delete process.env[key];
        }
    }
    // The module paths are held in variables on purpose: the test tsconfig does not carry the server's
    // `environment.d.ts`, so a literal import would drag all of `vendure-config.ts` into its type check.
    const pluginPath = '../../plugins/buyer-engagement/reviews/reviews.plugin';
    const configPath = '../../vendure-config';
    const { ReviewsPlugin } = await import(/* @vite-ignore */ pluginPath);
    await import(/* @vite-ignore */ configPath);
    return ReviewsPlugin.options as { submissionOpen: boolean; warnWhenSubmissionOpen: boolean };
}

describe('review submission gate through the real vendure-config', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('production with REVIEWS_SUBMISSION_OPEN missing is CLOSED', async () => {
        const options = await loadGate(PRODUCTION_ENV);
        expect(options.submissionOpen).toBe(false);
    }, 60_000);

    it.each(['', '  ', 'false', 'FALSE', 'True', '1', 'yes', 'tru'])('production with REVIEWS_SUBMISSION_OPEN=%j is CLOSED', async value => {
        const options = await loadGate({ ...PRODUCTION_ENV, REVIEWS_SUBMISSION_OPEN: value });
        expect(options.submissionOpen).toBe(false);
    }, 60_000);

    it('production with REVIEWS_SUBMISSION_OPEN=true is OPEN and will warn at startup', async () => {
        const options = await loadGate({ ...PRODUCTION_ENV, REVIEWS_SUBMISSION_OPEN: 'true' });
        expect(options.submissionOpen).toBe(true);
        expect(options.warnWhenSubmissionOpen).toBe(true);
    }, 60_000);

    it('development with the variable missing is OPEN without a warning; an explicit false closes it', async () => {
        const dev = await loadGate({ APP_ENV: 'dev', MCP_TOKEN_SECRET: 'm'.repeat(32) });
        expect(dev.submissionOpen).toBe(true);
        expect(dev.warnWhenSubmissionOpen).toBe(false);
        const closed = await loadGate({ APP_ENV: 'dev', MCP_TOKEN_SECRET: 'm'.repeat(32), REVIEWS_SUBMISSION_OPEN: 'false' });
        expect(closed.submissionOpen).toBe(false);
    }, 60_000);
});

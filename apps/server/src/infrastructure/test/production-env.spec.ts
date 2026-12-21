import { describe, expect, it } from 'vitest';

import { assertProdEnv, getMissingProdEnv, REQUIRED_PROD_ENV, resolveReviewSubmissionOpen, resolveTrustProxyHops } from '../production-env';

const goodEnv: Record<string, string> = {
    COOKIE_SECRET: 'cookie-secret-value',
    OTP_HMAC_SECRET: 'otp-secret-value',
    SUPERADMIN_USERNAME: 'ops',
    SUPERADMIN_PASSWORD: 'a-strong-password-1',
    CORS_ORIGINS: 'https://saa9vi.com',
    STOREFRONT_URL: 'https://saa9vi.com',
    DASHBOARD_URL: 'https://core.saa9vi.com/dashboard',
    EMAIL_FROM_ADDRESS: '"Saa9vi" <noreply@saa9vi.com>',
    SELLER_NOTIFICATION_RECIPIENTS: 'ops@saa9vi.com, support@saa9vi.com',
    RECAPTCHA_SECRET_KEY: 'recaptcha',
    EMAIL_TOKEN_ENCRYPTION_KEY: 'a'.repeat(64),
    MCP_TOKEN_SECRET: 'm'.repeat(32),
    ASSET_URL_PREFIX: 'https://assets.saa9vi.com/assets/',
    RAZORPAY_CREDENTIAL_ENCRYPTION_KEY: 'r'.repeat(36),
    BBB_SERVER_SECRET_ENCRYPTION_KEY: 'b'.repeat(36),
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

describe('production environment checks', () => {
    it('includes the S3 asset storage checks (names only)', () => {
        const { S3_BUCKET: _bucket, ...withoutBucket } = goodEnv as Record<string, string>;
        expect(getMissingProdEnv(withoutBucket, false)).toEqual(['S3_BUCKET']);
        expect(getMissingProdEnv({ ...goodEnv, S3_ENDPOINT: 'http://insecure.example.test' }, false)).toEqual([
            expect.stringMatching(/^S3_ENDPOINT \(/),
        ]);
        expect(getMissingProdEnv({}, true)).toEqual([]);
    });

    it('requires nothing in development', () => {
        expect(getMissingProdEnv({}, true)).toEqual([]);
    });

    it('accepts a complete production environment', () => {
        expect(getMissingProdEnv(goodEnv, false)).toEqual([]);
        expect(() => assertProdEnv(goodEnv, false)).not.toThrow();
    });

    it.each(['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USERNAME', 'DB_PASSWORD'])('requires %s', name => {
        const { [name]: _omit, ...rest } = goodEnv;
        expect(getMissingProdEnv(rest, false)).toEqual([name]);
        expect(getMissingProdEnv({ ...goodEnv, [name]: '   ' }, false)).toEqual([name]);
    });

    it.each(['0', '65536', 'abc', '54.32', '-1', '5432x'])('refuses DB_PORT %s', port => {
        const problems = getMissingProdEnv({ ...goodEnv, DB_PORT: port }, false);
        expect(problems).toHaveLength(1);
        expect(problems[0]).toMatch(/^DB_PORT/);
    });

    it('requires the links and sender that emails are built from', () => {
        for (const name of ['DASHBOARD_URL', 'EMAIL_FROM_ADDRESS', 'SELLER_NOTIFICATION_RECIPIENTS', 'OTP_HMAC_SECRET']) {
            const { [name]: _omit, ...rest } = goodEnv;
            expect(getMissingProdEnv(rest, false)).toEqual([name]);
        }
    });

    it('refuses URLs that are not http or https, and the placeholder asset domain', () => {
        expect(getMissingProdEnv({ ...goodEnv, DASHBOARD_URL: 'core.saa9vi.com/dashboard' }, false)[0]).toMatch(
            /^DASHBOARD_URL/,
        );
        expect(getMissingProdEnv({ ...goodEnv, STOREFRONT_URL: 'ftp://saa9vi.com' }, false)[0]).toMatch(
            /^STOREFRONT_URL/,
        );
        expect(
            getMissingProdEnv({ ...goodEnv, ASSET_URL_PREFIX: 'https://cdn.my-shop.com/assets/' }, false)[0],
        ).toMatch(/my-shop\.com/);
    });

    it('requires full origins in CORS_ORIGINS', () => {
        expect(getMissingProdEnv({ ...goodEnv, CORS_ORIGINS: 'https://a.example.com,http://localhost:3000' }, false)).toEqual([]);
        for (const bad of ['core.saa9vi.com', 'https://core.saa9vi.com/', 'https://core.saa9vi.com/path', 'https://a.example.com,b.example.com']) {
            const problems = getMissingProdEnv({ ...goodEnv, CORS_ORIGINS: bad }, false);
            expect(problems).toHaveLength(1);
            expect(problems[0]).toMatch(/^CORS_ORIGINS/);
        }
    });

    it('requires ASSET_URL_PREFIX to end with a slash', () => {
        const problems = getMissingProdEnv({ ...goodEnv, ASSET_URL_PREFIX: 'https://core.saa9vi.com' }, false);
        expect(problems).toHaveLength(1);
        expect(problems[0]).toMatch(/^ASSET_URL_PREFIX \(must end with/);
    });

    it('accepts bare reCAPTCHA hostnames and none at all, and refuses URLs', () => {
        expect(getMissingProdEnv({ ...goodEnv, RECAPTCHA_ALLOWED_HOSTNAMES: 'storefront.saa9vi.com, saa9vi.com' }, false)).toEqual([]);
        expect(getMissingProdEnv({ ...goodEnv, RECAPTCHA_ALLOWED_HOSTNAMES: '' }, false)).toEqual([]);
        for (const bad of ['https://storefront.saa9vi.com', 'storefront.saa9vi.com/', 'storefront.saa9vi.com:3000']) {
            const problems = getMissingProdEnv({ ...goodEnv, RECAPTCHA_ALLOWED_HOSTNAMES: bad }, false);
            expect(problems).toHaveLength(1);
            expect(problems[0]).toMatch(/^RECAPTCHA_ALLOWED_HOSTNAMES/);
        }
    });

    it('needs a public https MCP_ISSUER only when MCP is enabled in production', () => {
        expect(getMissingProdEnv({ ...goodEnv, MCP_ISSUER: 'http://localhost:3000' }, false)).toEqual([]);
        for (const issuer of [undefined, '', 'http://localhost:3000', 'https://localhost:3000', 'http://core.saa9vi.com', 'not a url']) {
            const problems = getMissingProdEnv({ ...goodEnv, ENABLE_MCP_IN_PROD: 'true', MCP_ISSUER: issuer }, false);
            expect(problems).toHaveLength(1);
            expect(problems[0]).toMatch(/^MCP_ISSUER/);
        }
        expect(getMissingProdEnv({ ...goodEnv, ENABLE_MCP_IN_PROD: 'true', MCP_ISSUER: 'https://core.saa9vi.com' }, false)).toEqual([]);
    });

    it('refuses an OTP secret equal to the cookie secret', () => {
        const problems = getMissingProdEnv({ ...goodEnv, OTP_HMAC_SECRET: goodEnv.COOKIE_SECRET }, false);
        expect(problems).toEqual(['OTP_HMAC_SECRET (must differ from COOKIE_SECRET)']);
    });

    it('needs at least one email address among the seller notification recipients', () => {
        const problems = getMissingProdEnv({ ...goodEnv, SELLER_NOTIFICATION_RECIPIENTS: ' , ops-team ' }, false);
        expect(problems).toEqual(['SELLER_NOTIFICATION_RECIPIENTS (must list at least one email address)']);
    });

    it('still reports the Redis variables', () => {
        const { REDIS_HOST: _omit, ...rest } = goodEnv;
        expect(getMissingProdEnv(rest, false)).toEqual(['REDIS_HOST']);
    });

    it('names every problem in one error and never prints a value', () => {
        const env = { ...goodEnv, DB_PORT: 'abc', DB_PASSWORD: '' };
        let message = '';
        try {
            assertProdEnv(env, false);
        } catch (error) {
            message = (error as Error).message;
        }
        expect(message).toContain('DB_PASSWORD');
        expect(message).toContain('DB_PORT');
        expect(message).not.toContain('abc');
        expect(message).not.toContain(goodEnv.COOKIE_SECRET);
    });

    it('lists no variable twice', () => {
        expect(new Set(REQUIRED_PROD_ENV).size).toBe(REQUIRED_PROD_ENV.length);
    });
});

describe('resolveTrustProxyHops', () => {
    it('defaults to 1 when unset', () => {
        expect(resolveTrustProxyHops({})).toBe(1);
    });

    it('treats a blank value (a copied .env.example line) as unset, not as 0', () => {
        expect(resolveTrustProxyHops({ TRUST_PROXY_HOPS: '' })).toBe(1);
        expect(resolveTrustProxyHops({ TRUST_PROXY_HOPS: '  ' })).toBe(1);
    });

    it('accepts an explicit count, including 0 for no proxy', () => {
        expect(resolveTrustProxyHops({ TRUST_PROXY_HOPS: '0' })).toBe(0);
        expect(resolveTrustProxyHops({ TRUST_PROXY_HOPS: '2' })).toBe(2);
    });

    it.each(['abc', '-1', '1.5', '11'])('refuses %s instead of guessing', value => {
        expect(() => resolveTrustProxyHops({ TRUST_PROXY_HOPS: value })).toThrow(/TRUST_PROXY_HOPS/);
    });
});

describe('resolveReviewSubmissionOpen', () => {
    it('unset or blank follows the environment: open in development, closed otherwise', () => {
        expect(resolveReviewSubmissionOpen({}, true)).toBe(true);
        expect(resolveReviewSubmissionOpen({ REVIEWS_SUBMISSION_OPEN: '' }, true)).toBe(true);
        expect(resolveReviewSubmissionOpen({ REVIEWS_SUBMISSION_OPEN: '   ' }, true)).toBe(true);
        expect(resolveReviewSubmissionOpen({}, false)).toBe(false);
        expect(resolveReviewSubmissionOpen({ REVIEWS_SUBMISSION_OPEN: '' }, false)).toBe(false);
    });

    it('only the exact text true opens it, in either environment', () => {
        expect(resolveReviewSubmissionOpen({ REVIEWS_SUBMISSION_OPEN: 'true' }, false)).toBe(true);
        expect(resolveReviewSubmissionOpen({ REVIEWS_SUBMISSION_OPEN: ' true ' }, false)).toBe(true);
        expect(resolveReviewSubmissionOpen({ REVIEWS_SUBMISSION_OPEN: 'true' }, true)).toBe(true);
    });

    it.each(['false', 'FALSE', 'True', 'TRUE', '1', 'yes', 'on', 'tru', 'true,false', '0'])('closes for %s even in development', value => {
        expect(resolveReviewSubmissionOpen({ REVIEWS_SUBMISSION_OPEN: value }, true)).toBe(false);
        expect(resolveReviewSubmissionOpen({ REVIEWS_SUBMISSION_OPEN: value }, false)).toBe(false);
    });
});

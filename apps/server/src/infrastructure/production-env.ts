import { getMissingAssetStorageEnv } from './asset-storage.config';
import { getMissingRedisEnv } from './job-queue.config';

/**
 * Production configuration checks (RUNBOOK "Environment variables").
 *
 * `vendure-config.ts` reads `process.env` once and passes it in here, so this module is pure and unit-testable,
 * the same way `job-queue.config.ts` is. Outside development the server refuses to start with a clear list of
 * what is wrong, instead of failing later with a database-driver error or sending a broken link in an email.
 */
export type EnvVars = Record<string, string | undefined>;

/** Variables that must be set and non-blank when `APP_ENV` is not `dev`. */
export const REQUIRED_PROD_ENV = [
    'COOKIE_SECRET',
    'OTP_HMAC_SECRET',
    'SUPERADMIN_USERNAME',
    'SUPERADMIN_PASSWORD',
    'CORS_ORIGINS',
    'STOREFRONT_URL',
    'DASHBOARD_URL',
    'EMAIL_FROM_ADDRESS',
    'SELLER_NOTIFICATION_RECIPIENTS',
    'RECAPTCHA_SECRET_KEY',
    'EMAIL_TOKEN_ENCRYPTION_KEY',
    'MCP_TOKEN_SECRET',
    'ASSET_URL_PREFIX',
    'RAZORPAY_CREDENTIAL_ENCRYPTION_KEY',
    'BBB_SERVER_SECRET_ENCRYPTION_KEY',
    'DB_HOST',
    'DB_PORT',
    'DB_NAME',
    'DB_USERNAME',
    'DB_PASSWORD',
] as const;

/** URL variables that emails and redirects are built from. They must parse as an http(s) URL. */
const URL_ENV = ['STOREFRONT_URL', 'DASHBOARD_URL', 'ASSET_URL_PREFIX'] as const;

function isBlank(value: string | undefined): boolean {
    return !value || value.trim() === '';
}

function isHttpUrl(value: string): boolean {
    try {
        const url = new URL(value.trim());
        return url.protocol === 'https:' || url.protocol === 'http:';
    } catch {
        return false;
    }
}

const HOSTNAME_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;

function splitList(value: string | undefined): string[] {
    return (value ?? '')
        .split(',')
        .map(entry => entry.trim())
        .filter(Boolean);
}

/** True for `https://host` or `http://host:port` exactly as a browser sends it in the Origin header. */
function isHttpOrigin(value: string): boolean {
    try {
        const url = new URL(value);
        return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value;
    } catch {
        return false;
    }
}

function isPublicHttpsUrl(value: string): boolean {
    try {
        const url = new URL(value);
        const host = url.hostname.toLowerCase();
        return (
            url.protocol === 'https:' &&
            host !== 'localhost' &&
            !host.endsWith('.localhost') &&
            host !== '127.0.0.1' &&
            host !== '[::1]'
        );
    } catch {
        return false;
    }
}

/**
 * Problems with the production environment, one readable entry per problem. Empty in development
 * (`isDev`) and when everything is in order. Never includes a value, only variable names.
 */
export function getMissingProdEnv(env: EnvVars, isDev: boolean): string[] {
    if (isDev) {
        return [];
    }
    const problems: string[] = REQUIRED_PROD_ENV.filter(name => isBlank(env[name]));

    const port = env.DB_PORT?.trim();
    if (port && !(/^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535)) {
        problems.push('DB_PORT (must be a whole number from 1 to 65535)');
    }

    for (const name of URL_ENV) {
        const value = env[name];
        if (!isBlank(value) && !isHttpUrl(value as string)) {
            problems.push(`${name} (must be an http or https URL)`);
        }
    }
    if (env.ASSET_URL_PREFIX?.includes('my-shop.com')) {
        problems.push('ASSET_URL_PREFIX (must not use placeholder domain my-shop.com)');
    }

    // CORS_ORIGINS: a browser sends `Origin: https://host` (no path, no trailing slash), and the list is compared as text.
    for (const entry of splitList(env.CORS_ORIGINS)) {
        if (!isHttpOrigin(entry)) {
            problems.push('CORS_ORIGINS (every entry must be a full origin such as https://core.saa9vi.com, with no path or trailing slash)');
            break;
        }
    }

    // The public asset URL is the prefix plus the file path, joined without a separator.
    if (!isBlank(env.ASSET_URL_PREFIX) && isHttpUrl(env.ASSET_URL_PREFIX as string) && !env.ASSET_URL_PREFIX!.trim().endsWith('/')) {
        problems.push('ASSET_URL_PREFIX (must end with "/", for example https://core.saa9vi.com/assets/)');
    }

    // Google reports the bare hostname, so a scheme, path or port in this list can never match and would reject every captcha.
    for (const entry of splitList(env.RECAPTCHA_ALLOWED_HOSTNAMES)) {
        if (!HOSTNAME_PATTERN.test(entry)) {
            problems.push('RECAPTCHA_ALLOWED_HOSTNAMES (bare hostnames only, such as storefront.saa9vi.com)');
            break;
        }
    }

    // MCP in production needs a public issuer; the localhost default would hand out unusable OAuth metadata.
    if (env.ENABLE_MCP_IN_PROD === 'true') {
        const issuer = env.MCP_ISSUER?.trim();
        if (!issuer || !isPublicHttpsUrl(issuer)) {
            problems.push('MCP_ISSUER (required when ENABLE_MCP_IN_PROD=true, and must be a public https URL, not localhost)');
        }
    }

    // OTP hashes must survive a cookie-secret rotation, and one leaked secret must not open both.
    if (!isBlank(env.OTP_HMAC_SECRET) && env.OTP_HMAC_SECRET === env.COOKIE_SECRET) {
        problems.push('OTP_HMAC_SECRET (must differ from COOKIE_SECRET)');
    }

    // Seller applications are always on, so ops must receive the "seller provisioned" notices.
    const recipients = (env.SELLER_NOTIFICATION_RECIPIENTS ?? '')
        .split(',')
        .map(entry => entry.trim())
        .filter(Boolean);
    if (!isBlank(env.SELLER_NOTIFICATION_RECIPIENTS) && !recipients.some(entry => entry.includes('@'))) {
        problems.push('SELLER_NOTIFICATION_RECIPIENTS (must list at least one email address)');
    }

    return [...problems, ...getMissingRedisEnv(env, isDev), ...getMissingAssetStorageEnv(env, isDev)];
}

/** Throws one error naming every problem, or returns when the environment is usable. */
export function assertProdEnv(env: EnvVars, isDev: boolean): void {
    const problems = getMissingProdEnv(env, isDev);
    if (problems.length > 0) {
        throw new Error(`Missing or invalid production environment variables: ${problems.join(', ')}`);
    }
}

/**
 * Express `trust proxy` hop count.
 *
 * Unset **or blank** means 1 (one proxy in front of the server). A blank value matters because a `.env` file
 * copied from `.env.example` holds `TRUST_PROXY_HOPS=` as an empty string, and `Number('')` is `0`, which would
 * silently make every client look like the proxy (per-IP limits then count all users as one). Anything that is
 * not a whole number from 0 to 10 is refused rather than guessed.
 */
export function resolveTrustProxyHops(env: EnvVars): number {
    const raw = env.TRUST_PROXY_HOPS?.trim();
    if (!raw) {
        return 1;
    }
    if (!/^\d+$/.test(raw) || Number(raw) > 10) {
        throw new Error('TRUST_PROXY_HOPS must be a whole number from 0 to 10');
    }
    return Number(raw);
}

/**
 * Whether review submission is open (Task 13.6, DEC-074 item 3). Only the exact text `true` opens it.
 * Unset or blank follows the environment: open in development, closed everywhere else. Any other value
 * (`false`, `yes`, a typo) is closed even in development, so a bad value can never open it.
 */
export function resolveReviewSubmissionOpen(env: EnvVars, isDev: boolean): boolean {
    const raw = env.REVIEWS_SUBMISSION_OPEN?.trim();
    if (!raw) {
        return isDev;
    }
    return raw === 'true';
}

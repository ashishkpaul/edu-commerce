import {
    DefaultPasswordValidationStrategy,
    DefaultSchedulerPlugin,
    DefaultSearchPlugin,
    dummyPaymentHandler,
    VendureConfig,
} from '@vendure/core';
import { AssetServerPlugin } from '@vendure/asset-server-plugin';
import { DashboardPlugin } from '@vendure/dashboard/plugin';
import { EmailPlugin } from '@vendure/email-plugin';
import { GraphiqlPlugin } from '@vendure/graphiql-plugin';
import { HardenPlugin } from '@vendure/harden-plugin';
import { McpPlugin } from '@vendure/mcp-plugin';
import 'dotenv/config';
import path from 'path';
import { BigBlueButtonPlugin } from './plugins/bigbluebutton';
import { FavoritesPlugin } from './plugins/buyer-engagement/favorites';
import { ReviewsPlugin } from './plugins/buyer-engagement/reviews';
import { CustomerAvatarPlugin } from './plugins/customer-avatar/customer-avatar.plugin';
import {
    FeeMode,
    RazorpayCommercePlugin,
    razorpayWebhookRawBodyMiddleware,
} from './plugins/razorpay-commerce';
import {
    MarketplaceChannelAssignmentStrategy,
    SellerMarketplacePlugin,
} from './plugins/seller-marketplace';
import { createJobQueuePlugin, getMissingRedisEnv } from './infrastructure/job-queue.config';
import { createEmailPluginConfig } from './email/configuration/email.config';
import { marketplaceNotificationDispatcher } from './notifications/marketplace-notification.dispatcher';

const IS_DEV = process.env.APP_ENV === 'dev';
// Prefer explicit VENDURE_SERVER_PORT in dev, falling back to hosting PORT or 3000.
const serverPort = +process.env.VENDURE_SERVER_PORT || +process.env.PORT || 3000;

function validateRequiredProdEnv(): void {
    if (IS_DEV) {
        return;
    }
    const required = [
        'COOKIE_SECRET',
        'SUPERADMIN_USERNAME',
        'SUPERADMIN_PASSWORD',
        'CORS_ORIGINS',
        'STOREFRONT_URL',
        'RECAPTCHA_SECRET_KEY',
        'EMAIL_TOKEN_ENCRYPTION_KEY',
        'MCP_TOKEN_SECRET',
        'ASSET_URL_PREFIX',
        'RAZORPAY_CREDENTIAL_ENCRYPTION_KEY',
        'BBB_SERVER_SECRET_ENCRYPTION_KEY',
    ];
    const missing = [
        ...required.filter(name => !process.env[name]?.trim()),
        ...getMissingRedisEnv(process.env, IS_DEV),
    ];
    if (missing.length > 0) {
        throw new Error(
            `Missing required production environment variables: ${missing.join(', ')}`,
        );
    }
    if (process.env.ASSET_URL_PREFIX?.includes('my-shop.com')) {
        throw new Error('ASSET_URL_PREFIX must not use placeholder domain my-shop.com');
    }
}

validateRequiredProdEnv();

const mcpTokenSecret = process.env.MCP_TOKEN_SECRET;
if (!mcpTokenSecret) {
    throw new Error('MCP_TOKEN_SECRET is not set');
}

const trustProxyHops = Number.isFinite(Number(process.env.TRUST_PROXY_HOPS))
    ? Number(process.env.TRUST_PROXY_HOPS)
    : 1;

const parsedCorsOrigins =
    process.env.CORS_ORIGINS?.split(',')
        .map(o => o.trim())
        .filter(Boolean) ?? [];

export const config: VendureConfig = {
    apiOptions: {
        port: serverPort,
        adminApiPath: 'admin-api',
        shopApiPath: 'shop-api',
        trustProxy: trustProxyHops,
        csrfPrevention: !IS_DEV,
        middleware: [
            {
                handler: razorpayWebhookRawBodyMiddleware,
                route: 'webhooks/razorpay',
                beforeListen: true,
            },
        ],
        // In dev, reflect Origin for local tooling; in production require explicit CORS_ORIGINS.
        cors: {
            origin: IS_DEV ? true : parsedCorsOrigins,
            credentials: true,
        },
    },
    authOptions: {
        tokenMethod: ['bearer', 'cookie'],
        superadminCredentials: {
            identifier: process.env.SUPERADMIN_USERNAME,
            password: process.env.SUPERADMIN_PASSWORD,
        },
        cookieOptions: {
            secret: process.env.COOKIE_SECRET,
            httpOnly: true,
            sameSite: 'lax',
            secure: !IS_DEV,
        },
        sessionDuration: process.env.SESSION_DURATION || '7d',
        passwordValidationStrategy: new DefaultPasswordValidationStrategy({
            minLength: 8,
            maxLength: 72,
            regexp: /^(?=.*[A-Za-z])(?=.*\d).+$/,
        }),
        customerChannelAssignmentStrategy: new MarketplaceChannelAssignmentStrategy(),
    },
    dbConnectionOptions: {
              type: 'postgres',
              synchronize: false,
              migrations: [path.join(__dirname, './migrations/*.+(js|ts)')],
              logging: false,
              database: process.env.DB_NAME,
              schema: process.env.DB_SCHEMA,
              host: process.env.DB_HOST,
              port: +process.env.DB_PORT,
              username: process.env.DB_USERNAME,
              password: process.env.DB_PASSWORD,
          },
    paymentOptions: {
        paymentMethodHandlers: IS_DEV ? [dummyPaymentHandler] : [],
    },
    // When adding or altering custom field definitions, the database will
    // need to be updated. See the "Migrations" section in README.md.
    customFields: {},
    plugins: [
        HardenPlugin.init({
            maxQueryComplexity: 5000,
            apiMode: IS_DEV ? 'dev' : 'prod',
            hideFieldSuggestions: !IS_DEV,
        }),
        ...(IS_DEV ? [GraphiqlPlugin.init()] : []),
        AssetServerPlugin.init({
            route: 'assets',
            assetUploadDir: path.join(__dirname, '../static/assets'),
            assetUrlPrefix: IS_DEV ? undefined : process.env.ASSET_URL_PREFIX,
        }),
        DefaultSchedulerPlugin.init(),
        // BullMQ on Redis when REDIS_HOST is set (required outside dev); database queue only in dev without Redis.
        createJobQueuePlugin(process.env, IS_DEV),
        DefaultSearchPlugin.init({ bufferUpdates: false, indexStockStatus: true }),
        EmailPlugin.init(createEmailPluginConfig()),
        DashboardPlugin.init({
            route: 'dashboard',
            appDir: IS_DEV
                ? path.join(__dirname, '../dist/dashboard')
                : path.join(__dirname, 'dashboard'),
        }),
        ...(IS_DEV || process.env.ENABLE_MCP_IN_PROD === 'true'
            ? [
                  McpPlugin.init({
                      oauth: {
                          tokenSecret: mcpTokenSecret,
                          issuer: process.env.MCP_ISSUER ?? `http://localhost:${serverPort}`,
                      },
                  }),
              ]
            : []),
        CustomerAvatarPlugin.init({}),
        BigBlueButtonPlugin.init({
            // AES-256-GCM master key for stored BBB server secrets (PLUGIN-ROADMAP B12). Required in production.
            serverSecretEncryptionKey: process.env.BBB_SERVER_SECRET_ENCRYPTION_KEY,
            previousServerSecretEncryptionKey: process.env.BBB_SERVER_SECRET_ENCRYPTION_KEY_PREVIOUS,
            // A local test BBB server may use plain http in development only.
            allowInsecureServerUrls: IS_DEV,
            // Free-room timing (ADR-005 open gates). Invalid or missing values fall back to the defaults.
            joinGraceSeconds: Number(process.env.BBB_JOIN_GRACE_SECONDS),
            pollIntervalSeconds: Number(process.env.BBB_POLL_INTERVAL_SECONDS),
            endBufferSeconds: Number(process.env.BBB_END_BUFFER_SECONDS),
            callbackBaseUrl: process.env.BBB_CALLBACK_BASE_URL,
            // The invite link for the one invited person is this page plus the token (DEC-084). The storefront page
            // that calls the Shop API is a follow-up; until it exists the Dashboard still shows the token.
            inviteBaseUrl: process.env.STOREFRONT_URL ? `${process.env.STOREFRONT_URL.replace(/\/+$/, '')}/bbb/join` : undefined,
        }),
        FavoritesPlugin.init({
            // Invalid or missing values fall back to the default cap (500).
            maxFavoritesPerCustomer: Number(process.env.FAVORITES_MAX_PER_CUSTOMER),
        }),
        ReviewsPlugin.init({
            // Comma list, for example `PHYSICAL_GOODS,DIGITAL_DOWNLOAD`. Unknown names are ignored and an
            // empty value keeps the default (physical goods only). Prepaid services are attendance-based and
            // always on (DEC-076), so they are not listed here.
            fulfillmentBackedClassifications: (process.env.REVIEWS_FULFILLMENT_BACKED_CLASSIFICATIONS ?? '')
                .split(',')
                .map(value => value.trim())
                .filter(Boolean) as Array<'PHYSICAL_GOODS' | 'DIGITAL_DOWNLOAD'>,
            // `ANONYMISE` (default) or `DELETE`. Legal has not decided review retention yet.
            customerDeletionPolicy:
                process.env.REVIEWS_CUSTOMER_DELETION_POLICY === 'DELETE' ? 'DELETE' : 'ANONYMISE',
            // Seconds of live-session attendance needed to review a prepaid service. Invalid or missing: 600.
            minimumAttendedSeconds: Number(process.env.REVIEWS_MIN_ATTENDED_SECONDS),
            // Invalid or missing values fall back to 1.
            reportHideThreshold: Number(process.env.REVIEWS_REPORT_HIDE_THRESHOLD),
        }),
        SellerMarketplacePlugin.init({
            isDev: IS_DEV,
            storefrontUrl: process.env.STOREFRONT_URL,
            dashboardUrl: process.env.DASHBOARD_URL ?? `http://localhost:${serverPort}/dashboard`,
            recaptchaSecretKey: process.env.RECAPTCHA_SECRET_KEY,
            recaptchaMinScore: process.env.RECAPTCHA_MIN_SCORE
                ? Number(process.env.RECAPTCHA_MIN_SCORE)
                : 0.5,
            recaptchaAllowedHostnames: (process.env.RECAPTCHA_ALLOWED_HOSTNAMES ?? '')
                .split(',')
                .map(h => h.trim())
                .filter(Boolean),
            sellerNotificationRecipients: (process.env.SELLER_NOTIFICATION_RECIPIENTS ?? '')
                .split(',')
                .map(r => r.trim())
                .filter(Boolean),
            enableLegacySellerRegistration: false,
            enableSellerApplications: true,
            requirePhoneVerification: false,
            otpHmacSecret: process.env.OTP_HMAC_SECRET || process.env.COOKIE_SECRET,
            otpTtlMinutes: 10,
            otpMaxAttempts: 5,
            otpResendCooldownSeconds: 60,
            // Without a notificationDispatcher the "Send OTP" mutation succeeds
            // silently and no OTP ever reaches the seller.
            notificationDispatcher: marketplaceNotificationDispatcher,
        }),
        RazorpayCommercePlugin.init({
            encryptionKey: process.env.RAZORPAY_CREDENTIAL_ENCRYPTION_KEY,
            previousEncryptionKey: process.env.RAZORPAY_CREDENTIAL_ENCRYPTION_KEY_PREVIOUS,
            allowDevFallbackKey: IS_DEV,
            platformKeyId: process.env.RAZORPAY_PLATFORM_KEY_ID,
            platformKeySecret: process.env.RAZORPAY_PLATFORM_KEY_SECRET,
            platformWebhookSecret: process.env.RAZORPAY_PLATFORM_WEBHOOK_SECRET,
            apiBaseUrl: process.env.RAZORPAY_API_BASE_URL,
            enableRouteTransfers: process.env.RAZORPAY_ENABLE_ROUTE_TRANSFERS === 'true',
            enableAutoRefunds: process.env.RAZORPAY_ENABLE_AUTO_REFUNDS === 'true',
            allowMarketplacePromotions:
                process.env.RAZORPAY_ALLOW_MARKETPLACE_PROMOTIONS === 'true',
            routeTransfersOnHoldByDefault: process.env.RAZORPAY_ROUTE_ON_HOLD === 'true',
            feeMode:
                process.env.RAZORPAY_PER_ORDER_FEE_MODE === FeeMode.NETTED
                    ? FeeMode.NETTED
                    : FeeMode.SHADOW,
            perOrderFeeMinorUnits: Number.isFinite(
                Number(process.env.RAZORPAY_PER_ORDER_FEE_PAISE),
            )
                ? Number(process.env.RAZORPAY_PER_ORDER_FEE_PAISE)
                : 500,
        }),
    ],
};

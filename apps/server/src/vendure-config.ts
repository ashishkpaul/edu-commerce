import {
    DefaultJobQueuePlugin,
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
import { CustomerAvatarPlugin } from './plugins/customer-avatar/customer-avatar.plugin';
import {
    MarketplaceChannelAssignmentStrategy,
    SellerMarketplacePlugin,
} from './plugins/seller-marketplace';
import { createEmailPluginConfig } from './email/configuration/email.config';
import { marketplaceNotificationDispatcher } from './notifications/marketplace-notification.dispatcher';

const IS_DEV = process.env.APP_ENV === 'dev';
// Prefer explicit VENDURE_SERVER_PORT in dev, falling back to hosting PORT or 3000.
const serverPort = +process.env.VENDURE_SERVER_PORT || +process.env.PORT || 3000;
const useSqlite = process.env.DB_TYPE === 'better-sqlite3' || !process.env.DB_HOST;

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
    ];
    const missing = required.filter(name => !process.env[name]?.trim());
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
    dbConnectionOptions: useSqlite
        ? {
              type: 'better-sqlite3',
              synchronize: true,
              migrations: [],
              logging: false,
              enableWAL: true,
              database: path.join(__dirname, '..', process.env.DB_NAME || 'vendure.sqlite'),
          }
        : {
              type: 'postgres',
              // See the README.md "Migrations" section for an explanation of
              // the `synchronize` and `migrations` options.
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
        DefaultJobQueuePlugin.init({ useDatabaseForBuffer: true }),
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
        SellerMarketplacePlugin.init({
            enableLegacySellerRegistration: false,
            enableSellerApplications: true,
            requirePhoneVerification: false,
            otpTtlMinutes: 10,
            otpMaxAttempts: 5,
            otpResendCooldownSeconds: 60,
            // Without a notificationDispatcher the "Send OTP" mutation succeeds
            // silently and no OTP ever reaches the seller.
            notificationDispatcher: marketplaceNotificationDispatcher,
        }),
    ],
};

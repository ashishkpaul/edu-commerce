import { join } from 'path';

import { EmailPluginOptions } from '@vendure/email-plugin';
import { VendureConfig } from '@vendure/core';

import { createEmailTransport } from './email.transport';
import { MarketplaceTemplateLoader } from './email.template-loader';
import { createEmailHandlers } from './email.handlers';
import { EmailOptions, EmailTransportOptions } from './email.options';

const IS_DEV = process.env.APP_ENV === 'dev';
const serverPort = +process.env.PORT || +process.env.VENDURE_SERVER_PORT || 3000;

/**
 * Reads email configuration from environment variables.
 *
 * Required env vars:
 *   EMAIL_TRANSPORT        'file' | 'smtp'
 *   SMTP_HOST              SMTP host (required for smtp)
 *   SMTP_PORT              SMTP port (default: 2525 in dev)
 *   SMTP_SECURE            'true' | 'false' (default: false in dev)
 *   SMTP_USER              SMTP username (required in production)
 *   SMTP_PASS              SMTP password (required in production)
 *   EMAIL_FROM_ADDRESS     From address for all emails
 *   STOREFRONT_URL         Storefront URL for verification links
 *   DASHBOARD_URL          Dashboard URL for admin links
 *
 * For local development with smtp4dev:
 *   EMAIL_TRANSPORT=smtp
 *   SMTP_HOST=127.0.0.1
 *   SMTP_PORT=2525
 *   SMTP_SECURE=false
 *   (no SMTP_USER / SMTP_PASS unless configured)
 */
export function readEmailOptionsFromEnv(): EmailOptions {
    const transportRaw = process.env.EMAIL_TRANSPORT || (IS_DEV ? 'file' : 'smtp');
    const transport: EmailTransportOptions = {
        transport: transportRaw as 'file' | 'smtp',
    };

    if (transportRaw === 'file') {
        transport.outputPath = join(
            __dirname,
            '../../static/email/test-emails',
        );
        transport.route = 'mailbox';
    } else {
        transport.host = process.env.SMTP_HOST;
        transport.port = process.env.SMTP_PORT ? +process.env.SMTP_PORT : 2525;
        transport.secure = process.env.SMTP_SECURE === 'true';
        transport.user = process.env.SMTP_USER;
        transport.pass = process.env.SMTP_PASS;
        if (IS_DEV) {
            transport.tls = { rejectUnauthorized: false };
        }
    }

    const fromAddress = process.env.EMAIL_FROM_ADDRESS || '"Saa9vi" <noreply@saa9vi.com>';
    const storefrontUrl = process.env.STOREFRONT_URL || 'http://localhost:3001';
    const dashboardUrl = process.env.DASHBOARD_URL || `http://localhost:${serverPort}/dashboard`;

    return {
        transport,
        fromAddress,
        storefrontUrl,
        dashboardUrl,
        verboseSmtp: IS_DEV,
        channelTemplateRoot: join(__dirname, '../../static/email/templates'),
        marketplaceTemplateRoot: join(__dirname, '../templates'),
        defaultTemplateRoot: join(__dirname, '../../static/email/templates'),
    };
}

/**
 * Builds the Vendure EmailPlugin configuration from environment variables.
 *
 * In production, EMAIL_TRANSPORT=smtp is required. Missing SMTP settings
 * cause a startup error rather than a silent fallback.
 *
 * Use this in vendure-config.ts:
 *   EmailPlugin.init(createEmailPluginConfig())
 */
export function createEmailPluginConfig(): EmailPluginOptions {
    const options = readEmailOptionsFromEnv();

    // In production, require SMTP. Never silently fall back to file.
    if (!IS_DEV && options.transport.transport !== 'smtp') {
        throw new Error(
            'EMAIL_TRANSPORT=smtp is required in production. ' +
            'Set EMAIL_TRANSPORT=smtp and configure SMTP_HOST, SMTP_USER, SMTP_PASS.',
        );
    }

    if (IS_DEV && options.transport.transport === 'file') {
        return {
            handlers: createEmailHandlers(),
            templateLoader: new MarketplaceTemplateLoader(
                options.channelTemplateRoot!,
                options.marketplaceTemplateRoot!,
                options.defaultTemplateRoot!,
            ),
            transport: {
                type: 'file',
            },
            devMode: true,
            outputPath: options.transport.outputPath!,
            route: options.transport.route,
            globalTemplateVars: {
                fromAddress: options.fromAddress,
                storefrontUrl: options.storefrontUrl,
                dashboardUrl: options.dashboardUrl,
            },
        } as unknown as EmailPluginOptions;
    }

    // SMTP transport (dev or production)
    const transportConfig = createEmailTransport(options.transport);

    // The EmailProcessor requires outputPath even for SMTP transport
    // (used for temporary file storage during email generation).
    const smtpOutputPath = join(
        __dirname,
        '../../static/email/test-emails',
    );

    return {
        handlers: createEmailHandlers(),
        templateLoader: new MarketplaceTemplateLoader(
            options.channelTemplateRoot!,
            options.marketplaceTemplateRoot!,
            options.defaultTemplateRoot!,
        ),
        ...transportConfig,
        outputPath: smtpOutputPath,
        globalTemplateVars: {
            fromAddress: options.fromAddress,
            storefrontUrl: options.storefrontUrl,
            dashboardUrl: options.dashboardUrl,
        },
    } as unknown as EmailPluginOptions;
}

/**
 * Returns the VendureConfig email plugin entry.
 * Use this to merge email configuration into the main VendureConfig.
 */
export function emailPluginEntry() {
    return {
        __emailPluginConfig: createEmailPluginConfig(),
    } as unknown as VendureConfig;
}
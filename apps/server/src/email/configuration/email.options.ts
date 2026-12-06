import { ID } from '@vendure/core';

/**
 * Environment-driven email transport configuration.
 *
 * Supported modes:
 *   - file: Vendure dev mailbox (files written to disk)
 *   - smtp: Nodemailer SMTP transport
 *   - ses: AWS SES transport (@aws-sdk/client-ses)
 */
export interface EmailTransportOptions {
    /** 'file' | 'smtp' | 'ses' */
    transport: 'file' | 'smtp' | 'ses';
    /** Output directory for file transport (dev mailbox) */
    outputPath?: string;
    /** Dev mailbox HTTP route (file transport only) */
    route?: string;
    /** SMTP host */
    host?: string;
    /** SMTP port */
    port?: number;
    /** Use TLS for SMTP */
    secure?: boolean;
    /** SMTP username */
    user?: string;
    /** SMTP password */
    pass?: string;
    /** Whether to ignore TLS errors (dev only) */
    tls?: { rejectUnauthorized?: boolean };
    /** Enable SMTP protocol logging (dev only) */
    logging?: boolean;
    /** Enable SMTP debug output (dev only) */
    debug?: boolean;
}

/**
 * Central email subsystem configuration.
 * Read from environment variables and assembled in email.config.ts.
 */
export interface EmailOptions {
    transport: EmailTransportOptions;
    fromAddress: string;
    storefrontUrl: string;
    dashboardUrl: string;
    /** Enable verbose SMTP diagnostics (development only) */
    verboseSmtp: boolean;
    /** Channel-specific template override root */
    channelTemplateRoot?: string;
    /** Marketplace template root */
    marketplaceTemplateRoot?: string;
    /** Platform default template root */
    defaultTemplateRoot?: string;
}

/**
 * Context passed to email template compilation.
 * Never include raw passwords, full verification tokens, or OTPs.
 */
export interface EmailTemplateContext {
    [key: string]: unknown;
    channelCode?: string;
    sellerName?: string;
    recipientName?: string;
    verificationUrl?: string;
    verificationToken?: string;
    otpCode?: string;
    expiresAt?: string;
    businessName?: string;
    enquiryCode?: string;
    reason?: string;
    approvalDate?: string;
    storefrontUrl?: string;
    dashboardUrl?: string;
}

/**
 * Delivery state labels used for logging and observability.
 * smtp4dev acceptance does NOT mean the recipient mailbox has delivered the message.
 */
export type EmailDeliveryState = 'QUEUED' | 'ACCEPTED_BY_SMTP' | 'DELIVERY_CONFIRMED' | 'DELIVERY_FAILED';

/**
 * Result of an email delivery attempt.
 */
export interface EmailDeliveryResult {
    state: EmailDeliveryState;
    messageId?: string;
    recipientCategory: 'seller' | 'buyer' | 'portal-admin' | 'customer';
    template: string;
    error?: string;
    retryable: boolean;
}
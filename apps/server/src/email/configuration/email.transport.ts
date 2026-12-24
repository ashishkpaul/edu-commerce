import { Logger } from '@vendure/core';

import { EmailTransportOptions } from './email.options';

const loggerCtx = 'EmailTransport';

/**
 * Certificate checks for SMTP may be switched off only when `APP_ENV=dev` AND the server is on this
 * machine (smtp4dev, Mailpit and similar, which use self-signed certificates). A remote host, or
 * any environment other than dev, always verifies the certificate, so a staging or production
 * server that is started with `APP_ENV=dev` by mistake does not send mail over unverified TLS to
 * an arbitrary host.
 */
export function allowsInsecureSmtpTls(host: string | undefined, isDev: boolean): boolean {
    if (!isDev || !host) {
        return false;
    }
    const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
    return normalized === 'localhost' || normalized === '::1' || /^127(\.\d{1,3}){3}$/.test(normalized);
}

/**
 * Builds the Vendure EmailPlugin transport configuration from environment variables.
 *
 * Modes:
 *   - file: Vendure dev mailbox (files written to disk, served at /mailbox)
 *   - smtp: Nodemailer SMTP transport options (Vendure creates the transporter internally)
 *   - ses: AWS SES via @aws-sdk/client-ses (Nodemailer SES transport)
 *
 * In production (APP_ENV !== 'dev'), SMTP or SES is required. Missing settings
 * cause a startup error rather than a silent fallback to file transport.
 *
 * Verbose SMTP diagnostics are enabled only in development.
 */
export function createEmailTransport(options: EmailTransportOptions) {
    if (options.transport === 'ses') {
        return createSesTransport();
    }

    if (options.transport === 'file') {
        return {
            type: 'file',
            outputPath: options.outputPath,
        };
    }

    // SMTP transport
    const host = options.host || process.env.SMTP_HOST;
    const port = options.port ? +options.port : +(process.env.SMTP_PORT || 2525);
    const secure = options.secure ?? (process.env.SMTP_SECURE === 'true');
    const user = options.user || process.env.SMTP_USER;
    const pass = options.pass || process.env.SMTP_PASS;

    const isDev = process.env.APP_ENV === 'dev';

    if (!isDev && !host) {
        throw new Error(
            'EMAIL_TRANSPORT=smtp in production requires SMTP_HOST to be set. ' +
            'Refusing to fall back to file transport.',
        );
    }

    if (!isDev && !user) {
        throw new Error(
            'EMAIL_TRANSPORT=smtp in production requires SMTP_USER to be set.',
        );
    }

    if (!isDev && !pass) {
        throw new Error(
            'EMAIL_TRANSPORT=smtp in production requires SMTP_PASS to be set.',
        );
    }

    const smtpOptions = {
        host,
        port,
        secure,
        ...(user && { auth: { user, pass } }),
        ...(allowsInsecureSmtpTls(host, isDev) && {
            tls: { rejectUnauthorized: false },
        }),
    };

    if (options.tls?.rejectUnauthorized === false && !allowsInsecureSmtpTls(host, isDev)) {
        throw new Error(
            'Disabling SMTP certificate verification is allowed only when APP_ENV=dev and SMTP_HOST is a loopback address.',
        );
    }

    if (isDev) {
        Logger.verbose(
            `SMTP transport configured for development: ${host}:${port} secure=${secure} auth=${Boolean(user)}`,
            loggerCtx,
        );
    }

    return {
        type: 'smtp',
        ...smtpOptions,
    };
}

/**
 * Builds the AWS SES transport (Nodemailer SES transport via @aws-sdk/client-ses,
 * per the Vendure EmailPlugin SESTransportOptions).
 *
 * Required environment variables:
 *   AWS_ACCESS_KEY_ID (or AWS_ACCESS_KEY)  — IAM access key with ses:SendRawEmail
 *   AWS_SECRET_ACCESS_KEY (or AWS_SECRET_ACCESS_KEY via AWS_SECRET_ACCESS_KEY)
 *   AWS_REGION                            — e.g. ap-south-1
 *
 * The SES account must be out of sandbox (or all recipients verified) and
 * the From identity (e.g. saa9vi.com domain) verified.
 */
function createSesTransport() {
    const accessKeyId =
        process.env.AWS_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY;
    const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
    const region = process.env.AWS_REGION || 'ap-south-1';
    const sendingRate = process.env.SES_SENDING_RATE
        ? +process.env.SES_SENDING_RATE
        : 10;

    if (!accessKeyId || !secretAccessKey) {
        throw new Error(
            'EMAIL_TRANSPORT=ses requires AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY to be set.',
        );
    }

    const { SESv2: SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2') as typeof import('@aws-sdk/client-sesv2');

    const sesClient = new SESv2Client({
        region,
        credentials: { accessKeyId, secretAccessKey },
    });

    Logger.info(
        `AWS SES transport configured (region=${region}, sendingRate=${sendingRate}/s)`,
        loggerCtx,
    );

    // nodemailer 9.x SES transport expects:
    //   options.SES = { sesClient: <SESv2Client>, SendEmailCommand }
    // (sesClient.sesClient.config is what nodemailer's getRegion reads)
    return {
        type: 'ses' as const,
        SES: { sesClient, SendEmailCommand },
        sendingRate,
    };
}

/**
 * Verifies an SMTP transporter connection.
 * Creates a temporary transporter to verify connectivity.
 */
export async function verifySmtpConnection(
    options: EmailTransportOptions,
): Promise<{ success: boolean; error?: string }> {
    if (options.transport !== 'smtp') {
        return { success: true };
    }

    const nodemailer = await import('nodemailer');
    const host = options.host || process.env.SMTP_HOST;
    const port = options.port ? +options.port : +(process.env.SMTP_PORT || 2525);
    const secure = options.secure ?? (process.env.SMTP_SECURE === 'true');
    const user = options.user || process.env.SMTP_USER;
    const pass = options.pass || process.env.SMTP_PASS;

    const transporter = nodemailer.createTransport({
        host,
        port,
        secure,
        ...(user && { auth: { user, pass } }),
        ...(allowsInsecureSmtpTls(host, process.env.APP_ENV === 'dev') && {
            tls: { rejectUnauthorized: false },
        }),
    });

    try {
        await transporter.verify();
        return { success: true };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        Logger.error(`SMTP connection verification failed: ${message}`, loggerCtx);
        return { success: false, error: message };
    }
}
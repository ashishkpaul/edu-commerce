import { Logger } from '@vendure/core';

import { EmailTransportOptions } from './email.options';

const loggerCtx = 'EmailTransport';

/**
 * Builds the Vendure EmailPlugin transport configuration from environment variables.
 *
 * Modes:
 *   - file: Vendure dev mailbox (files written to disk, served at /mailbox)
 *   - smtp: Nodemailer SMTP transport options (Vendure creates the transporter internally)
 *
 * In production (APP_ENV !== 'dev'), SMTP is required. Missing SMTP settings
 * cause a startup error rather than a silent fallback to file transport.
 *
 * Verbose SMTP diagnostics are enabled only in development.
 */
export function createEmailTransport(options: EmailTransportOptions) {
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
        ...(isDev && {
            tls: { rejectUnauthorized: false },
        }),
        ...(options.tls && { tls: options.tls }),
    };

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
        tls: { rejectUnauthorized: false },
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
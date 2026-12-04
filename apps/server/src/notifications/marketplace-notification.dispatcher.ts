import { Logger } from '@vendure/core';

import {
    MarketplaceNotificationDispatcher,
    SellerMarketplaceNotificationPayload,
} from '../plugins/seller-marketplace/seller-marketplace.options';

const loggerCtx = 'MarketplaceNotificationDispatcher';

/**
 * Sends SMS/phone notifications.
 *
 * - When SMS_PROVIDER=twilio and TWILIO_* variables are set, OTPs are sent
 *   through the Twilio REST API (no SDK dependency, plain fetch).
 * - In development (APP_ENV=dev) without a provider, the OTP is logged to
 *   the server terminal so the flow is testable. This logging never runs
 *   in production: there the provider must be configured or sending fails
 *   loudly instead of silently succeeding.
 *
 * The dispatcher is wired in vendure-config.ts via
 * SellerMarketplacePlugin.init({ notificationDispatcher }).
 */
export const marketplaceNotificationDispatcher: MarketplaceNotificationDispatcher = async payload => {
    switch (payload.type) {
        case 'PHONE_OTP':
            await dispatchPhoneOtp(payload);
            return;
        default:
            Logger.verbose(
                `Notification type ${payload.type} has no dispatcher configured; skipping.`,
                loggerCtx,
            );
    }
};

async function dispatchPhoneOtp(
    payload: SellerMarketplaceNotificationPayload,
): Promise<void> {
    const otp = payload.tokenOrOtp;
    const recipient = payload.recipient;
    if (!otp || !recipient) {
        throw new Error('Phone OTP dispatch requires tokenOrOtp and recipient.');
    }

    const provider = process.env.SMS_PROVIDER;

    if (provider === 'twilio') {
        await sendViaTwilio(recipient, otp);
        return;
    }

    if (process.env.APP_ENV === 'dev') {
        // Dev fallback: surface the OTP in the server terminal. Never log
        // OTPs in production.
        Logger.info(
            `[DEV ONLY] Phone OTP for ${recipient}: ${otp} (expires ${payload.expiresAt?.toISOString() ?? 'n/a'})`,
            loggerCtx,
        );
        return;
    }

    throw new Error(
        'Phone OTP could not be delivered: set SMS_PROVIDER=twilio with TWILIO_ACCOUNT_SID, ' +
            'TWILIO_AUTH_TOKEN and TWILIO_FROM_NUMBER, or run with APP_ENV=dev.',
    );
}

async function sendViaTwilio(recipient: string, otp: string): Promise<void> {
    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const fromNumber = process.env.TWILIO_FROM_NUMBER;

    if (!accountSid || !authToken || !fromNumber) {
        throw new Error(
            'Twilio SMS requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM_NUMBER.',
        );
    }

    const body = `Your Saa9vi Marketplace verification code is ${otp}. It expires in 10 minutes.`;

    const response = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
        {
            method: 'POST',
            headers: {
                Authorization:
                    'Basic ' +
                    Buffer.from(`${accountSid}:${authToken}`).toString('base64'),
                'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams({
                To: recipient,
                From: fromNumber,
                Body: body,
            }),
        },
    );

    if (!response.ok) {
        const errorBody = await response.text();
        Logger.error(
            `Twilio SMS send failed (${response.status}): ${errorBody}`,
            loggerCtx,
        );
        throw new Error(`Twilio SMS send failed with status ${response.status}.`);
    }

    Logger.verbose(
        `Phone OTP dispatched to ${recipient} via Twilio`,
        loggerCtx,
    );
}

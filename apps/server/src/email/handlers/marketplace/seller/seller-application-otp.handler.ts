import { EmailEventListener } from '@vendure/email-plugin';

import { SellerApplicationOtpEvent } from '../../../../contracts/events/seller-events';

/**
 * Sends the 6-digit email OTP for the Phase 2 seller application flow (ADR-008).
 *
 * Template: static/email/templates/seller-application-otp/body.hbs
 *
 * Security: the raw OTP is passed directly in the event payload. It is
 * short-lived (10 min), already hashed in the DB, and only lives in the
 * email job payload momentarily — no encryption wrapper required. The
 * handler never logs the OTP.
 */
export const SellerApplicationOtpHandler = new EmailEventListener('seller-application-otp')
    .on(SellerApplicationOtpEvent)
    .setRecipient(event => event.payload.recipientEmail)
    .setFrom('{{ fromAddress }}')
    .setSubject('Your Saa9vi Marketplace verification code')
    .setTemplateVars(event => ({
        businessName: event.payload.businessName,
        recipientEmail: event.payload.recipientEmail,
        otpCode: event.payload.rawOtp,
        expiresAt: event.payload.expiresAt.toISOString(),
        storefrontUrl: event.payload.storefrontUrl ?? '',
    }))
    .setPlainTextBody(event => `
Your Saa9vi Marketplace verification code is:

${event.payload.rawOtp}

Enter this code to verify your email and activate your seller account.
This code expires at ${event.payload.expiresAt.toISOString()}.

If you did not register for a Saa9vi Marketplace seller account, you can safely ignore this email.
`.trim());

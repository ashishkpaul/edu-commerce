import { EmailEventListener } from '@vendure/email-plugin';

import { SellerApplicationOtpEvent } from '../../../../contracts/events/seller-events';
import { decryptVerificationToken } from '../../../configuration/email.token-encryption';

/**
 * Sends the 6-digit email OTP for the Phase 2 seller application flow (ADR-008).
 *
 * Template: static/email/templates/seller-application-otp/body.hbs
 *
 * Security: the event payload carries the OTP encrypted with AES-256-GCM
 * (`encryptedOtp`) and decrypts it just-in-time for rendering.
 */
export const SellerApplicationOtpHandler = new EmailEventListener('seller-application-otp')
    .on(SellerApplicationOtpEvent)
    .loadData(async ({ event }) => {
        const rawOtp = await decryptVerificationToken(event.payload.encryptedOtp);
        return { rawOtp };
    })
    .setRecipient(event => event.payload.recipientEmail)
    .setFrom('{{ fromAddress }}')
    .setSubject('Your Saa9vi Marketplace verification code')
    .setTemplateVars(event => ({
        businessName: event.payload.businessName,
        recipientEmail: event.payload.recipientEmail,
        otpCode: event.data.rawOtp,
        expiresAt: event.payload.expiresAt.toISOString(),
        storefrontUrl: event.payload.storefrontUrl ?? '',
    }))
    .setPlainTextBody(event => `
Your Saa9vi Marketplace verification code is:

${event.data.rawOtp}

Enter this code to verify your email and activate your seller account.
This code expires at ${event.payload.expiresAt.toISOString()}.

If you did not register for a Saa9vi Marketplace seller account, you can safely ignore this email.
`.trim());

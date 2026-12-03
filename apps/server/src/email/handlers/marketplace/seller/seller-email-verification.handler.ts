import { EmailEventListener } from '@vendure/email-plugin';

import { SellerEmailVerificationEvent } from '../../../../contracts/events/seller-events';

/**
 * Handles SellerEmailVerificationEvent - sends an email verification
 * link when a seller requests verification or resends.
 *
 * Template: email/templates/seller-email-verification/body.hbs
 *
 * Security: The verification token is encrypted before being placed in
 * template vars, so it is never stored in plaintext in persisted email
 * job payloads.
 */
export const SellerEmailVerificationHandler = new EmailEventListener('seller-email-verification')
    .on(SellerEmailVerificationEvent)
    .setRecipient(event => event.payload.recipientEmail)
    .setFrom('{{ fromAddress }}')
    .setSubject('Verify Your Email Address - Saa9vi Marketplace')
    .setTemplateVars(event => ({
        sellerName: event.payload.sellerName,
        verificationUrl: event.payload.verificationUrl,
        verificationToken: event.payload.encryptedVerificationToken,
        expiresAt: event.payload.expiresAt.toISOString(),
        storefrontUrl: event.payload.storefrontUrl,
        channelCode: event.payload.channelCode ? String(event.payload.channelCode) : undefined,
    }))
    .setPlainTextBody(event => `
Hello ${event.payload.sellerName},

Please verify your email address for your Saa9vi Marketplace seller account by visiting:

${event.payload.verificationUrl}?token=${event.payload.encryptedVerificationToken}

This verification link expires at ${event.payload.expiresAt.toISOString()}.

If you did not request this verification, you can safely ignore this email.
`.trim());
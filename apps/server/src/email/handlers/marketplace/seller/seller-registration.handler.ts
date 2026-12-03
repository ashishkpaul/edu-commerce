import { EmailEventListener } from '@vendure/email-plugin';

import { SellerRegistrationEvent } from '../../../../contracts/events/seller-events';

/**
 * Handles SellerRegistrationEvent - sends the welcome + email verification
 * email to a newly registered seller.
 *
 * Template: email/templates/seller-registration/body.hbs
 *   (falls back to static/email/templates/seller-registration/body.hbs)
 *
 * Security: The verification token is encrypted before being placed in
 * template vars, so it is never stored in plaintext in persisted email
 * job payloads.
 */
export const SellerRegistrationHandler = new EmailEventListener('seller-registration')
    .on(SellerRegistrationEvent)
    .setRecipient(event => event.payload.recipientEmail)
    .setFrom('{{ fromAddress }}')
    .setSubject('Welcome to Saa9vi Marketplace - Verify Your Email Address')
    .setTemplateVars(event => ({
        sellerName: event.payload.sellerName,
        businessName: event.payload.sellerName,
        verificationUrl: event.payload.verificationUrl,
        verificationToken: event.payload.encryptedVerificationToken,
        expiresAt: event.payload.expiresAt.toISOString(),
        storefrontUrl: event.payload.storefrontUrl,
        channelCode: event.payload.channelCode ? String(event.payload.channelCode) : undefined,
    }))
    .setPlainTextBody(event => `
Welcome to Saa9vi Marketplace, ${event.payload.sellerName}.

Please verify your email address by visiting:
${event.payload.verificationUrl}?token=${event.payload.encryptedVerificationToken}

This verification link expires at ${event.payload.expiresAt.toISOString()}.

If you did not register for a Saa9vi Marketplace seller account, you can safely ignore this email.
`.trim());
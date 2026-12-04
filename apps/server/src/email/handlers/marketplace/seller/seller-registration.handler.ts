import { EmailEventListener } from '@vendure/email-plugin';

import { SellerRegistrationEvent } from '../../../../contracts/events/seller-events';
import { decryptVerificationToken } from '../../../../email/configuration/email.token-encryption';

/**
 * Handles SellerRegistrationEvent - sends the welcome + email verification
 * email to a newly registered seller.
 *
 * Template: email/templates/seller-registration/body.hbs
 *
 * Security: the event payload (persisted in the email job queue) carries
 * the token in encrypted form only. It is decrypted here, in the worker
 * that generates the email, so the link can carry the raw token. The
 * server-side verification hashes the raw token, so the encrypted value
 * cannot be replayed by anyone who reads it from the job_record table.
 */
export const SellerRegistrationHandler = new EmailEventListener('seller-registration')
    .on(SellerRegistrationEvent)
    .loadData(async ({ event }) => {
        const rawToken = await decryptVerificationToken(
            event.payload.encryptedVerificationToken,
        );
        return { rawToken };
    })
    .setRecipient(event => event.payload.recipientEmail)
    .setFrom('{{ fromAddress }}')
    .setSubject('Welcome to Saa9vi Marketplace - Verify Your Email Address')
    .setTemplateVars(event => ({
        sellerName: event.payload.sellerName,
        businessName: event.payload.sellerName,
        recipientEmail: event.payload.recipientEmail,
        verificationUrl: event.payload.verificationUrl,
        verificationToken: encodeURIComponent(event.data.rawToken),
        expiresAt: event.payload.expiresAt.toISOString(),
        storefrontUrl: event.payload.storefrontUrl,
        channelCode: event.payload.channelCode ? String(event.payload.channelCode) : undefined,
    }))
    .setPlainTextBody(event => `
Welcome to Saa9vi Marketplace, ${event.payload.sellerName}.

Please verify your email address by visiting:
${event.payload.verificationUrl}?token=${encodeURIComponent(event.data.rawToken)}

This verification link expires at ${event.payload.expiresAt.toISOString()}.

If you did not register for a Saa9vi Marketplace seller account, you can safely ignore this email.
`.trim());

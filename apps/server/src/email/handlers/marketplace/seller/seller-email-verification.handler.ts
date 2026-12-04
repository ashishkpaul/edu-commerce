import { EmailEventListener } from '@vendure/email-plugin';

import { SellerEmailVerificationEvent } from '../../../../contracts/events/seller-events';
import { decryptVerificationToken } from '../../../../email/configuration/email.token-encryption';

/**
 * Handles SellerEmailVerificationEvent - sends an email verification
 * link when a seller requests verification or resends.
 *
 * Template: email/templates/seller-email-verification/body.hbs
 *
 * Security: the event payload (persisted in the email job queue) carries
 * the token in encrypted form only. It is decrypted here, in the worker
 * that generates the email, so the link can carry the raw token. The
 * server-side verification hashes the raw token, so the encrypted value
 * cannot be replayed by anyone who reads it from the job_record table.
 */
export const SellerEmailVerificationHandler = new EmailEventListener('seller-email-verification')
    .on(SellerEmailVerificationEvent)
    .loadData(async ({ event }) => {
        const rawToken = await decryptVerificationToken(
            event.payload.encryptedVerificationToken,
        );
        return { rawToken };
    })
    .setRecipient(event => event.payload.recipientEmail)
    .setFrom('{{ fromAddress }}')
    .setSubject('Verify Your Email Address - Saa9vi Marketplace')
    .setTemplateVars(event => ({
        sellerName: event.payload.sellerName,
        recipientEmail: event.payload.recipientEmail,
        verificationUrl: event.payload.verificationUrl,
        verificationToken: encodeURIComponent(event.data.rawToken),
        expiresAt: event.payload.expiresAt.toISOString(),
        storefrontUrl: event.payload.storefrontUrl,
        channelCode: event.payload.channelCode ? String(event.payload.channelCode) : undefined,
    }))
    .setPlainTextBody(event => `
Hello ${event.payload.sellerName},

Please verify your email address for your Saa9vi Marketplace seller account by visiting:

${event.payload.verificationUrl}?token=${encodeURIComponent(event.data.rawToken)}

This verification link expires at ${event.payload.expiresAt.toISOString()}.

If you did not request this verification, you can safely ignore this email.
`.trim());

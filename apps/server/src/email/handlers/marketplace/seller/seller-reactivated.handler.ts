import { EmailEventListener } from '@vendure/email-plugin';

import { SellerReactivatedEvent } from '../../../../contracts/events/seller-events';

/**
 * Handles SellerReactivatedEvent - notifies the seller's Administrator
 * that their suspended account has been reactivated (ADR-009 §3).
 *
 * Template: email/templates/seller-reactivated/body.hbs
 */
export const SellerReactivatedHandler = new EmailEventListener('seller-reactivated')
    .on(SellerReactivatedEvent)
    .setRecipient(event => event.payload.recipientEmail)
    .setFrom('{{ fromAddress }}')
    .setSubject('Your Saa9vi Seller Account Has Been Reactivated')
    .setTemplateVars(event => ({
        sellerName: event.payload.sellerName,
        businessName: event.payload.sellerName,
        recipientEmail: event.payload.recipientEmail,
        reactivatedBy: event.payload.reactivatedBy,
        reason: event.payload.reason,
        storefrontUrl: event.payload.storefrontUrl,
        dashboardUrl: event.payload.dashboardUrl,
        channelCode: event.payload.channelCode ? String(event.payload.channelCode) : undefined,
    }))
    .setPlainTextBody(event => `
Hello ${event.payload.sellerName},

Your Saa9vi Marketplace seller account has been reactivated.

You can now sign in to the seller dashboard to resume managing your listings and orders.
${event.payload.reason ? `\nNote: ${event.payload.reason}\n` : ''}
Dashboard: ${event.payload.dashboardUrl ?? event.payload.storefrontUrl ?? ''}
`.trim());

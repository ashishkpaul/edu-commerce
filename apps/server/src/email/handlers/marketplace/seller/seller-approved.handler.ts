import { EmailEventListener } from '@vendure/email-plugin';

import { SellerApprovedEvent } from '../../../../contracts/events/seller-events';

/**
 * Handles SellerApprovedEvent - notifies the seller that their account
 * has been approved by a portal administrator.
 *
 * Template: email/templates/seller-approved/body.hbs
 */
export const SellerApprovedHandler = new EmailEventListener('seller-approved')
    .on(SellerApprovedEvent)
    .setRecipient(event => event.payload.recipientEmail)
    .setFrom('{{ fromAddress }}')
    .setSubject('Your Saa9vi Seller Account Has Been Approved')
    .setTemplateVars(event => ({
        sellerName: event.payload.sellerName,
        businessName: event.payload.sellerName,
        recipientEmail: event.payload.recipientEmail,
        approvedBy: event.payload.approvedBy,
        reason: event.payload.reason,
        storefrontUrl: event.payload.storefrontUrl,
        dashboardUrl: event.payload.dashboardUrl,
        channelCode: event.payload.channelCode ? String(event.payload.channelCode) : undefined,
    }))
    .setPlainTextBody(event => `
Hello ${event.payload.sellerName},

Great news! Your Saa9vi Marketplace seller account has been approved.

You can now log in to the seller dashboard and start accepting service enquiries.

${event.payload.reason ? `Review note: ${event.payload.reason}` : ''}

Storefront: ${event.payload.storefrontUrl}
`.trim());
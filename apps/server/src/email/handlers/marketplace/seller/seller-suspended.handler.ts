import { EmailEventListener } from '@vendure/email-plugin';

import { SellerSuspendedEvent } from '../../../../contracts/events/seller-events';

/**
 * Handles SellerSuspendedEvent - notifies the seller's Administrator
 * that their account has been suspended by portal operations (ADR-009 §3).
 *
 * Template: email/templates/seller-suspended/body.hbs
 */
export const SellerSuspendedHandler = new EmailEventListener('seller-suspended')
    .on(SellerSuspendedEvent)
    .setRecipient(event => event.payload.recipientEmail)
    .setFrom('{{ fromAddress }}')
    .setSubject('Important: Your Saa9vi Seller Account Has Been Suspended')
    .setTemplateVars(event => ({
        sellerName: event.payload.sellerName,
        businessName: event.payload.sellerName,
        recipientEmail: event.payload.recipientEmail,
        suspendedBy: event.payload.suspendedBy,
        reason: event.payload.reason,
        storefrontUrl: event.payload.storefrontUrl,
        dashboardUrl: event.payload.dashboardUrl,
        channelCode: event.payload.channelCode ? String(event.payload.channelCode) : undefined,
    }))
    .setPlainTextBody(event => `
Hello ${event.payload.sellerName},

Your Saa9vi Marketplace seller account has been suspended by portal operations.

Reason: ${event.payload.reason}

While suspended, new enquiries and checkout for your Channel are disabled. If you would like to appeal this decision or clarify details, please reply to this email or contact marketplace support.

Dashboard: ${event.payload.dashboardUrl ?? event.payload.storefrontUrl ?? ''}
`.trim());

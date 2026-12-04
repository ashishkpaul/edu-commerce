import { EmailEventListener } from '@vendure/email-plugin';

import { SellerRejectedEvent } from '../../../../contracts/events/seller-events';

/**
 * Handles SellerRejectedEvent - notifies the seller that their account
 * application has been rejected by a portal administrator.
 *
 * Template: email/templates/seller-rejected/body.hbs
 */
export const SellerRejectedHandler = new EmailEventListener('seller-rejected')
    .on(SellerRejectedEvent)
    .setRecipient(event => event.payload.recipientEmail)
    .setFrom('{{ fromAddress }}')
    .setSubject('Saa9vi Seller Application Update')
    .setTemplateVars(event => ({
        sellerName: event.payload.sellerName,
        businessName: event.payload.sellerName,
        recipientEmail: event.payload.recipientEmail,
        reason: event.payload.reason,
        storefrontUrl: event.payload.storefrontUrl,
        channelCode: event.payload.channelCode ? String(event.payload.channelCode) : undefined,
    }))
    .setPlainTextBody(event => `
Hello ${event.payload.sellerName},

Thank you for your interest in becoming a Saa9vi Marketplace seller.

After review, we are unable to approve your seller application at this time.

Reason: ${event.payload.reason}

If you have questions about this decision, please contact portal support.

Storefront: ${event.payload.storefrontUrl}
`.trim());
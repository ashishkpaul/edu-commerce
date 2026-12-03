import { EmailEventListener } from '@vendure/email-plugin';

import { SellerReviewRequiredEvent } from '../../../../contracts/events/seller-events';

/**
 * Handles SellerReviewRequiredEvent - notifies portal administrators
 * that a seller requires manual review before activation.
 *
 * Template: email/templates/seller-review-required/body.hbs
 *
 * Note: Recipient is resolved from the event context (portal admin email).
 */
export const SellerReviewRequiredHandler = new EmailEventListener('seller-review-required')
    .on(SellerReviewRequiredEvent)
    .setRecipient(event => {
        // The recipient for admin notifications is the email from event payload
        return event.payload.recipientEmail;
    })
    .setFrom('{{ fromAddress }}')
    .setSubject('Seller Review Required - Saa9vi Marketplace')
    .setTemplateVars(event => ({
        sellerName: event.payload.sellerName,
        businessName: event.payload.sellerName,
        reason: event.payload.reason,
        reviewedBy: event.payload.reviewedBy,
        dashboardUrl: event.payload.dashboardUrl,
        channelCode: event.payload.channelCode,
    }))
    .setPlainTextBody(event => `
A seller requires manual review on the Saa9vi Marketplace portal.

Seller: ${event.payload.sellerName}
${event.payload.reason ? `Reason: ${event.payload.reason}` : ''}

Please review this seller in the dashboard to approve or reject their account.

Dashboard: ${event.payload.dashboardUrl}
`.trim());
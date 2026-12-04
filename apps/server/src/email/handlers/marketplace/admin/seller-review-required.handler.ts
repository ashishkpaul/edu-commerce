import { EmailEventListener } from '@vendure/email-plugin';
import { Logger } from '@vendure/core';

import { SellerReviewRequiredEvent } from '../../../../contracts/events/seller-events';

const loggerCtx = 'SellerReviewRequiredHandler';

/**
 * Resolves the reviewer notification addresses from the
 * SELLER_REVIEW_RECIPIENTS environment variable (comma-separated).
 *
 * AdministratorsService.findAll is deliberately NOT used: in Vendure the
 * admin list query is permission-scoped, capped by list-query limits, and
 * not all administrators are reviewers. A static configured list is
 * explicit and safe.
 */
export function resolveReviewerRecipients(): string[] {
    return (process.env.SELLER_REVIEW_RECIPIENTS ?? '')
        .split(',')
        .map(address => address.trim())
        .filter(Boolean);
}

/**
 * Handles SellerReviewRequiredEvent - notifies configured portal reviewers
 * that a seller requires manual review before activation.
 *
 * Recipients come from SELLER_REVIEW_RECIPIENTS (comma-separated). If the
 * variable is empty, the email is skipped and an error is logged so the
 * misconfiguration is visible.
 *
 * Template: email/templates/seller-review-required/body.hbs
 */
export const SellerReviewRequiredHandler = new EmailEventListener('seller-review-required')
    .on(SellerReviewRequiredEvent)
    .filter(() => {
        const recipients = resolveReviewerRecipients();
        if (recipients.length === 0) {
            Logger.error(
                'SELLER_REVIEW_RECIPIENTS is not configured; seller review notification will not be sent.',
                loggerCtx,
            );
            return false;
        }
        return true;
    })
    .setRecipient(() => resolveReviewerRecipients().join(', '))
    .setFrom('{{ fromAddress }}')
    .setSubject('Seller Review Required - Saa9vi Marketplace')
    .setTemplateVars(event => ({
        sellerName: event.payload.sellerName,
        businessName: event.payload.sellerName,
        recipientEmail: resolveReviewerRecipients().join(', '),
        reason: event.payload.reason,
        reviewedBy: event.payload.reviewedBy,
        dashboardUrl: process.env.DASHBOARD_URL || 'http://localhost:3000/dashboard',
        channelCode: event.payload.channelCode ? String(event.payload.channelCode) : undefined,
        recipientEmails: resolveReviewerRecipients().join(', '),
    }))
    .setPlainTextBody(event => `
A seller requires manual review on the Saa9vi Marketplace portal.

Seller: ${event.payload.sellerName}
${event.payload.reason ? `Reason: ${event.payload.reason}` : ''}

Please review this seller in the dashboard to approve or reject their account.

Dashboard: ${process.env.DASHBOARD_URL || 'http://localhost:3000/dashboard'}

Notified reviewers: ${resolveReviewerRecipients().join(', ')}
`.trim());

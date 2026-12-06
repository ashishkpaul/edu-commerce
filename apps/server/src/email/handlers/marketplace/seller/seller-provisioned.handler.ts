import { EmailEventListener } from '@vendure/email-plugin';
import { Logger } from '@vendure/core';

import { SellerProvisionedEvent } from '../../../../contracts/events/seller-events';

const loggerCtx = 'SellerProvisionedHandler';

/**
 * Resolves ops notification addresses from SELLER_NOTIFICATION_RECIPIENTS
 * (comma-separated). Replaces the retired SELLER_REVIEW_RECIPIENTS (ADR-009).
 */
export function resolveNotificationRecipients(): string[] {
    return (process.env.SELLER_NOTIFICATION_RECIPIENTS ?? '')
        .split(',')
        .map(a => a.trim())
        .filter(Boolean);
}

/**
 * Handles SellerProvisionedEvent — sends a one-line ops notification after a
 * seller is auto-provisioned via email OTP verification (ADR-008/009).
 *
 * No action is required from the recipient. The email exists to give
 * operations visibility of new sellers so the suspend/delete backstop
 * is actionable.
 *
 * Recipients: SELLER_NOTIFICATION_RECIPIENTS (comma-separated env var).
 * If unset, the email is skipped and an error is logged.
 *
 * Template: static/email/templates/seller-provisioned/body.hbs
 */
export const SellerProvisionedHandler = new EmailEventListener('seller-provisioned')
    .on(SellerProvisionedEvent)
    .filter(() => {
        const recipients = resolveNotificationRecipients();
        if (recipients.length === 0) {
            Logger.error(
                'SELLER_NOTIFICATION_RECIPIENTS is not configured; seller provisioned notification will not be sent.',
                loggerCtx,
            );
            return false;
        }
        return true;
    })
    .setRecipient(() => resolveNotificationRecipients().join(', '))
    .setFrom('{{ fromAddress }}')
    .setSubject('New seller provisioned — {{ sellerName }}')
    .setTemplateVars(event => ({
        sellerName: event.payload.sellerName,
        contactEmail: event.payload.contactEmail,
        channelCode: event.payload.channelCode,
        provisionedAt: event.payload.provisionedAt.toISOString(),
        dashboardUrl: process.env.DASHBOARD_URL ?? 'http://localhost:3000/dashboard',
        recipientEmail: resolveNotificationRecipients().join(', '),
    }))
    .setPlainTextBody(event => `
New seller auto-provisioned on Saa9vi Marketplace.

Seller:   ${event.payload.sellerName}
Email:    ${event.payload.contactEmail}
Channel:  ${event.payload.channelCode}
Time:     ${event.payload.provisionedAt.toISOString()}

Dashboard: ${process.env.DASHBOARD_URL ?? 'http://localhost:3000/dashboard'}

No action required unless abuse is suspected — use Suspend or Delete in the dashboard.
`.trim());

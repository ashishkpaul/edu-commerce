import { EmailEventListener } from '@vendure/email-plugin';
import { Administrator } from '@vendure/core';

import { SellerReviewRequiredEvent } from '../../../../contracts/events/seller-events';

/**
 * Handles SellerReviewRequiredEvent - notifies portal administrators
 * that a seller requires manual review before activation.
 *
 * Uses loadData to fetch portal administrator email addresses so the
 * notification goes to genuine review recipients, not the seller.
 *
 * Template: email/templates/seller-review-required/body.hbs
 */
export const SellerReviewRequiredHandler = new EmailEventListener('seller-review-required')
    .on(SellerReviewRequiredEvent)
    .loadData(async ({ event, injector }) => {
        // Load portal administrators who can review sellers
        const { AdministratorService } = await import('@vendure/core');
        const adminService = injector.get(AdministratorService);
        const admins = await adminService.findAll(event.ctx, {
            take: 999,
            skip: 0,
        });
        const adminEmails = admins.items
            .map(a => a.emailAddress)
            .filter(Boolean);
        return {
            adminEmails,
        };
    })
    .setRecipient(event => {
        const adminEmails = (event as any).data?.adminEmails;
        if (adminEmails && adminEmails.length > 0) {
            return adminEmails.join(', ');
        }
        // Fallback to the recipientEmail from payload (should not happen in practice)
        return event.payload.recipientEmail;
    })
    .setFrom('{{ fromAddress }}')
    .setSubject('Seller Review Required - Saa9vi Marketplace')
    .setTemplateVars(event => {
        const adminEmails = (event as any).data?.adminEmails;
        return {
            sellerName: event.payload.sellerName,
            businessName: event.payload.sellerName,
            reason: event.payload.reason,
            reviewedBy: event.payload.reviewedBy,
            dashboardUrl: event.payload.dashboardUrl,
            channelCode: event.payload.channelCode,
            recipientEmails: adminEmails ? adminEmails.join(', ') : '',
        };
    })
    .setPlainTextBody(event => {
        const adminEmails = (event as any).data?.adminEmails;
        return `
A seller requires manual review on the Saa9vi Marketplace portal.

Seller: ${event.payload.sellerName}
${event.payload.reason ? `Reason: ${event.payload.reason}` : ''}

Please review this seller in the dashboard to approve or reject their account.

Dashboard: ${event.payload.dashboardUrl}

Notified administrators: ${adminEmails ? adminEmails.join(', ') : 'none configured'}
`.trim();
    });
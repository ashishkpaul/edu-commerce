import { EmailEventListener } from '@vendure/email-plugin';
import { TransactionalConnection } from '@vendure/core';

import { ServiceEnquiryCreatedEvent } from '../../../../contracts/events/service-enquiry.events';

/**
 * Handles ServiceEnquiryCreatedEvent - notifies the seller when a new
 * service enquiry is created.
 *
 * Uses loadData to fetch the seller's email address from the database
 * since the event payload only contains the sellerId.
 *
 * Template: email/templates/service-enquiry/body.hbs
 */
export const NewServiceEnquiryHandler = new EmailEventListener('service-enquiry')
    .on(ServiceEnquiryCreatedEvent)
    .loadData(async ({ event, injector }) => {
        // The event payload contains sellerId but not the email address.
        // Load the seller record to get the contact email.
        const connection = injector.get(TransactionalConnection);
        const seller = await connection.getRepository(event.ctx, 'Seller').findOne({
            where: { id: event.payload.sellerId },
        });
        return {
            seller,
        };
    })
    .setRecipient(event => {
        const seller = (event as any).data?.seller;
        return seller?.customFields?.contactEmail || '';
    })
    .filter(event => {
        const seller = (event as any).data?.seller;
        return Boolean(seller?.customFields?.contactEmail);
    })
    .setFrom('{{ fromAddress }}')
    .setSubject('New Service Enquiry - Saa9vi Marketplace')
    .setTemplateVars(event => {
        const seller = (event as any).data?.seller;
        return {
            sellerName: seller?.name || 'Seller',
            enquiryCode: event.payload.enquiryCode,
            storefrontUrl: event.payload.storefrontUrl,
            channelCode: event.payload.channelCode,
        };
    })
    .setPlainTextBody(event => {
        const seller = (event as any).data?.seller;
        return `
Hello ${seller?.name || 'Seller'},

You have received a new service enquiry on the Saa9vi Marketplace.

Enquiry: ${event.payload.enquiryCode}

Please log in to the seller dashboard to view and respond to this enquiry.

Storefront: ${event.payload.storefrontUrl}
`.trim();
    });
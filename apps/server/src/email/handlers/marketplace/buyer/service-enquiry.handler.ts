import { EmailEventListener } from '@vendure/email-plugin';
import { TransactionalConnection } from '@vendure/core';

import { ServiceEnquiryCreatedEvent } from '../../../../contracts/events/service-enquiry.events';

/**
 * Handles ServiceEnquiryCreatedEvent - notifies the seller when a new
 * service enquiry is created.
 *
 * The seller contact email is included in the event payload (set by the
 * publisher), avoiding the loadData/filter ordering problem where filter
 * runs before loadData populates event.data.
 *
 * Template: email/templates/service-enquiry/body.hbs
 */
export const NewServiceEnquiryHandler = new EmailEventListener('service-enquiry')
    .on(ServiceEnquiryCreatedEvent)
    .setRecipient(event => event.payload.sellerContactEmail || '')
    .setFrom('{{ fromAddress }}')
    .setSubject('New Service Enquiry - Saa9vi Marketplace')
    .setTemplateVars(event => ({
        sellerName: event.payload.sellerName,
        recipientEmail: event.payload.sellerContactEmail || '',
        enquiryCode: event.payload.enquiryCode,
        storefrontUrl: event.payload.storefrontUrl,
        channelCode: event.payload.channelCode,
    }))
    .setPlainTextBody(event => `
Hello ${event.payload.sellerName},

You have received a new service enquiry on the Saa9vi Marketplace.

Enquiry: ${event.payload.enquiryCode}

Please log in to the seller dashboard to view and respond to this enquiry.

Storefront: ${event.payload.storefrontUrl}
`.trim());
/**
 * Saa9vi Central Transactional Email Subsystem
 *
 * This module provides a centralized, reusable email subsystem using Vendure's
 * EmailPlugin and EmailEventHandler API.
 *
 * ## Structure
 *
 * - `configuration/` - SMTP transport, template loader, handler registry, config, token encryption, delivery listener
 * - `handlers/` - EmailEventHandler instances for Vendure defaults + marketplace events
 * - `templates/` - Handlebars/MJML email templates with partials
 *
 * ## Usage
 *
 * In vendure-config.ts:
 *   import { createEmailPluginConfig } from './email/configuration/email.config';
 *   // ...
 *   plugins: [
 *     EmailPlugin.init(createEmailPluginConfig()),
 *     // ...
 *   ],
 *
 * ## Email Flows
 *
 * 1. Seller registration → SellerRegistrationEvent → verification email
 * 2. Email verification resend → SellerEmailVerificationEvent → verification email
 * 3. Seller approval → SellerApprovedEvent → approval email
 * 4. Seller rejection → SellerRejectedEvent → rejection email
 * 5. Seller review required → SellerReviewRequiredEvent → admin notification
 * 6. New service enquiry → ServiceEnquiryCreatedEvent → seller notification
 */

export { createEmailPluginConfig, readEmailOptionsFromEnv } from './configuration/email.config';
export { createEmailHandlers } from './configuration/email.handlers';
export { MarketplaceTemplateLoader } from './configuration/email.template-loader';
export { createEmailTransport, verifySmtpConnection } from './configuration/email.transport';
export {
    encryptVerificationToken,
    decryptVerificationToken,
} from './configuration/email.token-encryption';
export { EmailDeliveryState, type EmailOptions, type EmailDeliveryResult } from './configuration/email.options';
export { EmailDeliveryListener } from './configuration/email-delivery-listener';

export * from './handlers';
export * from './templates';
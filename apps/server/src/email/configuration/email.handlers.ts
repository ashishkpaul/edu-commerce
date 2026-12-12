import { defaultEmailHandlers } from '@vendure/email-plugin';

import { SellerRegistrationHandler } from '../handlers/marketplace/seller/seller-registration.handler';
import { SellerEmailVerificationHandler } from '../handlers/marketplace/seller/seller-email-verification.handler';
import { SellerApplicationOtpHandler } from '../handlers/marketplace/seller/seller-application-otp.handler';
import { SellerProvisionedHandler } from '../handlers/marketplace/seller/seller-provisioned.handler';
import { SellerApprovedHandler } from '../handlers/marketplace/seller/seller-approved.handler';
import { SellerRejectedHandler } from '../handlers/marketplace/seller/seller-rejected.handler';
import { SellerSuspendedHandler } from '../handlers/marketplace/seller/seller-suspended.handler';
import { SellerReactivatedHandler } from '../handlers/marketplace/seller/seller-reactivated.handler';
import { NewServiceEnquiryHandler } from '../handlers/marketplace/buyer/service-enquiry.handler';

/**
 * Central email handler registry.
 *
 * Combines:
 *   1. Vendure defaultEmailHandlers (password reset, order confirmation, etc.)
 *   2. Saa9vi marketplace email handlers (seller verification, enquiry notifications, etc.)
 *
 * Pass the resulting array to EmailPlugin.init({ handlers }).
 * Do not configure separate transports inside feature plugins.
 */
export function createEmailHandlers() {
    return [
        ...defaultEmailHandlers,
        SellerRegistrationHandler,
        SellerEmailVerificationHandler,
        SellerApplicationOtpHandler,
        SellerProvisionedHandler,
        SellerApprovedHandler,
        SellerRejectedHandler,
        SellerSuspendedHandler,
        SellerReactivatedHandler,
        NewServiceEnquiryHandler,
    ];
}
import { PluginCommonModule, Type, VendurePlugin } from '@vendure/core';

import { PostpaidDisputeAdminResolver } from './api/admin-api/postpaid-dispute-admin.resolver';
import { adminApiSchema } from './api/admin-api/schema';
import { SellerLifecycleAdminResolver } from './api/admin-api/seller-lifecycle-admin.resolver';
import { SellerVerificationAdminResolver } from './api/admin-api/seller-verification-admin.resolver';
import { ServiceCompletionAdminResolver } from './api/admin-api/service-completion-admin.resolver';
import { ServiceEnquiryAdminResolver } from './api/admin-api/service-enquiry-admin.resolver';
import { shopApiSchema } from './api/shop-api/schema';
import { SellerMarketplaceShopResolver } from './api/shop-api/seller-marketplace.resolver';
import { SellerRegistrationResolver } from './api/shop-api/seller-registration.resolver';
import { SellerApplicationResolver } from './api/shop-api/seller-application.resolver';
import { ServiceEnquiryShopResolver } from './api/shop-api/service-enquiry-shop.resolver';
import { ServiceListingPolicy } from './catalogue/service-listing.policy';
import { ServiceProductValidator } from './catalogue/service-product.validator';
import { singleSellerOrderProcess } from './checkout/order-transition.guard';
import { SingleSellerOrderInterceptor } from './checkout/single-seller-order.interceptor';
import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from './constants';
import { BuyerConfirmationTokenService } from './enquiries/buyer-confirmation-token.service';
import { CompletionReportService } from './enquiries/completion-report.service';
import { EnquiryNotificationService } from './enquiries/enquiry-notification.service';
import { PostpaidDisputeService } from './enquiries/postpaid-dispute.service';
import { ServiceEnquiryStateMachine } from './enquiries/service-enquiry-state-machine';
import { ServiceEnquiryService } from './enquiries/service-enquiry.service';
import { SellerLifecycleAudit } from './entities/seller-lifecycle-audit.entity';
import { SellerVerificationToken } from './entities/seller-verification-token.entity';
import { SellerApplication } from './entities/seller-application.entity';
import { ServiceEnquiryAudit } from './entities/service-enquiry-audit.entity';
import { ServiceEnquiry } from './entities/service-enquiry.entity';
import { fulfillmentCustomFields } from './fields/fulfillment-custom-fields';
import { productCustomFields } from './fields/product-custom-fields';
import { productVariantCustomFields } from './fields/product-variant-custom-fields';
import { sellerCustomFields } from './fields/seller-custom-fields';
import { MarketplaceRateLimitGuard } from './guards/marketplace-rate-limit.guard';
import { applicationExpiryScheduledTask } from './jobs/application-expiry.job';
import { expireConfirmationTokensScheduledTask } from './jobs/expire-confirmation-tokens.job';
import { verificationExpiryScheduledTask } from './jobs/verification-expiry.job';
import { ContactTokenService } from './onboarding/contact-token.service';
import { PhoneOtpService } from './onboarding/phone-otp.service';
import { SellerApplicationService } from './onboarding/seller-application.service';
import { SellerProvisioningService } from './onboarding/seller-provisioning.service';
import { SellerReadinessPolicy } from './onboarding/seller-readiness.policy';
import { SellerVerificationService } from './onboarding/seller-verification.service';
import { SELLER_MARKETPLACE_CUSTOM_PERMISSIONS } from './permissions';
import {
    ResolvedSellerMarketplacePluginOptions,
    resolveSellerMarketplaceOptions,
    SellerMarketplacePluginOptions,
} from './seller-marketplace.options';
import { LoginAttemptSecuritySubscriber } from './subscribers/login-attempt-security.subscriber';
import { ServiceEnquiryEventsPublisher } from './subscribers/service-enquiry-events.publisher';
import { EmailDeliveryListener } from '../../email/configuration/email-delivery-listener';

@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [
        SellerVerificationToken,
        SellerApplication,
        SellerLifecycleAudit,
        ServiceEnquiry,
        ServiceEnquiryAudit,
    ],
    providers: [
        {
            provide: SELLER_MARKETPLACE_PLUGIN_OPTIONS,
            useFactory: () => SellerMarketplacePlugin.options,
        },
        MarketplaceRateLimitGuard,
        ContactTokenService,
        PhoneOtpService,
        SellerReadinessPolicy,
        SellerProvisioningService,
        SellerVerificationService,
        SellerApplicationService,
        ServiceListingPolicy,
        ServiceProductValidator,
        ServiceEnquiryStateMachine,
        ServiceEnquiryEventsPublisher,
        LoginAttemptSecuritySubscriber,
        EnquiryNotificationService,
        ServiceEnquiryService,
        CompletionReportService,
        BuyerConfirmationTokenService,
        PostpaidDisputeService,
        EmailDeliveryListener,
    ],
    exports: [
        SellerReadinessPolicy,
        SellerVerificationService,
        SellerProvisioningService,
        ServiceProductValidator,
        ServiceEnquiryService,
        ContactTokenService,
    ],
    shopApiExtensions: {
        schema: shopApiSchema,
        resolvers: [
            SellerRegistrationResolver,
            SellerApplicationResolver,
            SellerMarketplaceShopResolver,
            ServiceEnquiryShopResolver,
        ],
    },
    adminApiExtensions: {
        schema: adminApiSchema,
        resolvers: [
            SellerVerificationAdminResolver,
            SellerLifecycleAdminResolver,
            ServiceEnquiryAdminResolver,
            ServiceCompletionAdminResolver,
            PostpaidDisputeAdminResolver,
        ],
    },
    dashboard: './dashboard/index.tsx',
    configuration: config => {
        const existingPerms = new Set(
            (config.authOptions.customPermissions ?? []).map(p => p.Permission),
        );
        config.authOptions.customPermissions = [
            ...(config.authOptions.customPermissions ?? []),
            ...SELLER_MARKETPLACE_CUSTOM_PERMISSIONS.filter(
                p => !existingPerms.has(p.Permission),
            ),
        ];

        config.customFields.Seller.push(...sellerCustomFields);
        config.customFields.Product.push(...productCustomFields);
        config.customFields.ProductVariant.push(...productVariantCustomFields);
        config.customFields.Fulfillment.push(...fulfillmentCustomFields);

        config.orderOptions.orderInterceptors.push(new SingleSellerOrderInterceptor());
        config.orderOptions.process.push(singleSellerOrderProcess);

        config.schedulerOptions.tasks = [
            ...(config.schedulerOptions.tasks ?? []),
            verificationExpiryScheduledTask,
            expireConfirmationTokensScheduledTask,
            applicationExpiryScheduledTask,
        ];

        return config;
    },
    compatibility: '>=3.0.0',
})
export class SellerMarketplacePlugin {
    /** @internal */
    static options: ResolvedSellerMarketplacePluginOptions = resolveSellerMarketplaceOptions();

    static init(options: SellerMarketplacePluginOptions = {}): Type<SellerMarketplacePlugin> {
        this.options = resolveSellerMarketplaceOptions(options);
        return SellerMarketplacePlugin;
    }
}

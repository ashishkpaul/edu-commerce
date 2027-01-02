import { PluginCommonModule, Type, VendurePlugin } from '@vendure/core';

import { MarketplaceQuotaAdminResolver } from './api/admin-api/marketplace-quota-admin.resolver';
import { PostpaidDisputeAdminResolver } from './api/admin-api/postpaid-dispute-admin.resolver';
import { adminApiSchema } from './api/admin-api/schema';
import { SellerCategoryAdminResolver } from './api/admin-api/seller-category-admin.resolver';
import { SellerPickupProfileAdminResolver } from './api/admin-api/seller-pickup-profile-admin.resolver';
import { SellerLifecycleAdminResolver } from './api/admin-api/seller-lifecycle-admin.resolver';
import { SellerVerificationAdminResolver } from './api/admin-api/seller-verification-admin.resolver';
import { ServiceCompletionAdminResolver } from './api/admin-api/service-completion-admin.resolver';
import { ServiceEnquiryAdminResolver } from './api/admin-api/service-enquiry-admin.resolver';
import { shopApiSchema } from './api/shop-api/schema';
import { SellerApplicationResolver } from './api/shop-api/seller-application.resolver';
import { SellerMarketplaceShopResolver } from './api/shop-api/seller-marketplace.resolver';
import { SellerRegistrationResolver } from './api/shop-api/seller-registration.resolver';
import { ServiceEnquiryShopResolver } from './api/shop-api/service-enquiry-shop.resolver';
import { SellerCategoryService } from './catalogue/seller-category.service';
import { ServiceListingPolicy } from './catalogue/service-listing.policy';
import { ServiceProductValidator } from './catalogue/service-product.validator';
import { MarketplaceStockAllocationStrategy } from './checkout/marketplace-stock-allocation.strategy';
import { MvOrderSellerStrategy } from './checkout/mv-order-seller.strategy';
import { marketplaceOrderProcess } from './checkout/order-transition.guard';
import { sellerScopedShippingEligibilityChecker } from './checkout/seller-scoped-shipping-eligibility.checker';
import { SellerShippingLineAssignmentStrategy } from './checkout/seller-shipping-line-assignment.strategy';
import { SingleSellerOrderInterceptor } from './checkout/single-seller-order.interceptor';
import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from './constants';
import { BuyerConfirmationTokenService } from './enquiries/buyer-confirmation-token.service';
import { CompletionReportService } from './enquiries/completion-report.service';
import { EnquiryNotificationService } from './enquiries/enquiry-notification.service';
import { PostpaidDisputeService } from './enquiries/postpaid-dispute.service';
import { ServiceEnquiryStateMachine } from './enquiries/service-enquiry-state-machine';
import { ServiceEnquiryService } from './enquiries/service-enquiry.service';
import { SellerApplication } from './entities/seller-application.entity';
import { SellerCategory } from './entities/seller-category.entity';
import { SellerLifecycleAudit } from './entities/seller-lifecycle-audit.entity';
import { SellerPickupProfile } from './entities/seller-pickup-profile.entity';
import { SellerVerificationToken } from './entities/seller-verification-token.entity';
import { ServiceEnquiryAudit } from './entities/service-enquiry-audit.entity';
import { ServiceEnquiry } from './entities/service-enquiry.entity';
import { fulfillmentCustomFields } from './fields/fulfillment-custom-fields';
import { productCustomFields } from './fields/product-custom-fields';
import { productVariantCustomFields } from './fields/product-variant-custom-fields';
import { sellerCustomFields } from './fields/seller-custom-fields';
import {
    QUOTA_SETTINGS_NAMESPACE,
    marketplaceQuotaSettingsFields,
} from './fields/settings-store-fields';
import { MarketplaceRateLimitGuard } from './guards/marketplace-rate-limit.guard';
import { applicationExpiryScheduledTask } from './jobs/application-expiry.job';
import { reconcileSellerCategoriesScheduledTask } from './jobs/reconcile-seller-categories.job';
import { expireConfirmationTokensScheduledTask } from './jobs/expire-confirmation-tokens.job';
import { verificationExpiryScheduledTask } from './jobs/verification-expiry.job';
import { singleChannelInvariantScheduledTask } from './jobs/single-channel-invariant.job';
import { SellerPickupPointReader } from './logistics/pickup-point-reader.service';
import { SellerPickupProfileService } from './logistics/seller-pickup-profile.service';
import { PICKUP_POINT_READER, SELLER_CHANNEL_READER } from '../fulfilment-contracts';
import { SellerChannelReaderService } from './logistics/seller-channel-reader.service';
import { ContactTokenService } from './onboarding/contact-token.service';
import { PhoneOtpService } from './onboarding/phone-otp.service';
import { SellerApplicationService } from './onboarding/seller-application.service';
import { SellerProvisioningService } from './onboarding/seller-provisioning.service';
import { SELLER_READINESS_PORT } from '../../contracts/ports/seller-readiness.port';
import { SellerReadinessPolicy } from './onboarding/seller-readiness.policy';
import { SellerReadinessPortService } from './onboarding/seller-readiness-port.service';
import { SellerVerificationService } from './onboarding/seller-verification.service';
import { SELLER_MARKETPLACE_CUSTOM_PERMISSIONS } from './permissions';
import {
    ResolvedSellerMarketplacePluginOptions,
    resolveSellerMarketplaceOptions,
    SellerMarketplacePluginOptions,
} from './seller-marketplace.options';
import { MarketplaceQuotaService } from './settings/marketplace-quota.service';
import { LoginAttemptSecuritySubscriber } from './subscribers/login-attempt-security.subscriber';
import { ServiceEnquiryEventsPublisher } from './subscribers/service-enquiry-events.publisher';
import { EmailDeliveryListener } from '../../email/configuration/email-delivery-listener';

@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [
        SellerVerificationToken,
        SellerApplication,
        SellerCategory,
        SellerLifecycleAudit,
        SellerPickupProfile,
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
        SellerReadinessPortService,
        { provide: SELLER_READINESS_PORT, useExisting: SellerReadinessPortService },
        SellerCategoryService,
        SellerPickupProfileService,
        SellerPickupPointReader,
        { provide: PICKUP_POINT_READER, useExisting: SellerPickupPointReader },
        SellerChannelReaderService,
        { provide: SELLER_CHANNEL_READER, useExisting: SellerChannelReaderService },
        SellerProvisioningService,
        SellerVerificationService,
        SellerApplicationService,
        MarketplaceQuotaService,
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
        SellerCategoryService,
        SellerPickupProfileService,
        SellerVerificationService,
        SellerProvisioningService,
        MarketplaceQuotaService,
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
            SellerCategoryAdminResolver,
            SellerPickupProfileAdminResolver,
            MarketplaceQuotaAdminResolver,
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

        config.settingsStoreFields = {
            ...(config.settingsStoreFields ?? {}),
            [QUOTA_SETTINGS_NAMESPACE]: marketplaceQuotaSettingsFields,
        };

        config.shippingOptions.shippingEligibilityCheckers = [
            ...(config.shippingOptions.shippingEligibilityCheckers ?? []),
            sellerScopedShippingEligibilityChecker,
        ];
        config.shippingOptions.shippingLineAssignmentStrategy =
            new SellerShippingLineAssignmentStrategy();

        config.orderOptions.orderInterceptors.push(new SingleSellerOrderInterceptor());
        config.orderOptions.orderSellerStrategy = new MvOrderSellerStrategy();
        config.orderOptions.stockAllocationStrategy =
            new MarketplaceStockAllocationStrategy();
        config.orderOptions.process.push(marketplaceOrderProcess);

        config.schedulerOptions.tasks = [
            ...(config.schedulerOptions.tasks ?? []),
            verificationExpiryScheduledTask,
            expireConfirmationTokensScheduledTask,
            applicationExpiryScheduledTask,
            reconcileSellerCategoriesScheduledTask,
            singleChannelInvariantScheduledTask,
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

import {
    DeliveryMode,
    PricingDisplayMode,
    SellerStatus,
    ServiceClassification,
} from './catalogue/service-classification';

declare module '@vendure/core/dist/entity/custom-entity-fields' {
    interface CustomSellerFields {
        status?: SellerStatus;
        contactEmail?: string | null;
        contactPhone?: string | null;
        emailVerified?: boolean;
        phoneVerified?: boolean;
        testIntegrationVerified?: boolean;
        liveCredentialsConfigured?: boolean;
        livePaymentsEnabled?: boolean;
        primaryChannelId?: number | null;
        approvedAt?: Date | null;
        statusReason?: string | null;
        publicHeadline?: string | null;
        shipFromPostalCode?: string | null;
        shippingConfiguredAt?: Date | null;
        categoryCodes?: string[] | null;
    }

    interface CustomProductFields {
        serviceClassification?: ServiceClassification;
        deliveryMode?: DeliveryMode;
        pricingDisplayMode?: PricingDisplayMode;
        indicativePriceText?: string | null;
        postpaidNotice?: string | null;
        ownerChannelId?: number | null;
    }

    interface CustomProductVariantFields {
        digitalAssetReference?: string | null;
    }

    interface CustomFulfillmentFields {
        digitalDeliveryReferences?: string[] | null;
    }
}

export interface SellerReadinessView {
    sellerId: string | number;
    sellerName: string;
    channelId: string | number | null;
    status: SellerStatus;
    emailVerified: boolean;
    phoneVerified: boolean;
    testIntegrationVerified: boolean;
    liveCredentialsConfigured: boolean;
    livePaymentsEnabled: boolean;
    canPublishListings: boolean;
    canAcceptPrepaidPayments: boolean;
    canAcceptPostpaidEnquiries: boolean;
    canListPhysicalGoods: boolean;
    canUseBbb: boolean;
    approvedAt: Date | null;
    statusReason: string | null;
    shipFromPostalCode?: string | null;
    shippingConfiguredAt?: Date | null;
}

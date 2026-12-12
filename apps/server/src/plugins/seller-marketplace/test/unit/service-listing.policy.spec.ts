import { GlobalFlag, Seller } from '@vendure/core';
import { describe, expect, it } from 'vitest';

import {
    DeliveryMode,
    POSTPAID_EXTERNAL_SETTLEMENT_NOTICE,
    PricingDisplayMode,
    SellerStatus,
    ServiceClassification,
} from '../../catalogue/service-classification';
import { ServiceListingPolicy } from '../../catalogue/service-listing.policy';
import { SellerReadinessPolicy } from '../../onboarding/seller-readiness.policy';

function makeActiveSeller(prepaidReady: boolean, shippingConfigured = false): Seller {
    return new Seller({
        id: 1,
        name: 'Advisory Studio',
        customFields: {
            status: SellerStatus.ACTIVE,
            emailVerified: true,
            phoneVerified: true,
            testIntegrationVerified: prepaidReady,
            livePaymentsEnabled: false,
            shipFromPostalCode: shippingConfigured ? '400001' : null,
            shippingConfiguredAt: shippingConfigured ? new Date() : null,
        },
    });
}

describe('ServiceListingPolicy', () => {
    const policy = new ServiceListingPolicy(new SellerReadinessPolicy());

    it('allows POSTPAID_SERVICE without Razorpay readiness and fills default settlement notice', () => {
        const result = policy.validate({
            seller: makeActiveSeller(false),
            enabled: true,
            serviceClassification: ServiceClassification.POSTPAID_SERVICE,
            deliveryMode: DeliveryMode.IN_PERSON,
            pricingDisplayMode: PricingDisplayMode.FROM,
            indicativePriceText: 'From INR 2,500 / session',
        });

        expect(result.normalizedPostpaidNotice).toBe(POSTPAID_EXTERNAL_SETTLEMENT_NOTICE);
    });

    it('rejects POSTPAID_SERVICE with DIGITAL_DOWNLOAD or SHIPPED delivery mode or missing indicative text', () => {
        expect(() =>
            policy.validate({
                seller: makeActiveSeller(false),
                enabled: true,
                serviceClassification: ServiceClassification.POSTPAID_SERVICE,
                deliveryMode: DeliveryMode.DIGITAL_DOWNLOAD,
                pricingDisplayMode: PricingDisplayMode.ON_REQUEST,
            }),
        ).toThrow();

        expect(() =>
            policy.validate({
                seller: makeActiveSeller(false),
                enabled: true,
                serviceClassification: ServiceClassification.POSTPAID_SERVICE,
                deliveryMode: DeliveryMode.SHIPPED,
                pricingDisplayMode: PricingDisplayMode.ON_REQUEST,
            }),
        ).toThrow();

        expect(() =>
            policy.validate({
                seller: makeActiveSeller(false),
                enabled: true,
                serviceClassification: ServiceClassification.POSTPAID_SERVICE,
                deliveryMode: DeliveryMode.ASYNC_SERVICE,
                pricingDisplayMode: PricingDisplayMode.INDICATIVE,
                indicativePriceText: '  ',
            }),
        ).toThrow();
    });

    it('rejects DIGITAL_DOWNLOAD listings in Release 1.0', () => {
        expect(() =>
            policy.validate({
                seller: makeActiveSeller(true),
                enabled: true,
                serviceClassification: ServiceClassification.DIGITAL_DOWNLOAD,
                deliveryMode: DeliveryMode.DIGITAL_DOWNLOAD,
                pricingDisplayMode: PricingDisplayMode.FIXED,
                digitalAssetReference: 's3://bucket/guide.pdf',
            }),
        ).toThrow(/not supported in Release 1.0/i);

        expect(() =>
            policy.validate({
                seller: makeActiveSeller(true),
                enabled: true,
                serviceClassification: ServiceClassification.DIGITAL_DOWNLOAD,
                deliveryMode: DeliveryMode.DIGITAL_DOWNLOAD,
                pricingDisplayMode: PricingDisplayMode.FIXED,
                digitalAssetReference: 'asset:workbook-v1.pdf',
            }),
        ).toThrow(/not supported in Release 1.0/i);
    });

    it('validates PHYSICAL_GOODS constraints (SHIPPED, FIXED, shipping readiness, inventory tracking)', () => {
        const readySeller = makeActiveSeller(true, true);

        expect(
            policy.validate({
                seller: readySeller,
                enabled: true,
                serviceClassification: ServiceClassification.PHYSICAL_GOODS,
                deliveryMode: DeliveryMode.SHIPPED,
                pricingDisplayMode: PricingDisplayMode.FIXED,
                trackInventory: GlobalFlag.TRUE,
            }),
        ).toEqual({ normalizedPostpaidNotice: null });

        expect(() =>
            policy.validate({
                seller: makeActiveSeller(true, false),
                enabled: true,
                serviceClassification: ServiceClassification.PHYSICAL_GOODS,
                deliveryMode: DeliveryMode.SHIPPED,
                pricingDisplayMode: PricingDisplayMode.FIXED,
                trackInventory: GlobalFlag.TRUE,
            }),
        ).toThrow(/ship-from postal code/i);

        expect(() =>
            policy.validate({
                seller: readySeller,
                enabled: true,
                serviceClassification: ServiceClassification.PHYSICAL_GOODS,
                deliveryMode: DeliveryMode.IN_PERSON,
                pricingDisplayMode: PricingDisplayMode.FIXED,
            }),
        ).toThrow(/SHIPPED/);

        expect(() =>
            policy.validate({
                seller: readySeller,
                enabled: true,
                serviceClassification: ServiceClassification.PHYSICAL_GOODS,
                deliveryMode: DeliveryMode.SHIPPED,
                pricingDisplayMode: PricingDisplayMode.FIXED,
                trackInventory: GlobalFlag.FALSE,
            }),
        ).toThrow(/inventory tracking/i);

        expect(() =>
            policy.validate({
                seller: readySeller,
                enabled: true,
                serviceClassification: ServiceClassification.PHYSICAL_GOODS,
                deliveryMode: DeliveryMode.SHIPPED,
                pricingDisplayMode: PricingDisplayMode.FIXED,
                allowedClassifications: [ServiceClassification.PREPAID_SERVICE],
            }),
        ).toThrow(/categories do not permit/i);
    });
});

import { Seller } from '@vendure/core';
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

function makeActiveSeller(prepaidReady: boolean): Seller {
    return new Seller({
        id: 1,
        name: 'Advisory Studio',
        customFields: {
            status: SellerStatus.ACTIVE,
            emailVerified: true,
            phoneVerified: true,
            testIntegrationVerified: prepaidReady,
            livePaymentsEnabled: false,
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

    it('rejects POSTPAID_SERVICE with DIGITAL_DOWNLOAD delivery mode or missing indicative text', () => {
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
                deliveryMode: DeliveryMode.ASYNC_SERVICE,
                pricingDisplayMode: PricingDisplayMode.INDICATIVE,
                indicativePriceText: '  ',
            }),
        ).toThrow();
    });

    it('enforces DIGITAL_DOWNLOAD asset reference safety and prepaid readiness', () => {
        expect(() =>
            policy.validate({
                seller: makeActiveSeller(false),
                enabled: true,
                serviceClassification: ServiceClassification.DIGITAL_DOWNLOAD,
                deliveryMode: DeliveryMode.DIGITAL_DOWNLOAD,
                pricingDisplayMode: PricingDisplayMode.FIXED,
                digitalAssetReference: 's3://bucket/guide.pdf',
            }),
        ).toThrow(/payment integration readiness/i);

        expect(() =>
            policy.validate({
                seller: makeActiveSeller(true),
                enabled: true,
                serviceClassification: ServiceClassification.DIGITAL_DOWNLOAD,
                deliveryMode: DeliveryMode.DIGITAL_DOWNLOAD,
                pricingDisplayMode: PricingDisplayMode.FIXED,
                digitalAssetReference: 'javascript:alert(1)',
            }),
        ).toThrow(/scheme/i);

        expect(() =>
            policy.validate({
                seller: makeActiveSeller(true),
                enabled: true,
                serviceClassification: ServiceClassification.DIGITAL_DOWNLOAD,
                deliveryMode: DeliveryMode.DIGITAL_DOWNLOAD,
                pricingDisplayMode: PricingDisplayMode.FIXED,
                digitalAssetReference: 'asset:workbook-v1.pdf',
            }),
        ).not.toThrow();
    });
});

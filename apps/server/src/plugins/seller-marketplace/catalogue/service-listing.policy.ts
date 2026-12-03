import { Injectable } from '@nestjs/common';
import { Seller, UserInputError } from '@vendure/core';

import { SellerReadinessPolicy } from '../onboarding/seller-readiness.policy';
import {
    DeliveryMode,
    POSTPAID_EXTERNAL_SETTLEMENT_NOTICE,
    PricingDisplayMode,
    ServiceClassification,
} from './service-classification';

export interface ValidateListingInput {
    seller: Seller;
    enabled?: boolean;
    serviceClassification: ServiceClassification;
    deliveryMode: DeliveryMode;
    pricingDisplayMode: PricingDisplayMode;
    indicativePriceText?: string | null;
    postpaidNotice?: string | null;
    isDigitalDownload?: boolean;
    digitalAssetReference?: string | null;
}

@Injectable()
export class ServiceListingPolicy {
    constructor(private readonly readinessPolicy: SellerReadinessPolicy) {}

    validate(input: ValidateListingInput): { normalizedPostpaidNotice: string | null } {
        const readiness = this.readinessPolicy.evaluate(input.seller);

        if (input.enabled && !readiness.canPublishListings) {
            throw new UserInputError(
                'Seller must be ACTIVE with verified email and phone before publishing listings.',
            );
        }

        if (input.serviceClassification === ServiceClassification.POSTPAID_SERVICE) {
            if (input.deliveryMode === DeliveryMode.DIGITAL_DOWNLOAD) {
                throw new UserInputError(
                    'POSTPAID_SERVICE listings cannot use DIGITAL_DOWNLOAD delivery mode.',
                );
            }
            if (
                (input.pricingDisplayMode === PricingDisplayMode.FROM ||
                    input.pricingDisplayMode === PricingDisplayMode.INDICATIVE) &&
                !input.indicativePriceText?.trim()
            ) {
                throw new UserInputError(
                    'Indicative price text is required when pricingDisplayMode is FROM or INDICATIVE.',
                );
            }

            return {
                normalizedPostpaidNotice:
                    input.postpaidNotice?.trim() || POSTPAID_EXTERNAL_SETTLEMENT_NOTICE,
            };
        }

        if (input.serviceClassification === ServiceClassification.DIGITAL_DOWNLOAD) {
            if (input.deliveryMode !== DeliveryMode.DIGITAL_DOWNLOAD) {
                throw new UserInputError(
                    'DIGITAL_DOWNLOAD listings must use DIGITAL_DOWNLOAD delivery mode.',
                );
            }
            if (input.pricingDisplayMode !== PricingDisplayMode.FIXED) {
                throw new UserInputError(
                    'DIGITAL_DOWNLOAD listings must use FIXED pricing display mode.',
                );
            }
            if (input.enabled) {
                if (!input.digitalAssetReference?.trim()) {
                    throw new UserInputError(
                        'Enabled DIGITAL_DOWNLOAD variants require a digitalAssetReference.',
                    );
                }
                this.assertSafeAssetReference(input.digitalAssetReference);
            }
            if (input.enabled && !readiness.canAcceptPrepaidPayments) {
                throw new UserInputError(
                    'Seller must complete payment integration readiness before publishing prepaid digital downloads.',
                );
            }

            return { normalizedPostpaidNotice: null };
        }

        // PREPAID_SERVICE
        if (input.pricingDisplayMode !== PricingDisplayMode.FIXED) {
            throw new UserInputError(
                'PREPAID_SERVICE listings must use FIXED pricing display mode.',
            );
        }
        if (input.enabled && !readiness.canAcceptPrepaidPayments) {
            throw new UserInputError(
                'Seller must complete payment integration readiness before publishing prepaid services.',
            );
        }

        return { normalizedPostpaidNotice: null };
    }

    assertSafeAssetReference(reference: string): void {
        const trimmed = reference.trim();
        if (!trimmed || trimmed.length > 1024) {
            throw new UserInputError('Digital asset reference length is invalid.');
        }
        const lower = trimmed.toLowerCase();
        if (lower.startsWith('javascript:') || lower.startsWith('data:') || lower.startsWith('vbscript:')) {
            throw new UserInputError('Digital asset reference scheme is not permitted.');
        }
    }
}

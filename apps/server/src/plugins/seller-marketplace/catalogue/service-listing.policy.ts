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
    trackInventory?: 'TRUE' | 'FALSE' | 'INHERIT' | boolean | null;
    allowedClassifications?: ServiceClassification[] | null;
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

        if (
            input.allowedClassifications?.length &&
            !input.allowedClassifications.includes(input.serviceClassification)
        ) {
            throw new UserInputError(
                `Seller categories do not permit ${input.serviceClassification} listings.`,
            );
        }

        if (input.serviceClassification === ServiceClassification.POSTPAID_SERVICE) {
            if (
                input.deliveryMode === DeliveryMode.DIGITAL_DOWNLOAD ||
                input.deliveryMode === DeliveryMode.SHIPPED
            ) {
                throw new UserInputError(
                    `POSTPAID_SERVICE listings cannot use ${input.deliveryMode} delivery mode.`,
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
            // Release 1.0 does not support buyer-facing digital download delivery.
            // Reject DIGITAL_DOWNLOAD listings until secure delivery (private asset
            // access, short-lived URLs, access auditing) is implemented.
            throw new UserInputError(
                'DIGITAL_DOWNLOAD listings are not supported in Release 1.0.',
            );
        }

        if (input.serviceClassification === ServiceClassification.PHYSICAL_GOODS) {
            if (input.deliveryMode !== DeliveryMode.SHIPPED) {
                throw new UserInputError(
                    'PHYSICAL_GOODS listings must use SHIPPED delivery mode.',
                );
            }
            if (input.pricingDisplayMode !== PricingDisplayMode.FIXED) {
                throw new UserInputError(
                    'PHYSICAL_GOODS listings must use FIXED pricing display mode.',
                );
            }
            if (input.enabled && !readiness.canAcceptPrepaidPayments) {
                throw new UserInputError(
                    'Seller must complete payment integration readiness before publishing physical goods.',
                );
            }
            if (input.enabled && !readiness.canListPhysicalGoods) {
                throw new UserInputError(
                    'Seller must configure ship-from postal code and shipping readiness before publishing physical goods.',
                );
            }
            if (input.enabled && input.trackInventory !== undefined && input.trackInventory !== null) {
                const trackingEnabled =
                    input.trackInventory === true || String(input.trackInventory) === 'TRUE';
                if (!trackingEnabled) {
                    throw new UserInputError(
                        'PHYSICAL_GOODS variants must enable inventory tracking (trackInventory = TRUE).',
                    );
                }
            }

            return { normalizedPostpaidNotice: null };
        }

        // PREPAID_SERVICE
        if (input.deliveryMode === DeliveryMode.SHIPPED) {
            throw new UserInputError(
                'PREPAID_SERVICE listings cannot use SHIPPED delivery mode; use PHYSICAL_GOODS instead.',
            );
        }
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

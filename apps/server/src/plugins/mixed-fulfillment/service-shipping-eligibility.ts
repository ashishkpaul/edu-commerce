import {
    LanguageCode,
    Order,
    ShippingEligibilityChecker,
} from '@vendure/core';

/**
 * Shipping eligibility checker that allows a shipping method only when the
 * order contains at least one non-physical (service) product.
 *
 * Use this to ensure service-only shipping methods (e.g. "Digital Delivery",
 * "Meeting Access") are not offered for orders containing only physical goods.
 */
export const serviceShippingEligibilityChecker = new ShippingEligibilityChecker({
    code: 'service-shipping-eligibility',
    description: [
        {
            languageCode: LanguageCode.en,
            value: 'Allows orders containing at least one service (non-physical) product',
        },
    ],
    args: {},
    check: (_ctx, order: Order) => {
        return order.lines.some(
            line =>
                (line.productVariant.customFields as Record<string, unknown>)
                    .fulfillmentType !== 'physical',
        );
    },
});
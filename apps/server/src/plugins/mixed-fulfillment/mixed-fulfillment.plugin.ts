import { LanguageCode, PluginCommonModule, Type, VendurePlugin } from '@vendure/core';

import { mixedFulfillmentHandler } from './mixed-fulfillment.handler';
import { serviceShippingEligibilityChecker } from './service-shipping-eligibility';

/**
 * Unified fulfillment plugin for mixed goods & services.
 *
 * Supports selling physical goods alongside virtual services such as
 * BigBlueButton meetings and online courses in a single marketplace channel.
 *
 * Features:
 *   - `fulfillmentType` custom field on ProductVariant (physical, digital_download, meeting, course)
 *   - `meetingUrl` / `courseAccessUrl` custom fields on Fulfillment
 *   - `serviceFulfillmentOnly` custom field on ShippingMethod
 *   - `mixedFulfillmentHandler` – branches on fulfillmentType and calls external services
 *   - `serviceShippingEligibilityChecker` – restricts service shipping to service orders
 *
 * @category Plugin
 */
@VendurePlugin({
    imports: [PluginCommonModule],
    configuration: config => {
        // 1. Distinguish product types on ProductVariant
        config.customFields.ProductVariant.push({
            name: 'fulfillmentType',
            type: 'string',
            defaultValue: 'physical',
            label: [
                { languageCode: LanguageCode.en, value: 'Fulfillment Type' },
            ],
            ui: {
                component: 'select-form-input',
                options: [
                    { value: 'physical' },
                    { value: 'digital_download' },
                    { value: 'meeting' },
                    { value: 'course' },
                ],
            },
            public: true,
        });

        // 2. Store service-specific data on Fulfillment
        config.customFields.Fulfillment.push({
            name: 'meetingUrl',
            type: 'string',
            nullable: true,
            label: [
                { languageCode: LanguageCode.en, value: 'BigBlueButton Meeting URL' },
            ],
            public: true,
        });
        config.customFields.Fulfillment.push({
            name: 'courseAccessUrl',
            type: 'string',
            nullable: true,
            label: [
                { languageCode: LanguageCode.en, value: 'Course Access URL' },
            ],
            public: true,
        });

        // 3. Flag on ShippingMethod to mark it as service-only
        config.customFields.ShippingMethod.push({
            name: 'serviceFulfillmentOnly',
            type: 'boolean',
            defaultValue: false,
            label: [
                { languageCode: LanguageCode.en, value: 'Service fulfillment only' },
            ],
            public: true,
        });

        // 4. Register the unified fulfillment handler
        config.shippingOptions.fulfillmentHandlers.push(mixedFulfillmentHandler);

        // 5. Register the shipping eligibility checker
        config.shippingOptions.shippingEligibilityCheckers.push(
            serviceShippingEligibilityChecker,
        );

        return config;
    },
    compatibility: '>=3.0.0',
})
export class MixedFulfillmentPlugin {
    static init(): Type<MixedFulfillmentPlugin> {
        return MixedFulfillmentPlugin;
    }
}
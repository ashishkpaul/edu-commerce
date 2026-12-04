import { CustomFieldConfig, LanguageCode } from '@vendure/core';

import {
    DeliveryMode,
    POSTPAID_EXTERNAL_SETTLEMENT_NOTICE,
    PricingDisplayMode,
    ServiceClassification,
} from '../catalogue/service-classification';

export const productCustomFields: CustomFieldConfig[] = [
    {
        name: 'serviceClassification',
        type: 'string',
        defaultValue: ServiceClassification.PREPAID_SERVICE,
        options: Object.values(ServiceClassification).map(value => ({ value })),
        label: [{ languageCode: LanguageCode.en, value: 'Service Classification' }],
        public: true,
        index: true,
    },
    {
        name: 'deliveryMode',
        type: 'string',
        defaultValue: DeliveryMode.LIVE_SESSION,
        options: Object.values(DeliveryMode).map(value => ({ value })),
        label: [{ languageCode: LanguageCode.en, value: 'Delivery Mode' }],
        public: true,
    },
    {
        name: 'pricingDisplayMode',
        type: 'string',
        defaultValue: PricingDisplayMode.FIXED,
        options: Object.values(PricingDisplayMode).map(value => ({ value })),
        label: [{ languageCode: LanguageCode.en, value: 'Pricing Display Mode' }],
        public: true,
    },
    {
        name: 'indicativePriceText',
        type: 'string',
        nullable: true,
        label: [{ languageCode: LanguageCode.en, value: 'Indicative Price Text' }],
        public: true,
    },
    {
        name: 'postpaidNotice',
        type: 'text',
        nullable: true,
        defaultValue: POSTPAID_EXTERNAL_SETTLEMENT_NOTICE,
        label: [{ languageCode: LanguageCode.en, value: 'Postpaid Settlement Notice' }],
        public: true,
    },
    {
        name: 'ownerChannelId',
        type: 'int',
        nullable: true,
        label: [{ languageCode: LanguageCode.en, value: 'Authoritative Seller Channel ID' }],
        public: false,
        ui: { dashboard: false },
    },
];

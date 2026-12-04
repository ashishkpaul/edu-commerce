import { CustomFieldConfig, LanguageCode } from '@vendure/core';

export const fulfillmentCustomFields: CustomFieldConfig[] = [
    {
        name: 'digitalDeliveryReferences',
        type: 'string',
        list: true,
        nullable: true,
        label: [{ languageCode: LanguageCode.en, value: 'Digital Download Delivery References' }],
        public: false,
    },
];

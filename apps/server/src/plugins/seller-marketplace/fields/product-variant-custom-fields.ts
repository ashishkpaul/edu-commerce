import { CustomFieldConfig, LanguageCode } from '@vendure/core';

import {
    DeliveryMode,
    ServiceClassification,
} from '../catalogue/service-classification';
import { manageSellerDigitalDownloadsPermission } from '../permissions';

export const productVariantCustomFields: CustomFieldConfig[] = [
    {
        name: 'serviceClassification',
        type: 'string',
        defaultValue: ServiceClassification.PREPAID_SERVICE,
        options: Object.values(ServiceClassification).map(value => ({ value })),
        label: [{ languageCode: LanguageCode.en, value: 'Service Classification' }],
        public: true,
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
        name: 'isDigitalDownload',
        type: 'boolean',
        defaultValue: false,
        label: [{ languageCode: LanguageCode.en, value: 'Is Downloadable Resource' }],
        public: true,
    },
    {
        name: 'digitalAssetReference',
        type: 'string',
        nullable: true,
        label: [{ languageCode: LanguageCode.en, value: 'Private Digital Asset Reference' }],
        public: false,
        requiresPermission: manageSellerDigitalDownloadsPermission.Permission,
    },
];

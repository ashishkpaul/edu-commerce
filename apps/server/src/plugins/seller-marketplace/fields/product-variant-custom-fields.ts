import { CustomFieldConfig, LanguageCode } from '@vendure/core';

import { manageSellerDigitalDownloadsPermission } from '../permissions';

export const productVariantCustomFields: CustomFieldConfig[] = [
    {
        name: 'digitalAssetReference',
        type: 'string',
        nullable: true,
        label: [{ languageCode: LanguageCode.en, value: 'Private Digital Asset Reference' }],
        public: false,
        requiresPermission: manageSellerDigitalDownloadsPermission.Permission,
    },
];

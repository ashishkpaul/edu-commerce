import { CustomFieldConfig, LanguageCode } from '@vendure/core';

import { PaymentPurpose, SettlementHoldStatus } from '../types';

export const orderRazorpayCustomFields: CustomFieldConfig[] = [
    {
        name: 'paymentPurpose',
        type: 'string',
        nullable: true,
        options: Object.values(PaymentPurpose).map(value => ({ value })),
        label: [{ languageCode: LanguageCode.en, value: 'Payment Flow Purpose' }],
        public: false,
        internal: true,
        ui: { dashboard: false },
    },
    {
        name: 'razorpaySettlementStatus',
        type: 'string',
        nullable: true,
        options: Object.values(SettlementHoldStatus).map(value => ({ value })),
        label: [{ languageCode: LanguageCode.en, value: 'Razorpay Settlement Status' }],
        public: false,
        internal: true,
        ui: { dashboard: false },
    },
];

export const sellerRazorpayCustomFields: CustomFieldConfig[] = [
    {
        name: 'razorpayLinkedAccountId',
        type: 'string',
        nullable: true,
        label: [{ languageCode: LanguageCode.en, value: 'Razorpay Route Linked Account ID' }],
        public: false,
        ui: { dashboard: false },
    },
];

import { InitialData, LanguageCode } from '@vendure/core';

/**
 * Initial data for a fresh Saa9vi database.
 * India-centric zones, GST tax rates, dev payment and shipping methods.
 */
export const initialData: InitialData = {
    defaultLanguage: LanguageCode.en,
    defaultZone: 'Asia',
    taxRates: [
        { name: 'GST 18%', percentage: 18 },
        { name: 'GST 0% (exempt)', percentage: 0 },
    ],
    paymentMethods: [
        {
            name: 'Dummy payment (dev)',
            handler: {
                code: 'dummy-payment-handler',
                arguments: [{ name: 'automaticSettle', value: 'false' }],
            },
        },
    ],
    shippingMethods: [
        {
            name: 'Standard Shipping (dev)',
            price: 0,
        },
    ],
    collections: [],
    countries: [
        { name: 'India', code: 'IN', zone: 'Asia' },
        { name: 'Nepal', code: 'NP', zone: 'Asia' },
        { name: 'Sri Lanka', code: 'LK', zone: 'Asia' },
        { name: 'United Arab Emirates', code: 'AE', zone: 'Asia' },
        { name: 'Singapore', code: 'SG', zone: 'Asia' },
        { name: 'United Kingdom', code: 'GB', zone: 'Europe' },
        { name: 'Germany', code: 'DE', zone: 'Europe' },
        { name: 'United States', code: 'US', zone: 'Americas' },
        { name: 'Canada', code: 'CA', zone: 'Americas' },
        { name: 'Australia', code: 'AU', zone: 'Oceania' },
    ],
    roles: [],
};

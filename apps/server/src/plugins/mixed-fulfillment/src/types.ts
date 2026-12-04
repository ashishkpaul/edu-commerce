import '@vendure/core';

declare module '@vendure/core/dist/entity/custom-entity-fields' {
    interface CustomFulfillmentFields {
        meetingUrls?: string[] | null;
        courseAccessUrls?: string[] | null;
        downloadUrls?: string[] | null;
    }

    interface CustomProductVariantFields {
        fulfillmentType?: 'physical' | 'digital_download' | 'meeting' | 'course';
        isDigital?: boolean;
    }

    interface CustomShippingMethodFields {
        serviceFulfillmentOnly?: boolean;
    }
}

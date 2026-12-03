import {
    FulfillmentHandler,
    LanguageCode,
    OrderLine,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';
import { In } from 'typeorm';

import {
    DeliveryMode,
    ServiceClassification,
} from '../catalogue/service-classification';

let connection: TransactionalConnection;

export const digitalDownloadFulfillmentHandler = new FulfillmentHandler({
    code: 'saa9vi-digital-download',
    description: [
        {
            languageCode: LanguageCode.en,
            value: 'Delivers downloadable resources for DIGITAL_DOWNLOAD listings (non-LMS)',
        },
    ],
    args: {},
    init: injector => {
        connection = injector.get(TransactionalConnection);
    },
    createFulfillment: async (ctx, _orders, lines) => {
        if (!lines.length) {
            throw new UserInputError('At least one OrderLine is required to fulfill a digital download.');
        }

        const orderLines = await connection.getRepository(ctx, OrderLine).find({
            where: { id: In(lines.map(l => l.orderLineId)) },
            relations: { productVariant: { product: true } },
        });

        if (!orderLines.length) {
            throw new UserInputError('No matching OrderLines found for digital download fulfillment.');
        }

        const references: string[] = [];

        for (const orderLine of orderLines) {
            const variant = orderLine.productVariant;
            const classification =
                variant.customFields?.serviceClassification ??
                variant.product?.customFields?.serviceClassification ??
                ServiceClassification.PREPAID_SERVICE;
            const deliveryMode =
                variant.customFields?.deliveryMode ??
                variant.product?.customFields?.deliveryMode ??
                DeliveryMode.LIVE_SESSION;

            if (
                classification !== ServiceClassification.DIGITAL_DOWNLOAD ||
                deliveryMode === DeliveryMode.LIVE_SESSION
            ) {
                throw new UserInputError(
                    `OrderLine "${orderLine.id}" is not classified as a non-live DIGITAL_DOWNLOAD item.`,
                );
            }

            const assetRef = variant.customFields?.digitalAssetReference?.trim();
            if (!assetRef) {
                throw new UserInputError(
                    `Variant "${variant.sku}" is missing a digitalAssetReference.`,
                );
            }

            references.push(`${variant.sku}:${assetRef}`);
        }

        return {
            method: 'Digital Download Delivery',
            trackingCode: `DIGITAL-${Date.now()}`,
            customFields: {
                digitalDeliveryReferences: references,
            },
        };
    },
});

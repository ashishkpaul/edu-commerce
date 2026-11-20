import {
    FulfillmentHandler,
    LanguageCode,
    OrderLine,
    TransactionalConnection,
} from '@vendure/core';
import { In } from 'typeorm';

let connection: TransactionalConnection;

/**
 * Unified fulfillment handler for mixed goods & services.
 *
 * Supports:
 *   - physical:   standard shipment (admin adds tracking code via Dashboard)
 *   - digital_download: generates a download URL
 *   - meeting:    creates a BigBlueButton meeting and returns the join URL
 *   - course:     enrolls the customer in a course and returns the access URL
 *
 * The handler inspects each order line's `fulfillmentType` custom field on the
 * ProductVariant and delegates to the appropriate service integration.
 */
export const mixedFulfillmentHandler = new FulfillmentHandler({
    code: 'mixed-goods-services',
    description: [
        {
            languageCode: LanguageCode.en,
            value: 'Fulfills physical goods, digital downloads, meetings, and courses',
        },
    ],
    args: {},
    init: injector => {
        connection = injector.get(TransactionalConnection);
    },
    createFulfillment: async (ctx, orders, lines) => {
        // 1. Fetch full OrderLines with their ProductVariants
        const orderLines = await connection.getRepository(ctx, OrderLine).find({
            where: { id: In(lines.map(l => l.orderLineId)) },
            relations: { productVariant: true },
        });

        let meetingUrl: string | undefined;
        let courseAccessUrl: string | undefined;

        // 2. Process each line based on its fulfillmentType
        for (const orderLine of orderLines) {
            const variant = orderLine.productVariant;
            const type = (variant.customFields as Record<string, unknown>).fulfillmentType as
                | 'physical'
                | 'digital_download'
                | 'meeting'
                | 'course'
                | undefined;

            switch (type) {
                case 'digital_download':
                    await generateDownloadUrl(orderLine);
                    break;
                case 'meeting':
                    meetingUrl = await createBigBlueButtonMeeting(ctx, orderLine);
                    break;
                case 'course':
                    courseAccessUrl = await enrollInCourse(ctx, orderLine);
                    break;
                case 'physical':
                default:
                    // Physical goods: no async action needed here.
                    // The admin will add a tracking code via the standard Dashboard UI.
                    break;
            }
        }

        // 3. Return data to be stored on the Fulfillment entity
        return {
            method: 'Mixed Fulfillment',
            trackingCode: 'MIXED',
            customFields: {
                meetingUrl,
                courseAccessUrl,
            },
        };
    },
});

// --- Stub service integrations ---

/**
 * Generate a signed download URL for a digital download product.
 * Replace with your actual digital delivery service (e.g., S3 presigned URL).
 */
async function generateDownloadUrl(orderLine: OrderLine): Promise<string> {
    return `https://example.com/download/${orderLine.id}`;
}

/**
 * Create a BigBlueButton meeting and return the join URL.
 * Replace with your actual BigBlueButton API client.
 */
async function createBigBlueButtonMeeting(
    _ctx: unknown,
    orderLine: OrderLine,
): Promise<string> {
    return `https://bbb.example.com/join/${orderLine.id}`;
}

/**
 * Enroll the customer in an online course and return the access URL.
 * Replace with your actual LMS/course platform API client.
 */
async function enrollInCourse(_ctx: unknown, orderLine: OrderLine): Promise<string> {
    return `https://courses.example.com/enroll/${orderLine.id}`;
}
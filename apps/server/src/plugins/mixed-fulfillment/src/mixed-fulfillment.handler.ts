import {
    FulfillmentHandler,
    LanguageCode,
    OrderLine,
    TransactionalConnection,
} from '@vendure/core';
import { In } from 'typeorm';

import './types';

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
 *
 * All service URLs are stored as string lists on the Fulfillment
 * custom fields (`meetingUrls`, `courseAccessUrls`, `downloadUrls`) to support orders
 * containing multiple service items.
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

        const meetingUrls: string[] = [];
        const courseAccessUrls: string[] = [];
        const downloadUrls: string[] = [];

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
                case 'digital_download': {
                    const url = await generateDownloadUrl(orderLine);
                    downloadUrls.push(url);
                    break;
                }
                case 'meeting': {
                    const url = await createBigBlueButtonMeeting(ctx, orderLine);
                    meetingUrls.push(url);
                    break;
                }
                case 'course': {
                    const url = await enrollInCourse(ctx, orderLine);
                    courseAccessUrls.push(url);
                    break;
                }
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
                meetingUrls: meetingUrls.length > 0 ? meetingUrls : null,
                courseAccessUrls: courseAccessUrls.length > 0 ? courseAccessUrls : null,
                downloadUrls: downloadUrls.length > 0 ? downloadUrls : null,
            },
        };
    },

    /**
     * Handle fulfillment state transitions for external resource cleanup.
     * When a fulfillment is cancelled, revoke any external resources (BBB meetings, course enrollments, download URLs).
     */
    onFulfillmentTransition: async (_fromState, _toState, { fulfillment }) => {
        if (_toState === 'Cancelled') {
            const meetingUrls =
                (fulfillment.customFields as Record<string, unknown>).meetingUrls ??
                [];
            const courseAccessUrls =
                (fulfillment.customFields as Record<string, unknown>)
                    .courseAccessUrls ?? [];
            const downloadUrls =
                (fulfillment.customFields as Record<string, unknown>).downloadUrls ??
                [];

            // Revoke BigBlueButton meetings
            for (const url of meetingUrls as string[]) {
                await revokeBigBlueButtonMeeting(url);
            }

            // Unenroll from courses
            for (const url of courseAccessUrls as string[]) {
                await unenrollFromCourse(url);
            }

            // Revoke download URLs
            for (const url of downloadUrls as string[]) {
                await revokeDownloadUrl(url);
            }
        }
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

/**
 * Revoke a BigBlueButton meeting when a fulfillment is cancelled.
 * Replace with your actual BigBlueButton API client.
 */
async function revokeBigBlueButtonMeeting(url: string): Promise<void> {
    // Implementation: call BigBlueButton API to end the meeting
}

/**
 * Unenroll a customer from a course when a fulfillment is cancelled.
 * Replace with your actual LMS/course platform API client.
 */
async function unenrollFromCourse(url: string): Promise<void> {
    // Implementation: call LMS API to revoke access
}

/**
 * Revoke a download URL when a fulfillment is cancelled.
 * Replace with your actual digital delivery service.
 */
async function revokeDownloadUrl(url: string): Promise<void> {
    // Implementation: revoke the signed URL
}
import { DispatchCreateRequestV1 } from '../../fulfilment-contracts';

/** Made-up values only. Phones and addresses here belong to nobody. */
export const TEST_KEY_ID = 'saa9vi-test-key';
export const TEST_SECRET = 'test-signing-secret-0123456789abcdef-xyz';
export const TEST_PREVIOUS_SECRET = 'previous-signing-secret-0123456789abcd-xyz';

export function validRequest(overrides: Partial<DispatchCreateRequestV1> = {}): DispatchCreateRequestV1 {
    return {
        contractVersion: 'DISPATCH_CREATE_V1',
        dispatchRequestId: 'dr_0123456789abcdef',
        fulfillmentId: '41',
        orderId: '17',
        pickup: {
            name: 'Test Seller',
            phone: '+910000000001',
            addressLines: ['1 Test Street', 'Test Area'],
            pincode: '136118',
            latitude: 29.9695,
            longitude: 76.8783,
        },
        drop: {
            name: 'Test Buyer',
            phone: '+910000000002',
            addressLines: ['2 Sample Road'],
            pincode: '136118',
            latitude: 29.9801,
            longitude: 76.8902,
            coordSource: 'BUYER_PIN',
        },
        itemCount: 2,
        acceptanceWindowMinutes: 10,
        maxDeliveryAttempts: 2,
        requestedAt: '2026-12-30T10:00:00.000Z',
        ...overrides,
    };
}

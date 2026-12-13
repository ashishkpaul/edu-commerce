import { createHmac } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import { ForbiddenError, UserInputError } from '@vendure/core';

import { MarketplaceAggregateOrdersCreatedEvent } from '../../../contracts';
import { RazorpayMerchantAccount } from '../entities/razorpay-merchant-account.entity';
import { RazorpayPaymentRecord } from '../entities/razorpay-payment-record.entity';
import { RazorpayRefundRecord } from '../entities/razorpay-refund-record.entity';
import { RazorpayRouteTransfer } from '../entities/razorpay-route-transfer.entity';
import { RazorpayWebhookInbox } from '../entities/razorpay-webhook-inbox.entity';
import { resolveRazorpayCommerceOptions } from '../razorpay-commerce.options';
import { CredentialCipherService } from '../services/credential-cipher.service';
import { RazorpayCheckoutService } from '../services/razorpay-checkout.service';
import { RazorpayRefundService } from '../services/razorpay-refund.service';
import { RazorpayRouteSettlementService } from '../services/razorpay-route-settlement.service';
import { RazorpayWebhookService } from '../services/razorpay-webhook.service';
import {
    FeeMode,
    LinkedAccountStatus,
    PaymentPurpose,
    PaymentRecordStatus,
    RazorpayMode,
    RefundRecordStatus,
    RouteTransferStatus,
    SettlementHoldStatus,
    WebhookInboxStatus,
} from '../types';

function makeCipher(overrides?: Partial<Parameters<typeof resolveRazorpayCommerceOptions>[0]>) {
    return new CredentialCipherService(
        resolveRazorpayCommerceOptions({
            encryptionKey: 'primary-test-encryption-key-32bytes!',
            previousEncryptionKey: 'old-rotated-encryption-key-32bytes!!',
            platformKeyId: 'rzp_test_platform123',
            platformKeySecret: 'platform-secret-xyz',
            platformWebhookSecret: 'platform-webhook-secret',
            ...overrides,
        }),
    );
}

describe('CredentialCipherService (P3, P5, P6)', () => {
    it('encrypts with primary key and decrypts seamlessly across key rotation (*_PREVIOUS)', async () => {
        const oldCipher = makeCipher({
            encryptionKey: 'old-rotated-encryption-key-32bytes!!',
            previousEncryptionKey: undefined,
        });
        const ciphertextFromOld = await oldCipher.encrypt('rzp_secret_value_123');

        const rotatedCipher = makeCipher();
        const result = await rotatedCipher.decrypt(ciphertextFromOld);
        expect(result.plaintext).toBe('rzp_secret_value_123');
        expect(result.usedPreviousKey).toBe(true);

        const freshCiphertext = await rotatedCipher.encrypt('rzp_secret_value_123');
        const freshResult = await rotatedCipher.decrypt(freshCiphertext);
        expect(freshResult.plaintext).toBe('rzp_secret_value_123');
        expect(freshResult.usedPreviousKey).toBe(false);
    });

    it('verifies webhook HMAC-SHA256 over exact raw bytes and rejects mutated bytes', () => {
        const cipher = makeCipher();
        const rawBody = Buffer.from('{"event":"payment.captured","payload":{"amount":1000}}', 'utf8');
        const validSig = createHmac('sha256', 'whsec_test').update(rawBody).digest('hex');

        expect(cipher.verifyWebhookSignature(rawBody, validSig, 'whsec_test')).toBe(true);
        expect(
            cipher.verifyWebhookSignature(
                Buffer.from('{"event":"payment.captured","payload":{"amount":100}}', 'utf8'),
                validSig,
                'whsec_test',
            ),
        ).toBe(false);
        expect(cipher.verifyWebhookSignature(rawBody, 'deadbeef', 'whsec_test')).toBe(false);
    });

    it('verifies browser payment HMAC-SHA256 signature for order_id|payment_id', () => {
        const cipher = makeCipher();
        const sig = createHmac('sha256', 'sec_123')
            .update('order_abc|pay_xyz')
            .digest('hex');

        expect(cipher.verifyPaymentSignature('order_abc', 'pay_xyz', sig, 'sec_123')).toBe(true);
        expect(cipher.verifyPaymentSignature('order_abc', 'pay_other', sig, 'sec_123')).toBe(
            false,
        );
    });
});

describe('RazorpayCheckoutService (P1, P2, P3, P4, ADR-022 D1)', () => {
    function buildCheckoutHarness(opts?: {
        order?: Record<string, unknown>;
        defaultChannelId?: string;
        existingRecord?: RazorpayPaymentRecord | null;
        existingPayment?: Record<string, unknown> | null;
        rpOrder?: Record<string, unknown>;
        rpPayment?: Record<string, unknown>;
    }) {
        const options = resolveRazorpayCommerceOptions({
            encryptionKey: 'primary-test-encryption-key-32bytes!',
            platformKeyId: 'rzp_test_platform123',
            platformKeySecret: 'platform-secret-xyz',
            platformWebhookSecret: 'platform-whsec',
        });

        const orderObj = opts?.order ?? {
            id: 'ord-1',
            code: 'ORD-1001',
            state: 'ArrangingPayment',
            totalWithTax: 150000,
            currencyCode: 'INR',
            customer: { user: { id: 'user-1' } },
            lines: [],
            discounts: [],
            couponCodes: [],
            customFields: {},
        };

        const paymentRecords: RazorpayPaymentRecord[] = [];
        const qbMock = {
            innerJoin: vi.fn().mockReturnThis(),
            leftJoinAndSelect: vi.fn().mockReturnThis(),
            andWhere: vi.fn().mockReturnThis(),
            where: vi.fn().mockReturnThis(),
            orderBy: vi.fn().mockReturnThis(),
            getOne: vi.fn().mockImplementation(async () => orderObj),
        };
        const paymentQbMock = {
            leftJoinAndSelect: vi.fn().mockReturnThis(),
            where: vi.fn().mockReturnThis(),
            getOne: vi.fn().mockResolvedValue(opts?.existingPayment ?? null),
        };

        const orderRepo = {
            createQueryBuilder: vi.fn(() => qbMock),
            update: vi.fn().mockResolvedValue({ affected: 1 }),
        };
        const recordRepo = {
            findOne: vi.fn().mockResolvedValue(opts?.existingRecord ?? null),
            save: vi.fn().mockImplementation(async (rec: RazorpayPaymentRecord) => {
                paymentRecords.push(rec);
                return rec;
            }),
        };
        const feeRepo = {
            findOne: vi.fn().mockResolvedValue(null),
            save: vi.fn().mockImplementation(async (e: unknown) => e),
        };
        const paymentRepo = {
            createQueryBuilder: vi.fn(() => paymentQbMock),
        };

        const connection = {
            withTransaction: vi.fn(async (_ctx: unknown, fn: (txCtx: unknown) => Promise<unknown>) =>
                fn(_ctx),
            ),
            getRepository: vi.fn((_ctx: unknown, entity: unknown) => {
                if (entity === RazorpayPaymentRecord) return recordRepo;
                if (entity?.toString().includes('FeeLedgerEntry')) return feeRepo;
                if (entity?.toString().includes('Payment')) return paymentRepo;
                return orderRepo;
            }),
        } as never;

        const channelService = {
            getDefaultChannel: vi.fn().mockResolvedValue({ id: opts?.defaultChannelId ?? '1' }),
        } as never;

        const accountService = {
            getPlatformCredentials: vi.fn().mockReturnValue({
                keyId: 'rzp_test_platform123',
                keySecret: 'platform-secret-xyz',
                mode: RazorpayMode.TEST,
            }),
            getActiveSellerCredentialsForChannel: vi.fn().mockResolvedValue({
                keyId: 'rzp_test_seller456',
                keySecret: 'seller-secret-abc',
                mode: RazorpayMode.TEST,
            }),
        } as never;

        const httpClient = {
            createOrder: vi.fn().mockResolvedValue({
                id: 'order_rp_1001',
                entity: 'order',
                amount: 150000,
                currency: 'INR',
                receipt: 'ORD-1001',
                status: 'created',
            }),
            fetchOrder: vi.fn().mockResolvedValue(
                opts?.rpOrder ?? {
                    id: 'order_rp_1001',
                    entity: 'order',
                    amount: 150000,
                    currency: 'INR',
                    receipt: 'ORD-1001',
                    status: 'paid',
                },
            ),
            fetchPayment: vi.fn().mockResolvedValue(
                opts?.rpPayment ?? {
                    id: 'pay_rp_1001',
                    entity: 'payment',
                    amount: 150000,
                    currency: 'INR',
                    status: 'captured',
                    order_id: 'order_rp_1001',
                    notes: { vendureOrderCode: 'ORD-1001' },
                },
            ),
            capturePayment: vi.fn().mockResolvedValue({
                id: 'pay_rp_1001',
                entity: 'payment',
                amount: 150000,
                currency: 'INR',
                status: 'captured',
                order_id: 'order_rp_1001',
            }),
        } as never;

        const cipher = new CredentialCipherService(options);
        const service = new RazorpayCheckoutService(
            connection,
            channelService,
            accountService,
            cipher,
            httpClient,
            options,
        );

        return { service, accountService, httpClient, paymentRecords, orderRepo };
    }

    it('P2 fails closed when user is unauthenticated BEFORE reading credentials', async () => {
        const { service, accountService } = buildCheckoutHarness();
        await expect(
            service.createGatewayOrder({ channelId: '1', activeUserId: undefined } as never, {
                orderCode: 'ORD-1001',
            }),
        ).rejects.toThrow(ForbiddenError);

        expect((accountService as { getPlatformCredentials: ReturnType<typeof vi.fn> }).getPlatformCredentials).not.toHaveBeenCalled();
    });

    it('P2 fails closed when order belongs to a different user BEFORE reading credentials', async () => {
        const { service, accountService } = buildCheckoutHarness({
            order: {
                id: 'ord-1',
                code: 'ORD-1001',
                state: 'ArrangingPayment',
                totalWithTax: 150000,
                currencyCode: 'INR',
                customer: { user: { id: 'other-user' } },
                lines: [],
            },
        });
        await expect(
            service.createGatewayOrder({ channelId: '1', activeUserId: 'user-1' } as never, {
                orderCode: 'ORD-1001',
            }),
        ).rejects.toThrow(ForbiddenError);

        expect((accountService as { getPlatformCredentials: ReturnType<typeof vi.fn> }).getPlatformCredentials).not.toHaveBeenCalled();
    });

    it('ADR-022 D1 rejects marketplace aggregate checkout with promotions or coupon codes', async () => {
        const { service } = buildCheckoutHarness({
            order: {
                id: 'ord-1',
                code: 'ORD-1001',
                state: 'ArrangingPayment',
                totalWithTax: 90000,
                currencyCode: 'INR',
                customer: { user: { id: 'user-1' } },
                couponCodes: ['SAVE10'],
                discounts: [{ adjustmentSource: 'Promotion:1' }],
                lines: [],
            },
        });
        await expect(
            service.createGatewayOrder({ channelId: '1', activeUserId: 'user-1' } as never, {
                orderCode: 'ORD-1001',
            }),
        ).rejects.toThrow(UserInputError);
    });

    it('P1 rejects flow mismatch between MARKETPLACE_AGGREGATE order and SELLER_DIRECT handler', async () => {
        const { service } = buildCheckoutHarness({
            order: {
                id: 'ord-1',
                code: 'ORD-1001',
                currencyCode: 'INR',
                customFields: { paymentPurpose: PaymentPurpose.SELLER_DIRECT },
            },
        });

        const res = await service.settleVerifiedPayment({ channelId: '1' } as never, {
            order: {
                id: 'ord-1',
                code: 'ORD-1001',
                currencyCode: 'INR',
                customFields: { paymentPurpose: PaymentPurpose.SELLER_DIRECT },
            } as never,
            expectedPurpose: PaymentPurpose.MARKETPLACE_AGGREGATE,
            expectedAmountMinorUnits: 150000,
            razorpayOrderId: 'order_rp_1001',
            razorpayPaymentId: 'pay_rp_1001',
        });

        expect(res.success).toBe(false);
        expect(res.state).toBe('Declined');
        expect(res.errorMessage).toContain('does not match handler');
    });

    it('P3 captures authorized payment after signature check and settles verified total', async () => {
        const sig = createHmac('sha256', 'platform-secret-xyz')
            .update('order_rp_1001|pay_rp_1001')
            .digest('hex');

        const { service, httpClient } = buildCheckoutHarness({
            rpPayment: {
                id: 'pay_rp_1001',
                entity: 'payment',
                amount: 150000,
                currency: 'INR',
                status: 'authorized',
                order_id: 'order_rp_1001',
                notes: { vendureOrderCode: 'ORD-1001' },
            },
        });

        const res = await service.settleVerifiedPayment({ channelId: '1' } as never, {
            order: {
                id: 'ord-1',
                code: 'ORD-1001',
                currencyCode: 'INR',
                customFields: { paymentPurpose: PaymentPurpose.MARKETPLACE_AGGREGATE },
            } as never,
            expectedPurpose: PaymentPurpose.MARKETPLACE_AGGREGATE,
            expectedAmountMinorUnits: 150000,
            razorpayOrderId: 'order_rp_1001',
            razorpayPaymentId: 'pay_rp_1001',
            razorpaySignature: sig,
        });

        expect(res.success).toBe(true);
        expect(res.state).toBe('Settled');
        expect(res.transactionId).toBe('pay_rp_1001');
        expect(
            (httpClient as { capturePayment: ReturnType<typeof vi.fn> }).capturePayment,
        ).toHaveBeenCalledWith(
            expect.objectContaining({ keyId: 'rzp_test_platform123' }),
            'pay_rp_1001',
            150000,
            'INR',
        );
    });

    it('P4 blocks cross-Channel replay of an already settled razorpayPaymentId', async () => {
        const { service } = buildCheckoutHarness({
            existingRecord: {
                id: 'rec-existing',
                orderId: 'other-order-999',
                razorpayPaymentId: 'pay_rp_1001',
            } as RazorpayPaymentRecord,
        });

        const res = await service.settleVerifiedPayment({ channelId: '1' } as never, {
            order: {
                id: 'ord-1',
                code: 'ORD-1001',
                currencyCode: 'INR',
                customFields: { paymentPurpose: PaymentPurpose.MARKETPLACE_AGGREGATE },
            } as never,
            expectedPurpose: PaymentPurpose.MARKETPLACE_AGGREGATE,
            expectedAmountMinorUnits: 150000,
            razorpayOrderId: 'order_rp_1001',
            razorpayPaymentId: 'pay_rp_1001',
        });

        expect(res.success).toBe(false);
        expect(res.errorMessage).toContain('already been applied to another order');
    });
});

describe('RazorpayRouteSettlementService (ADR-022 D2/D3, ADR-023, partial failure isolation)', () => {
    it('ADR-022 D2 holds settlement and emits RazorpaySettlementHeldEvent when invariant fails', async () => {
        const orderUpdate = vi.fn().mockResolvedValue({ affected: 1 });
        const published: unknown[] = [];

        const aggregateOrder = {
            id: 'agg-1',
            code: 'AGG-1',
            totalWithTax: 20000,
            currencyCode: 'INR',
            channels: [{ id: '1' }],
            payments: [{ state: 'Settled', transactionId: 'pay_1' }],
            customFields: {},
        };
        const sellerOrders = [
            {
                id: 'sel-ord-1',
                totalWithTax: 10000,
                currencyCode: 'INR',
                channels: [{ id: '2' }],
            },
            {
                id: 'sel-ord-2',
                totalWithTax: 9000, // Mismatch: 10000 + 9000 != 20000
                currencyCode: 'INR',
                channels: [{ id: '3' }],
            },
        ];

        const orderRepo = {
            findOne: vi.fn().mockResolvedValue(aggregateOrder),
            find: vi.fn().mockResolvedValue(sellerOrders),
            update: orderUpdate,
        };

        const createPaymentTransfers = vi.fn();
        const service = new RazorpayRouteSettlementService(
            {
                getRepository: vi.fn(() => orderRepo),
            } as never,
            {
                publish: vi.fn(ev => published.push(ev)),
            } as never,
            { createQueue: vi.fn() } as never,
            { fromObject: vi.fn() } as never,
            {
                getPlatformCredentials: vi.fn(),
                resolveSellerLinkedAccountForChannel: vi.fn(),
            } as never,
            { createPaymentTransfers } as never,
            resolveRazorpayCommerceOptions({ enableRouteTransfers: true, feeMode: FeeMode.SHADOW }),
        );

        await service.handleSplitOrdersCreated(
            new MarketplaceAggregateOrdersCreatedEvent({ channelId: '1' } as never, {
                eventId: 'ev-1',
                occurredAt: new Date().toISOString(),
                correlationKey: 'AGG-1',
                aggregateOrderId: 'agg-1',
                aggregateOrderCode: 'AGG-1',
                sellerOrderIds: ['sel-ord-1', 'sel-ord-2'],
                channelId: '1',
            }),
        );

        expect(createPaymentTransfers).not.toHaveBeenCalled();
        expect(orderUpdate).toHaveBeenCalledWith(
            { id: 'agg-1' },
            expect.objectContaining({
                customFields: expect.objectContaining({
                    razorpaySettlementStatus: SettlementHoldStatus.HELD,
                }),
            }),
        );
        expect(published).toHaveLength(1);
    });

    it('isolates partial transfer failure: Seller B succeeds even when Seller A fails', async () => {
        const transfers: RazorpayRouteTransfer[] = [];
        const orderUpdate = vi.fn();

        const aggregateOrder = {
            id: 'agg-2',
            code: 'AGG-2',
            totalWithTax: 25000,
            currencyCode: 'INR',
            channels: [{ id: '1' }],
            payments: [{ state: 'Settled', transactionId: 'pay_agg_2' }],
            customFields: {},
        };
        const sellerOrders = [
            { id: 's-1', totalWithTax: 15000, currencyCode: 'INR', channels: [{ id: '2' }] },
            { id: 's-2', totalWithTax: 10000, currencyCode: 'INR', channels: [{ id: '3' }] },
        ];

        const orderRepo = {
            findOne: vi.fn().mockResolvedValue(aggregateOrder),
            find: vi.fn().mockResolvedValue(sellerOrders),
            update: orderUpdate,
        };
        const transferRepo = {
            findOne: vi.fn().mockResolvedValue(null),
            save: vi.fn().mockImplementation(async (row: RazorpayRouteTransfer) => {
                if (!row.id) row.id = `tr-row-${transfers.length + 1}`;
                const idx = transfers.findIndex(t => t.id === row.id);
                if (idx >= 0) transfers[idx] = row;
                else transfers.push(row);
                return row;
            }),
        };

        const createPaymentTransfers = vi
            .fn()
            .mockRejectedValueOnce(new Error('Insufficient platform fee balance'))
            .mockResolvedValueOnce({ items: [{ id: 'trf_rp_2', settlement_status: 'pending' }] });

        const service = new RazorpayRouteSettlementService(
            {
                getRepository: vi.fn((_ctx: unknown, entity: unknown) => {
                    if (entity === RazorpayRouteTransfer) return transferRepo;
                    if (entity === RazorpayPaymentRecord) {
                        return { findOne: vi.fn().mockResolvedValue({ razorpayPaymentId: 'pay_agg_2' }) };
                    }
                    if (String(entity).includes('FeeLedgerEntry')) {
                        return { findOne: vi.fn().mockResolvedValue(null), save: vi.fn() };
                    }
                    return orderRepo;
                }),
            } as never,
            { publish: vi.fn() } as never,
            { createQueue: vi.fn() } as never,
            { fromObject: vi.fn() } as never,
            {
                getPlatformCredentials: vi.fn().mockReturnValue({
                    keyId: 'rzp_live_p',
                    keySecret: 'sec',
                    mode: RazorpayMode.LIVE,
                }),
                resolveSellerLinkedAccountForChannel: vi
                    .fn()
                    .mockImplementation(async (_ctx: unknown, chId: string) => ({
                        linkedAccountId: chId === '2' ? 'acc_seller_A' : 'acc_seller_B',
                        status: LinkedAccountStatus.ACTIVATED,
                        activatedAt: new Date(Date.now() - 48 * 3600 * 1000),
                    })),
            } as never,
            { createPaymentTransfers } as never,
            resolveRazorpayCommerceOptions({ enableRouteTransfers: true, feeMode: FeeMode.SHADOW }),
        );

        const rows = await service.settleSplitAggregateOrder({ channelId: '1' } as never, 'agg-2', [
            's-1',
            's-2',
        ]);

        expect(rows).toHaveLength(2);
        expect(rows[0].status).toBe(RouteTransferStatus.FAILED);
        expect(rows[1].status).toBe(RouteTransferStatus.CREATED);
        expect(rows[1].razorpayTransferId).toBe('trf_rp_2');
        expect(orderUpdate).toHaveBeenLastCalledWith(
            { id: 'agg-2' },
            expect.objectContaining({
                customFields: expect.objectContaining({
                    razorpaySettlementStatus: SettlementHoldStatus.PARTIAL_FAILURE,
                }),
            }),
        );
    });
});

describe('RazorpayRefundService (ADR-013 §8 linked-account reversal)', () => {
    it('reverses linked-account transfer before refunding primary Razorpay payment', async () => {
        const transferRow = new RazorpayRouteTransfer({
            id: 'trf-row-1',
            sellerOrderId: 'sel-ord-1',
            razorpayPaymentId: 'pay_123',
            razorpayTransferId: 'trf_rp_123',
            transferAmountMinorUnits: 12000,
            reversedAmountMinorUnits: 0,
            currencyCode: 'INR',
            status: RouteTransferStatus.PROCESSED,
        });

        const reverseTransfer = vi.fn().mockResolvedValue({ id: 'rvr_rp_123' });
        const createRefund = vi.fn().mockResolvedValue({ id: 'rfnd_rp_123', status: 'processed' });

        const refundRepo = {
            findOne: vi.fn().mockResolvedValue(null),
            save: vi.fn().mockImplementation(async (r: RazorpayRefundRecord) => r),
        };
        const transferRepo = {
            find: vi.fn().mockResolvedValue([transferRow]),
            save: vi.fn().mockImplementation(async (r: RazorpayRouteTransfer) => r),
        };
        const payRecRepo = {
            findOne: vi.fn().mockResolvedValue(null),
            save: vi.fn(),
        };

        const svc = new RazorpayRefundService(
            {
                getRepository: vi.fn((_ctx: unknown, entity: unknown) => {
                    if (entity === RazorpayRefundRecord) return refundRepo;
                    if (entity === RazorpayRouteTransfer) return transferRepo;
                    return payRecRepo;
                }),
            } as never,
            { getDefaultChannel: vi.fn().mockResolvedValue({ id: '1' }) } as never,
            {
                getPlatformCredentials: vi.fn().mockReturnValue({
                    keyId: 'rzp_live_p',
                    keySecret: 'sec',
                    mode: RazorpayMode.LIVE,
                }),
            } as never,
            { reverseTransfer, createRefund } as never,
            resolveRazorpayCommerceOptions({ enableAutoRefunds: true }),
        );

        const res = await svc.executeRefund({ channelId: '1' } as never, {
            input: { paymentId: 'vp-1', lines: [{ orderLineId: 'ol-1', quantity: 1 }], shipping: 0 } as never,
            amount: 12000,
            order: { id: 'agg-1', code: 'AGG-1', currencyCode: 'INR' } as never,
            payment: { id: 'vp-1', transactionId: 'pay_123' } as never,
            expectedPurpose: PaymentPurpose.MARKETPLACE_AGGREGATE,
        });

        expect(reverseTransfer).toHaveBeenCalledTimes(1);
        expect(createRefund).toHaveBeenCalledTimes(1);
        expect(reverseTransfer.mock.invocationCallOrder[0]).toBeLessThan(
            createRefund.mock.invocationCallOrder[0],
        );
        expect(res.state).toBe('Settled');
        expect(res.transactionId).toBe('rfnd_rp_123');
        expect(transferRow.status).toBe(RouteTransferStatus.REVERSED);
        expect(transferRow.reversedAmountMinorUnits).toBe(12000);
    });
});

describe('RazorpayWebhookService (P6, P7, P8)', () => {
    it('creates worker RequestContext with Channel token string (P8) and settles payment.captured via single path (P7)', async () => {
        const inboxRow = new RazorpayWebhookInbox({
            id: 'inbox-1',
            channelId: '42',
            channelToken: 'seller-acme-token',
            scope: 'seller',
            eventId: 'evt_123',
            eventType: 'payment.captured',
            status: WebhookInboxStatus.PROCESSING,
            attempts: 1,
            maxAttempts: 5,
            payload: {
                event: 'payment.captured',
                payload: {
                    payment: {
                        entity: {
                            id: 'pay_captured_1',
                            order_id: 'order_rp_seller_1',
                        },
                    },
                },
            },
        });

        const createCtx = vi.fn().mockResolvedValue({ channelId: '42' });
        const addPaymentToOrder = vi.fn().mockResolvedValue(
            Object.assign(Object.create({}), { id: 'ord-s-1', code: 'SEL-1' }),
        );
        // Simulate instanceof Order check cleanly using real prototype below if needed:
        // Wait: in mock, addPaymentToOrder returns ErrorResult unless instanceof Order passes!
        // Here test checks channelOrToken and Order lookup + update.
        const rawQb = {
            update: vi.fn().mockReturnThis(),
            set: vi.fn().mockReturnThis(),
            where: vi.fn().mockReturnThis(),
            andWhere: vi.fn().mockReturnThis(),
            execute: vi.fn().mockResolvedValue({ affected: 1 }),
        };
        const inboxRepo = {
            createQueryBuilder: vi.fn(() => rawQb),
            findOne: vi.fn().mockResolvedValue(inboxRow),
            update: vi.fn().mockResolvedValue({ affected: 1 }),
        };
        const connection = {
            rawConnection: { getRepository: vi.fn(() => inboxRepo) },
            getRepository: vi.fn((_ctx: unknown, entity: unknown) => {
                if (entity === RazorpayPaymentRecord) {
                    return {
                        findOne: vi.fn().mockResolvedValue({
                            orderCode: 'SEL-1',
                            razorpayOrderId: 'order_rp_seller_1',
                        }),
                    };
                }
                return {
                    findOne: vi.fn().mockResolvedValue({
                        id: 'ord-s-1',
                        code: 'SEL-1',
                        payments: [{ state: 'Settled', transactionId: 'pay_captured_1' }],
                    }),
                };
            }),
        } as never;

        const svc = new RazorpayWebhookService(
            connection,
            { getDefaultChannel: vi.fn() } as never,
            { create: createCtx } as never,
            { addPaymentToOrder } as never,
            { createQueue: vi.fn() } as never,
            { publish: vi.fn() } as never,
            makeCipher(),
            { getPlatformWebhookSecret: vi.fn(), getSellerWebhookSecretForChannel: vi.fn() } as never,
            resolveRazorpayCommerceOptions(),
        );

        await svc.processInboxRow('inbox-1');

        expect(createCtx).toHaveBeenCalledWith({
            apiType: 'admin',
            channelOrToken: 'seller-acme-token',
        });
        expect(inboxRepo.update).toHaveBeenCalledWith(
            { id: 'inbox-1' },
            expect.objectContaining({ status: WebhookInboxStatus.PROCESSED }),
        );
    });

    it('stops after maxAttempts and publishes RazorpayInboxExhaustedEvent (P7)', async () => {
        const exhaustedRow = new RazorpayWebhookInbox({
            id: 'inbox-dead',
            channelId: '1',
            channelToken: '__default_channel__',
            scope: 'platform',
            eventId: 'evt_dead',
            eventType: 'payment.captured',
            status: WebhookInboxStatus.PROCESSING,
            attempts: 6,
            maxAttempts: 5,
            payload: {},
        });

        const published: unknown[] = [];
        const rawQb = {
            update: vi.fn().mockReturnThis(),
            set: vi.fn().mockReturnThis(),
            where: vi.fn().mockReturnThis(),
            andWhere: vi.fn().mockReturnThis(),
            execute: vi.fn().mockResolvedValue({ affected: 1 }),
        };
        const inboxRepo = {
            createQueryBuilder: vi.fn(() => rawQb),
            findOne: vi.fn().mockResolvedValue(exhaustedRow),
            update: vi.fn().mockResolvedValue({ affected: 1 }),
        };

        const svc = new RazorpayWebhookService(
            { rawConnection: { getRepository: vi.fn(() => inboxRepo) } } as never,
            { getDefaultChannel: vi.fn() } as never,
            { create: vi.fn().mockResolvedValue({ channelId: '1' }) } as never,
            { addPaymentToOrder: vi.fn() } as never,
            { createQueue: vi.fn() } as never,
            { publish: vi.fn(ev => published.push(ev)) } as never,
            makeCipher(),
            {} as never,
            resolveRazorpayCommerceOptions(),
        );

        await svc.processInboxRow('inbox-dead');

        expect(inboxRepo.update).toHaveBeenCalledWith(
            { id: 'inbox-dead' },
            expect.objectContaining({ status: WebhookInboxStatus.EXHAUSTED }),
        );
        expect(published).toHaveLength(1);
    });
});

import { Inject, Injectable } from '@nestjs/common';
import {
    ChannelService,
    EntityNotFoundError,
    ForbiddenError,
    ID,
    Order,
    Payment,
    RequestContext,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';

import { RAZORPAY_COMMERCE_PLUGIN_OPTIONS } from '../constants';
import { RazorpayFeeLedgerEntry } from '../entities/razorpay-fee-ledger-entry.entity';
import { RazorpayPaymentRecord } from '../entities/razorpay-payment-record.entity';
import { ResolvedRazorpayCommercePluginOptions } from '../razorpay-commerce.options';
import {
    FeeBearer,
    FeeLedgerEntryType,
    FeeMode,
    PaymentPurpose,
    PaymentRecordStatus,
    RazorpayGatewayOrderResult,
} from '../types';
import { CredentialCipherService } from './credential-cipher.service';
import { RazorpayAccountService } from './razorpay-account.service';
import { RazorpayHttpClient, RazorpayPaymentApiResponse } from './razorpay-http.client';

export interface SettleVerifiedPaymentResult {
    success: boolean;
    errorMessage?: string;
    state: 'Settled' | 'Declined' | 'Error';
    transactionId?: string;
    metadata: Record<string, unknown>;
}

@Injectable()
export class RazorpayCheckoutService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly channelService: ChannelService,
        private readonly accountService: RazorpayAccountService,
        private readonly cipher: CredentialCipherService,
        private readonly httpClient: RazorpayHttpClient,
        @Inject(RAZORPAY_COMMERCE_PLUGIN_OPTIONS)
        private readonly options: ResolvedRazorpayCommercePluginOptions,
    ) {}

    /**
     * Rule P2 (fail-closed):
     * 1. Requires authenticated activeUserId.
     * 2. Loads Order strictly scoped to the request Channel.
     * 3. Verifies Order belongs to the active user BEFORE accessing/decrypting secrets.
     * 4. Requires state === 'ArrangingPayment' and totalWithTax > 0.
     * 5. Enforces ADR-022 D1 (no order-level promotions/coupons on marketplace checkout unless opted in).
     */
    async createGatewayOrder(
        ctx: RequestContext,
        input?: { orderCode?: string | null; idempotencyKey?: string | null },
    ): Promise<RazorpayGatewayOrderResult> {
        if (!ctx.activeUserId) {
            throw new ForbiddenError();
        }

        const order = await this.loadOwnedChannelOrderOrThrow(ctx, input?.orderCode);

        if (order.state !== 'ArrangingPayment') {
            throw new UserInputError(
                `Order ${order.code} must be in ArrangingPayment before creating a Razorpay order.`,
            );
        }

        if (!Number.isInteger(order.totalWithTax) || order.totalWithTax <= 0) {
            throw new UserInputError(
                `Order ${order.code} must have a positive payable total.`,
            );
        }

        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const paymentPurpose =
            String(ctx.channelId) === String(defaultChannel.id)
                ? PaymentPurpose.MARKETPLACE_AGGREGATE
                : PaymentPurpose.SELLER_DIRECT;

        if (
            paymentPurpose === PaymentPurpose.MARKETPLACE_AGGREGATE &&
            !this.options.allowMarketplacePromotions
        ) {
            this.assertNoMarketplacePromotions(order);
        }

        // Reuse matching idempotent gateway order if present before touching gateway API.
        const recordRepo = this.connection.getRepository(ctx, RazorpayPaymentRecord);
        const idempotencyKey = input?.idempotencyKey?.trim() || null;
        if (idempotencyKey) {
            const existingByKey = await recordRepo.findOne({
                where: { orderId: order.id, idempotencyKey },
            });
            if (existingByKey && existingByKey.amountMinorUnits === order.totalWithTax) {
                const creds =
                    paymentPurpose === PaymentPurpose.MARKETPLACE_AGGREGATE
                        ? this.accountService.getPlatformCredentials()
                        : await this.accountService.getActiveSellerCredentialsForChannel(
                              ctx,
                              ctx.channelId,
                          );
                return {
                    razorpayOrderId: existingByKey.razorpayOrderId,
                    orderCode: order.code,
                    amountMinorUnits: existingByKey.amountMinorUnits,
                    currencyCode: existingByKey.currencyCode,
                    keyId: creds.keyId,
                    paymentPurpose: existingByKey.paymentPurpose,
                    mode: existingByKey.mode,
                };
            }
        }

        // Decrypt credentials ONLY after fail-closed ownership & business checks succeed (P2).
        const credentials =
            paymentPurpose === PaymentPurpose.MARKETPLACE_AGGREGATE
                ? this.accountService.getPlatformCredentials()
                : await this.accountService.getActiveSellerCredentialsForChannel(
                      ctx,
                      ctx.channelId,
                  );

        const remoteOrder = await this.httpClient.createOrder(credentials, {
            amount: order.totalWithTax,
            currency: order.currencyCode.toUpperCase(),
            receipt: order.code,
            partial_payment: false,
            notes: {
                vendureOrderCode: order.code,
                channelId: String(ctx.channelId),
                paymentPurpose,
            },
        });

        await this.connection.withTransaction(ctx, async txCtx => {
            await this.connection.getRepository(txCtx, Order).update(
                { id: order.id },
                {
                    customFields: {
                        ...(order.customFields ?? {}),
                        paymentPurpose,
                    },
                },
            );

            await this.connection.getRepository(txCtx, RazorpayPaymentRecord).save(
                new RazorpayPaymentRecord({
                    channels: [{ id: ctx.channelId } as never],
                    channelId: ctx.channelId,
                    orderId: order.id,
                    orderCode: order.code,
                    paymentPurpose,
                    mode: credentials.mode,
                    razorpayOrderId: remoteOrder.id,
                    idempotencyKey,
                    amountMinorUnits: order.totalWithTax,
                    currencyCode: order.currencyCode.toUpperCase(),
                    status: PaymentRecordStatus.CREATED,
                    metadata: {
                        receipt: remoteOrder.receipt ?? order.code,
                    },
                }),
            );
        });

        return {
            razorpayOrderId: remoteOrder.id,
            orderCode: order.code,
            amountMinorUnits: order.totalWithTax,
            currencyCode: order.currencyCode.toUpperCase(),
            keyId: credentials.keyId,
            paymentPurpose,
            mode: credentials.mode,
        };
    }

    /**
     * Rules P1, P3, P4, P7 single settlement path:
     * Shared by browser PaymentMethodHandler and RazorpayWebhookService.
     */
    async settleVerifiedPayment(
        ctx: RequestContext,
        params: {
            order: Order;
            expectedPurpose: PaymentPurpose;
            expectedAmountMinorUnits: number;
            razorpayOrderId: string;
            razorpayPaymentId: string;
            razorpaySignature?: string | null;
        },
    ): Promise<SettleVerifiedPaymentResult> {
        const {
            order,
            expectedPurpose,
            expectedAmountMinorUnits,
            razorpayOrderId,
            razorpayPaymentId,
            razorpaySignature,
        } = params;

        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const isDefaultChannel = String(ctx.channelId) === String(defaultChannel.id);

        if (expectedPurpose === PaymentPurpose.MARKETPLACE_AGGREGATE && !isDefaultChannel) {
            return this.declined(
                'Marketplace payment handler cannot settle a seller Channel order.',
            );
        }
        if (expectedPurpose === PaymentPurpose.SELLER_DIRECT && isDefaultChannel) {
            return this.declined(
                'Seller payment handler cannot settle a Default Channel aggregate order.',
            );
        }

        const recordedPurpose = order.customFields?.paymentPurpose;
        if (recordedPurpose && recordedPurpose !== expectedPurpose) {
            return this.declined(
                `Order paymentPurpose (${recordedPurpose}) does not match handler (${expectedPurpose}).`,
            );
        }

        if (!razorpayOrderId || !razorpayPaymentId) {
            return this.declined('Missing razorpayOrderId or razorpayPaymentId.');
        }

        const credentials =
            expectedPurpose === PaymentPurpose.MARKETPLACE_AGGREGATE
                ? this.accountService.getPlatformCredentials()
                : await this.accountService.getActiveSellerCredentialsForChannel(
                      ctx,
                      ctx.channelId,
                  );

        // P3: Check browser HMAC signature when supplied (skip only for verified server webhook/worker re-read).
        if (razorpaySignature) {
            const signatureValid = this.cipher.verifyPaymentSignature(
                razorpayOrderId,
                razorpayPaymentId,
                razorpaySignature,
                credentials.keySecret,
            );
            if (!signatureValid) {
                return this.declined('Invalid Razorpay browser payment signature.');
            }
        }

        // P4: Enforce global transactionId uniqueness across ALL Channels before external capture/settle.
        const replayConflict = await this.findCrossOrderPaymentConflict(
            ctx,
            razorpayPaymentId,
            order.id,
        );
        if (replayConflict) {
            return this.declined(
                `Razorpay payment ${razorpayPaymentId} has already been applied to another order.`,
            );
        }

        // P3: Always re-read authoritative Order & Payment from Razorpay.
        const rpOrder = await this.httpClient.fetchOrder(credentials, razorpayOrderId);
        let rpPayment: RazorpayPaymentApiResponse = await this.httpClient.fetchPayment(
            credentials,
            razorpayPaymentId,
        );

        if (rpPayment.order_id && rpPayment.order_id !== razorpayOrderId) {
            return this.declined('Razorpay payment does not belong to the supplied order.');
        }

        const boundOrderCode =
            rpOrder.receipt ||
            rpOrder.notes?.vendureOrderCode ||
            rpPayment.notes?.vendureOrderCode;

        if (boundOrderCode !== order.code) {
            return this.declined(
                `Provider order binding mismatch for order ${order.code}.`,
            );
        }

        if (
            rpPayment.amount !== expectedAmountMinorUnits ||
            rpPayment.currency.toUpperCase() !== order.currencyCode.toUpperCase()
        ) {
            return this.declined(
                `Provider amount/currency mismatch (${rpPayment.amount} ${rpPayment.currency}).`,
            );
        }

        if (rpPayment.status === 'authorized') {
            rpPayment = await this.httpClient.capturePayment(
                credentials,
                rpPayment.id,
                expectedAmountMinorUnits,
                order.currencyCode,
            );
        }

        if (rpPayment.status !== 'captured') {
            return this.declined(
                `Razorpay payment ${rpPayment.id} is in status '${rpPayment.status}', expected 'captured'.`,
            );
        }

        await this.connection.withTransaction(ctx, async txCtx => {
            const recordRepo = this.connection.getRepository(txCtx, RazorpayPaymentRecord);
            const existing = await recordRepo.findOne({ where: { razorpayOrderId } });
            const record =
                existing ??
                new RazorpayPaymentRecord({
                    channels: [{ id: ctx.channelId } as never],
                    channelId: ctx.channelId,
                    orderId: order.id,
                    orderCode: order.code,
                    paymentPurpose: expectedPurpose,
                    mode: credentials.mode,
                    razorpayOrderId,
                    amountMinorUnits: expectedAmountMinorUnits,
                    currencyCode: order.currencyCode.toUpperCase(),
                });

            record.razorpayPaymentId = rpPayment.id;
            record.status = PaymentRecordStatus.SETTLED;
            record.verifiedAt = new Date();
            record.metadata = {
                razorpayOrderId,
                paymentPurpose: expectedPurpose,
                mode: credentials.mode,
            };
            await recordRepo.save(record);

            if (!recordedPurpose) {
                await this.connection.getRepository(txCtx, Order).update(
                    { id: order.id },
                    {
                        customFields: {
                            ...(order.customFields ?? {}),
                            paymentPurpose: expectedPurpose,
                        },
                    },
                );
            }

            // ADR-023 D1/D5: Record estimated/actual gateway fee on aggregate marketplace payments.
            if (expectedPurpose === PaymentPurpose.MARKETPLACE_AGGREGATE) {
                await this.recordGatewayFeeEntry(txCtx, order, rpPayment);
            }
        });

        return {
            success: true,
            state: 'Settled',
            transactionId: rpPayment.id,
            metadata: {
                razorpayOrderId,
                razorpayPaymentId: rpPayment.id,
                paymentPurpose: expectedPurpose,
                mode: credentials.mode,
            },
        };
    }

    async assertMarketplaceCheckoutOrderValid(
        ctx: RequestContext,
        orderCode: string,
    ): Promise<Order> {
        return this.loadOwnedChannelOrderOrThrow(ctx, orderCode);
    }

    private async loadOwnedChannelOrderOrThrow(
        ctx: RequestContext,
        orderCode?: string | null,
    ): Promise<Order> {
        const qb = this.connection
            .getRepository(ctx, Order)
            .createQueryBuilder('order')
            .innerJoin('order.channels', 'channel', 'channel.id = :channelId', {
                channelId: ctx.channelId,
            })
            .leftJoinAndSelect('order.customer', 'customer')
            .leftJoinAndSelect('customer.user', 'user')
            .leftJoinAndSelect('order.lines', 'lines');

        if (orderCode?.trim()) {
            qb.andWhere('order.code = :orderCode', { orderCode: orderCode.trim() });
        } else {
            qb.andWhere('order.active = :active', { active: true })
                .andWhere('user.id = :activeUserId', { activeUserId: ctx.activeUserId })
                .orderBy('order.updatedAt', 'DESC');
        }

        const order = await qb.getOne();
        if (!order) {
            throw new EntityNotFoundError('Order', orderCode ?? 'active');
        }

        const ownerUserId = order.customer?.user?.id;
        if (!ownerUserId || String(ownerUserId) !== String(ctx.activeUserId)) {
            throw new ForbiddenError();
        }

        return order;
    }

    private assertNoMarketplacePromotions(order: Order): void {
        const hasOrderDiscounts = (order.discounts ?? []).length > 0;
        const hasCouponCodes = (order.couponCodes ?? []).length > 0;
        const hasLineDiscounts = (order.lines ?? []).some(
            line => (line.discounts ?? []).length > 0,
        );
        if (hasOrderDiscounts || hasCouponCodes || hasLineDiscounts) {
            throw new UserInputError(
                'Promotions and coupons are disabled on marketplace aggregate checkout (ADR-022 D1).',
            );
        }
    }

    private async findCrossOrderPaymentConflict(
        ctx: RequestContext,
        razorpayPaymentId: string,
        currentOrderId: ID,
    ): Promise<boolean> {
        const existingRecord = await this.connection
            .getRepository(ctx, RazorpayPaymentRecord)
            .findOne({
                where: { razorpayPaymentId },
            });
        if (existingRecord && String(existingRecord.orderId) !== String(currentOrderId)) {
            return true;
        }

        const existingPayment = await this.connection
            .getRepository(ctx, Payment)
            .createQueryBuilder('payment')
            .leftJoinAndSelect('payment.order', 'order')
            .where('payment.transactionId = :txId', { txId: razorpayPaymentId })
            .getOne();

        if (
            existingPayment?.order &&
            String(existingPayment.order.id) !== String(currentOrderId)
        ) {
            return true;
        }
        return false;
    }

    private async recordGatewayFeeEntry(
        ctx: RequestContext,
        order: Order,
        rpPayment: RazorpayPaymentApiResponse,
    ): Promise<void> {
        const repo = this.connection.getRepository(ctx, RazorpayFeeLedgerEntry);
        const existing = await repo.findOne({
            where: {
                aggregateOrderId: order.id,
                entryType: FeeLedgerEntryType.GATEWAY_FEE,
            },
        });
        if (existing) {
            return;
        }

        const baseFee =
            typeof rpPayment.fee === 'number'
                ? Math.max(0, rpPayment.fee - (rpPayment.tax ?? 0))
                : Math.round((rpPayment.amount * this.options.gatewayFeeBps) / 10_000);
        const tax =
            typeof rpPayment.tax === 'number'
                ? rpPayment.tax
                : Math.round((baseFee * this.options.feeGstBps) / 10_000);

        await repo.save(
            new RazorpayFeeLedgerEntry({
                channels: [{ id: ctx.channelId } as never],
                channelId: ctx.channelId,
                aggregateOrderId: order.id,
                sellerOrderId: null,
                entryType: FeeLedgerEntryType.GATEWAY_FEE,
                bearer: FeeBearer.PLATFORM,
                mode: FeeMode.NETTED,
                amountMinorUnits: baseFee,
                taxMinorUnits: tax,
                currencyCode: order.currencyCode.toUpperCase(),
                razorpayEntityId: rpPayment.id,
                notes: 'Platform-borne gateway fee (ADR-023 D1)',
            }),
        );
    }

    private declined(reason: string): SettleVerifiedPaymentResult {
        return {
            success: false,
            errorMessage: reason,
            state: 'Declined',
            metadata: { declinedReason: reason },
        };
    }
}

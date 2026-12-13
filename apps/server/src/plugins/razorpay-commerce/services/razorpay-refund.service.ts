import { Inject, Injectable } from '@nestjs/common';
import {
    ChannelService,
    ID,
    Order,
    Payment,
    RequestContext,
    TransactionalConnection,
} from '@vendure/core';
import { RefundOrderInput } from '@vendure/common/lib/generated-types';

import { RAZORPAY_COMMERCE_PLUGIN_OPTIONS } from '../constants';
import { RazorpayPaymentRecord } from '../entities/razorpay-payment-record.entity';
import { RazorpayRefundRecord } from '../entities/razorpay-refund-record.entity';
import { RazorpayRouteTransfer } from '../entities/razorpay-route-transfer.entity';
import { ResolvedRazorpayCommercePluginOptions } from '../razorpay-commerce.options';
import {
    PaymentPurpose,
    PaymentRecordStatus,
    RefundRecordStatus,
    RouteTransferStatus,
} from '../types';
import { RazorpayAccountService } from './razorpay-account.service';
import { RazorpayHttpClient } from './razorpay-http.client';

export interface RefundExecutionResult {
    state: 'Settled' | 'Failed';
    transactionId?: string;
    metadata: Record<string, unknown>;
}

@Injectable()
export class RazorpayRefundService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly channelService: ChannelService,
        private readonly accountService: RazorpayAccountService,
        private readonly httpClient: RazorpayHttpClient,
        @Inject(RAZORPAY_COMMERCE_PLUGIN_OPTIONS)
        private readonly options: ResolvedRazorpayCommercePluginOptions,
    ) {}

    /**
     * Implements ADR-013 §8 & Spike Task 3 refund + linked-account reversal:
     * - Feature-flagged (`enableAutoRefunds`, default false until Spike Task 3 sign-off).
     * - Persists RazorpayRefundRecord with idempotencyKey BEFORE calling Razorpay.
     * - Reverses affected Route linked-account transfer(s) first, then refunds buyer charge.
     */
    async executeRefund(
        ctx: RequestContext,
        params: {
            input: RefundOrderInput;
            amount: number;
            order: Order;
            payment: Payment;
            expectedPurpose: PaymentPurpose;
        },
    ): Promise<RefundExecutionResult> {
        if (!this.options.enableAutoRefunds) {
            return {
                state: 'Failed',
                metadata: {
                    reason: 'Automated Razorpay refunds are disabled by payment feature gate.',
                },
            };
        }

        const { input, amount, order, payment, expectedPurpose } = params;
        const razorpayPaymentId = payment.transactionId;
        if (!razorpayPaymentId) {
            return {
                state: 'Failed',
                metadata: { reason: 'Payment lacks a Razorpay transactionId.' },
            };
        }

        const lineSignature =
            (input.lines ?? [])
                .map((l: { orderLineId: ID; quantity: number }) => `${String(l.orderLineId)}:${l.quantity}`)
                .sort()
                .join(',') || 'full';
        const idempotencyKey = `refund:${String(payment.id)}:${String(order.id)}:${lineSignature}:${amount}`;

        const refundRepo = this.connection.getRepository(ctx, RazorpayRefundRecord);
        const existing = await refundRepo.findOne({ where: { idempotencyKey } });
        if (existing?.status === RefundRecordStatus.SETTLED && existing.razorpayRefundId) {
            return {
                state: 'Settled',
                transactionId: existing.razorpayRefundId,
                metadata: {
                    idempotentReplay: true,
                    razorpayReversalId: existing.razorpayReversalId,
                },
            };
        }

        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const isMarketplace =
            expectedPurpose === PaymentPurpose.MARKETPLACE_AGGREGATE ||
            String(ctx.channelId) === String(defaultChannel.id);

        const credentials = isMarketplace
            ? this.accountService.getPlatformCredentials()
            : await this.accountService.getActiveSellerCredentialsForChannel(
                  ctx,
                  ctx.channelId,
              );

        const transferRepo = this.connection.getRepository(ctx, RazorpayRouteTransfer);
        const relatedTransfers = isMarketplace
            ? await transferRepo.find({
                  where: { razorpayPaymentId },
                  order: { id: 'ASC' },
              })
            : [];

        const record =
            existing ??
            (await refundRepo.save(
                new RazorpayRefundRecord({
                    channels: [{ id: ctx.channelId } as never],
                    channelId: ctx.channelId,
                    aggregateOrderId: order.id,
                    sellerOrderId: null,
                    vendurePaymentId: payment.id,
                    idempotencyKey,
                    razorpayPaymentId,
                    refundAmountMinorUnits: amount,
                    reversalAmountMinorUnits: 0,
                    currencyCode: order.currencyCode.toUpperCase(),
                    status: RefundRecordStatus.PENDING,
                }),
            ));

        // Step 1: Proportional / matching linked-account transfer reversal(s) before buyer refund.
        let remainingToReverse = amount;
        const reversalIds: string[] = [];

        if (isMarketplace && relatedTransfers.length > 0 && !record.razorpayReversalId) {
            const transferCandidates = relatedTransfers.filter(
                t =>
                    Boolean(t.razorpayTransferId) &&
                    t.transferAmountMinorUnits > t.reversedAmountMinorUnits,
            );

            for (const transfer of transferCandidates) {
                if (remainingToReverse <= 0) {
                    break;
                }
                const reversibleLeft = Math.max(
                    0,
                    transfer.transferAmountMinorUnits - transfer.reversedAmountMinorUnits,
                );
                const reverseNow = Math.min(remainingToReverse, reversibleLeft);
                if (reverseNow <= 0 || !transfer.razorpayTransferId) {
                    continue;
                }

                try {
                    const reversal = await this.httpClient.reverseTransfer(
                        credentials,
                        transfer.razorpayTransferId,
                        {
                            amount: reverseNow,
                            notes: {
                                idempotencyKey,
                                aggregateOrderId: String(order.id),
                                sellerOrderId: String(transfer.sellerOrderId),
                            },
                        },
                    );

                    transfer.reversedAmountMinorUnits += reverseNow;
                    transfer.status =
                        transfer.reversedAmountMinorUnits >= transfer.transferAmountMinorUnits
                            ? RouteTransferStatus.REVERSED
                            : RouteTransferStatus.PARTIAL_REVERSED;
                    await transferRepo.save(transfer);

                    remainingToReverse -= reverseNow;
                    reversalIds.push(reversal.id);

                    record.razorpayTransferId = transfer.razorpayTransferId;
                    record.razorpayReversalId = reversal.id;
                    record.reversalAmountMinorUnits += reverseNow;
                    await refundRepo.save(record);
                } catch (err) {
                    const msg =
                        err instanceof Error
                            ? err.message
                            : 'Linked account transfer reversal failed';
                    record.status = RefundRecordStatus.REVERSAL_FAILED;
                    record.lastError = msg;
                    await refundRepo.save(record);
                    return {
                        state: 'Failed',
                        metadata: {
                            reason: msg,
                            failedTransferId: transfer.razorpayTransferId,
                        },
                    };
                }
            }
        }

        // Step 2: Refund primary Razorpay payment charge to buyer.
        try {
            const rpRefund = await this.httpClient.createRefund(
                credentials,
                razorpayPaymentId,
                {
                    amount,
                    receipt: idempotencyKey.slice(0, 40),
                    notes: {
                        vendureOrderCode: order.code,
                        idempotencyKey,
                        reason: input.reason ?? 'Marketplace refund',
                    },
                },
            );

            record.razorpayRefundId = rpRefund.id;
            record.status = RefundRecordStatus.SETTLED;
            record.lastError = null;
            await refundRepo.save(record);

            const payRecordRepo = this.connection.getRepository(ctx, RazorpayPaymentRecord);
            const payRecord = await payRecordRepo.findOne({ where: { razorpayPaymentId } });
            if (payRecord) {
                payRecord.status =
                    amount >= payRecord.amountMinorUnits
                        ? PaymentRecordStatus.REFUNDED
                        : PaymentRecordStatus.PARTIALLY_REFUNDED;
                await payRecordRepo.save(payRecord);
            }

            return {
                state: 'Settled',
                transactionId: rpRefund.id,
                metadata: {
                    razorpayRefundId: rpRefund.id,
                    reversalIds,
                    reversalAmountMinorUnits: record.reversalAmountMinorUnits,
                },
            };
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'Razorpay refund request failed';
            record.status = RefundRecordStatus.REFUND_FAILED;
            record.lastError = msg;
            await refundRepo.save(record);
            return {
                state: 'Failed',
                metadata: {
                    reason: msg,
                    reversalIds,
                },
            };
        }
    }

    async findRefundRecordsForOrder(
        ctx: RequestContext,
        aggregateOrderId: ID,
    ): Promise<RazorpayRefundRecord[]> {
        return this.connection.getRepository(ctx, RazorpayRefundRecord).find({
            where: { aggregateOrderId },
            order: { createdAt: 'DESC' },
        });
    }
}

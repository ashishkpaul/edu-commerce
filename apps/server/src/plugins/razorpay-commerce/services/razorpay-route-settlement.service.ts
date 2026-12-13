import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import crypto from 'crypto';
import {
    EventBus,
    ID,
    JobQueue,
    JobQueueService,
    Logger,
    Order,
    Payment,
    RequestContext,
    RequestContextService,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';
import { Subscription } from 'rxjs';
import { In } from 'typeorm';

import {
    MarketplaceAggregateOrdersCreatedEvent,
    RazorpaySettlementHeldEvent,
} from '../../../contracts';
import { RAZORPAY_COMMERCE_PLUGIN_OPTIONS, RAZORPAY_ROUTE_TRANSFER_QUEUE } from '../constants';
import { RazorpayFeeLedgerEntry } from '../entities/razorpay-fee-ledger-entry.entity';
import { RazorpayPaymentRecord } from '../entities/razorpay-payment-record.entity';
import { RazorpayRouteTransfer } from '../entities/razorpay-route-transfer.entity';
import { ResolvedRazorpayCommercePluginOptions } from '../razorpay-commerce.options';
import {
    FeeBearer,
    FeeLedgerEntryType,
    FeeMode,
    LinkedAccountStatus,
    RouteTransferStatus,
    SettlementHoldStatus,
} from '../types';
import { RazorpayAccountService } from './razorpay-account.service';
import { RazorpayHttpClient } from './razorpay-http.client';

const loggerCtx = 'RazorpayRouteSettlementService';

export interface RouteTransferJobData {
    serializedContext: ReturnType<RequestContext['serialize']>;
    aggregateOrderId: ID;
    transferRecordId?: ID;
}

@Injectable()
export class RazorpayRouteSettlementService implements OnModuleInit, OnModuleDestroy {
    private transferQueue?: JobQueue<RouteTransferJobData>;
    private eventSubscription?: Subscription;

    constructor(
        private readonly connection: TransactionalConnection,
        private readonly eventBus: EventBus,
        private readonly jobQueueService: JobQueueService,
        private readonly requestContextService: RequestContextService,
        private readonly accountService: RazorpayAccountService,
        private readonly httpClient: RazorpayHttpClient,
        @Inject(RAZORPAY_COMMERCE_PLUGIN_OPTIONS)
        private readonly options: ResolvedRazorpayCommercePluginOptions,
    ) {}

    async onModuleInit(): Promise<void> {
        this.transferQueue = await this.jobQueueService.createQueue<RouteTransferJobData>({
            name: RAZORPAY_ROUTE_TRANSFER_QUEUE,
            process: async job => {
                const ctx = await this.deserializeContext(job.data.serializedContext);
                if (job.data.transferRecordId) {
                    await this.executeSingleTransferById(ctx, job.data.transferRecordId);
                } else {
                    await this.settleSplitAggregateOrder(ctx, job.data.aggregateOrderId);
                }
            },
        });

        this.eventSubscription = this.eventBus
            .ofType(MarketplaceAggregateOrdersCreatedEvent)
            .subscribe(async event => {
                try {
                    await this.handleSplitOrdersCreated(event);
                } catch (err) {
                    const typedEvent = event as MarketplaceAggregateOrdersCreatedEvent;
                    Logger.error(
                        `Failed to process split settlement for order ${typedEvent.payload.aggregateOrderCode}: ${
                            err instanceof Error ? err.message : String(err)
                        }`,
                        loggerCtx,
                    );
                }
            });
    }

    onModuleDestroy(): void {
        this.eventSubscription?.unsubscribe();
    }

    async handleSplitOrdersCreated(event: MarketplaceAggregateOrdersCreatedEvent): Promise<void> {
        const { aggregateOrderId, sellerOrderIds } = event.payload;
        if (!sellerOrderIds.length) {
            return;
        }
        await this.settleSplitAggregateOrder(event.ctx, aggregateOrderId, sellerOrderIds);
    }

    /**
     * ADR-022 D2 & D3 + Spike Task 2:
     * 1. Check settlement invariant (Σ sellerTotals + Σ nettedFees === aggregateTotal).
     * 2. Fail closed on mismatch: hold aggregate, create NO transfers, publish alert event.
     * 3. Write per-seller RazorpayRouteTransfer records BEFORE remote API call (Q4 / idempotency).
     * 4. Execute transfers only if `enableRouteTransfers` flag is on, isolating partial failures.
     */
    async settleSplitAggregateOrder(
        ctx: RequestContext,
        aggregateOrderId: ID,
        explicitSellerOrderIds?: ID[],
    ): Promise<RazorpayRouteTransfer[]> {
        const orderRepo = this.connection.getRepository(ctx, Order);
        const aggregateOrder = await orderRepo.findOne({
            where: { id: aggregateOrderId },
            relations: ['channels', 'payments'],
        });
        if (!aggregateOrder) {
            return [];
        }

        const sellerOrders = explicitSellerOrderIds?.length
            ? await orderRepo.find({
                  where: { id: In(explicitSellerOrderIds) },
                  relations: ['channels'],
              })
            : await orderRepo.find({
                  where: { aggregateOrder: { id: aggregateOrderId } as never },
                  relations: ['channels'],
              });

        if (!sellerOrders.length) {
            return [];
        }

        const perOrderFee = this.options.perOrderFeeMinorUnits;
        const nettedFeePerSeller = this.options.feeMode === FeeMode.NETTED ? perOrderFee : 0;

        const sumSellerTotals = sellerOrders.reduce((acc, o) => acc + o.totalWithTax, 0);
        const totalNettedFees = sellerOrders.length * nettedFeePerSeller;
        const invariantPassed =
            sumSellerTotals + totalNettedFees === aggregateOrder.totalWithTax;

        if (!invariantPassed) {
            await this.markAggregateHeld(
                ctx,
                aggregateOrder,
                sumSellerTotals,
                totalNettedFees,
                'SETTLEMENT_INVARIANT_MISMATCH',
            );
            return [];
        }

        const rpPaymentId = await this.resolveRazorpayPaymentIdForAggregate(ctx, aggregateOrder);
        if (!rpPaymentId) {
            return [];
        }

        const transferRepo = this.connection.getRepository(ctx, RazorpayRouteTransfer);
        const createdRows: RazorpayRouteTransfer[] = [];

        for (const sellerOrder of sellerOrders) {
            const sellerChannel = sellerOrder.channels?.find(
                ch => String(ch.id) !== String(aggregateOrder.channels?.[0]?.id),
            ) ?? sellerOrder.channels?.[0];
            if (!sellerChannel) {
                continue;
            }

            let row = await transferRepo.findOne({
                where: {
                    aggregateOrderId: aggregateOrder.id,
                    sellerOrderId: sellerOrder.id,
                },
            });

            if (!row) {
                const linkedInfo = await this.accountService.resolveSellerLinkedAccountForChannel(
                    ctx,
                    sellerChannel.id,
                );
                const transferAmount = Math.max(0, sellerOrder.totalWithTax - nettedFeePerSeller);
                row = await transferRepo.save(
                    new RazorpayRouteTransfer({
                        channels: [{ id: aggregateOrder.channels?.[0]?.id ?? ctx.channelId } as never],
                        channelId: aggregateOrder.channels?.[0]?.id ?? ctx.channelId,
                        sellerChannelId: sellerChannel.id,
                        aggregateOrderId: aggregateOrder.id,
                        sellerOrderId: sellerOrder.id,
                        linkedAccountId: linkedInfo?.linkedAccountId ?? null,
                        razorpayPaymentId: rpPaymentId,
                        grossAmountMinorUnits: sellerOrder.totalWithTax,
                        nettedFeeMinorUnits: nettedFeePerSeller,
                        transferAmountMinorUnits: transferAmount,
                        currencyCode: sellerOrder.currencyCode.toUpperCase(),
                        onHold: this.options.routeTransfersOnHoldByDefault,
                        status: this.options.enableRouteTransfers
                            ? RouteTransferStatus.PENDING
                            : RouteTransferStatus.HELD,
                    }),
                );
                await this.recordPerOrderMarketplaceFee(
                    ctx,
                    aggregateOrder,
                    sellerOrder,
                    perOrderFee,
                );
            }

            createdRows.push(row);
        }

        if (!this.options.enableRouteTransfers) {
            await this.updateAggregateSettlementStatus(
                ctx,
                aggregateOrder,
                SettlementHoldStatus.PENDING,
            );
            return createdRows;
        }

        let anyFailure = false;
        let allSucceeded = true;

        for (const row of createdRows) {
            if (
                row.status === RouteTransferStatus.CREATED ||
                row.status === RouteTransferStatus.PROCESSED
            ) {
                continue;
            }
            const ok = await this.executeSingleTransfer(ctx, aggregateOrder, row);
            if (!ok) {
                anyFailure = true;
                allSucceeded = false;
            }
        }

        const nextStatus = allSucceeded
            ? SettlementHoldStatus.TRANSFERRED
            : anyFailure
              ? SettlementHoldStatus.PARTIAL_FAILURE
              : SettlementHoldStatus.PENDING;

        await this.updateAggregateSettlementStatus(ctx, aggregateOrder, nextStatus);
        return createdRows;
    }

    async retryFailedTransfer(ctx: RequestContext, transferId: ID): Promise<RazorpayRouteTransfer> {
        const repo = this.connection.getRepository(ctx, RazorpayRouteTransfer);
        const row = await repo.findOne({ where: { id: transferId } });
        if (!row) {
            throw new UserInputError(`Route transfer ${String(transferId)} not found.`);
        }
        if (
            row.status === RouteTransferStatus.CREATED ||
            row.status === RouteTransferStatus.PROCESSED
        ) {
            return row;
        }
        await this.executeSingleTransferById(ctx, row.id);
        return (await repo.findOne({ where: { id: row.id } })) ?? row;
    }

    async releaseHeldSettlement(
        ctx: RequestContext,
        aggregateOrderId: ID,
    ): Promise<RazorpayRouteTransfer[]> {
        return this.settleSplitAggregateOrder(ctx, aggregateOrderId);
    }

    async enqueueRetryTransfer(ctx: RequestContext, transferRecordId: ID): Promise<void> {
        if (!this.transferQueue) {
            return;
        }
        await this.transferQueue.add(
            {
                serializedContext: ctx.serialize(),
                aggregateOrderId: '',
                transferRecordId,
            },
            { retries: 3 },
        );
    }

    private async executeSingleTransferById(ctx: RequestContext, transferId: ID): Promise<void> {
        const repo = this.connection.getRepository(ctx, RazorpayRouteTransfer);
        const row = await repo.findOne({ where: { id: transferId } });
        if (!row) {
            return;
        }
        const aggregateOrder = await this.connection.getRepository(ctx, Order).findOne({
            where: { id: row.aggregateOrderId },
            relations: ['channels'],
        });
        if (!aggregateOrder) {
            return;
        }
        await this.executeSingleTransfer(ctx, aggregateOrder, row);
    }

    private async executeSingleTransfer(
        ctx: RequestContext,
        aggregateOrder: Order,
        row: RazorpayRouteTransfer,
    ): Promise<boolean> {
        const repo = this.connection.getRepository(ctx, RazorpayRouteTransfer);
        if (
            row.status === RouteTransferStatus.CREATED ||
            row.status === RouteTransferStatus.PROCESSED ||
            row.razorpayTransferId
        ) {
            return true;
        }

        const linkedInfo = await this.accountService.resolveSellerLinkedAccountForChannel(
            ctx,
            row.sellerChannelId,
        );
        if (!linkedInfo?.linkedAccountId) {
            row.status = RouteTransferStatus.FAILED;
            row.lastError = 'Seller does not have a Razorpay Route linked account.';
            row.attempts += 1;
            await repo.save(row);
            return false;
        }

        if (
            linkedInfo.status !== LinkedAccountStatus.ACTIVATED &&
            linkedInfo.status !== LinkedAccountStatus.CREATED
        ) {
            row.status = RouteTransferStatus.FAILED;
            row.lastError = `Linked account status '${linkedInfo.status}' cannot receive transfers.`;
            row.attempts += 1;
            await repo.save(row);
            return false;
        }

        if (linkedInfo.activatedAt && this.options.linkedAccountCoolingHours > 0) {
            const coolingEnds =
                linkedInfo.activatedAt.getTime() +
                this.options.linkedAccountCoolingHours * 60 * 60 * 1000;
            if (Date.now() < coolingEnds) {
                row.status = RouteTransferStatus.HELD;
                row.lastError = 'Linked account is still inside 24h Route cooling period.';
                await repo.save(row);
                return false;
            }
        }

        if (!row.razorpayPaymentId || row.transferAmountMinorUnits <= 0) {
            row.status = RouteTransferStatus.FAILED;
            row.lastError = 'Missing captured Razorpay payment ID or non-positive transfer amount.';
            await repo.save(row);
            return false;
        }

        row.linkedAccountId = linkedInfo.linkedAccountId;
        row.attempts += 1;

        try {
            const creds = this.accountService.getPlatformCredentials();
            const response = await this.httpClient.createPaymentTransfers(
                creds,
                row.razorpayPaymentId,
                [
                    {
                        account: linkedInfo.linkedAccountId,
                        amount: row.transferAmountMinorUnits,
                        currency: row.currencyCode,
                        on_hold: row.onHold,
                        notes: {
                            aggregateOrderId: String(aggregateOrder.id),
                            aggregateOrderCode: aggregateOrder.code,
                            sellerOrderId: String(row.sellerOrderId),
                        },
                    },
                ],
            );

            const created = response.items?.[0];
            if (!created?.id) {
                throw new Error('Razorpay Route transfer API returned no transfer id.');
            }

            row.razorpayTransferId = created.id;
            row.status =
                created.settlement_status === 'settled'
                    ? RouteTransferStatus.PROCESSED
                    : RouteTransferStatus.CREATED;
            row.lastError = null;
            await repo.save(row);

            await this.recordRouteTransferFee(ctx, row, created.id);
            return true;
        } catch (err) {
            row.status = RouteTransferStatus.FAILED;
            row.lastError = err instanceof Error ? err.message : 'Transfer failed';
            await repo.save(row);
            return false;
        }
    }

    private async markAggregateHeld(
        ctx: RequestContext,
        aggregateOrder: Order,
        sellerOrdersTotalMinorUnits: number,
        nettedFeeMinorUnits: number,
        reasonCode: string,
    ): Promise<void> {
        await this.updateAggregateSettlementStatus(
            ctx,
            aggregateOrder,
            SettlementHoldStatus.HELD,
        );

        this.eventBus.publish(
            new RazorpaySettlementHeldEvent(ctx, {
                eventId: crypto.randomUUID(),
                occurredAt: new Date().toISOString(),
                correlationKey: aggregateOrder.code,
                aggregateOrderId: aggregateOrder.id,
                aggregateOrderCode: aggregateOrder.code,
                channelId: aggregateOrder.channels?.[0]?.id ?? ctx.channelId,
                aggregateTotalMinorUnits: aggregateOrder.totalWithTax,
                sellerOrdersTotalMinorUnits,
                nettedFeeMinorUnits,
                reasonCode,
            }),
        );
    }

    private async updateAggregateSettlementStatus(
        ctx: RequestContext,
        aggregateOrder: Order,
        status: SettlementHoldStatus,
    ): Promise<void> {
        await this.connection.getRepository(ctx, Order).update(
            { id: aggregateOrder.id },
            {
                customFields: {
                    ...(aggregateOrder.customFields ?? {}),
                    razorpaySettlementStatus: status,
                },
            },
        );
    }

    private async resolveRazorpayPaymentIdForAggregate(
        ctx: RequestContext,
        aggregateOrder: Order,
    ): Promise<string | null> {
        const record = await this.connection
            .getRepository(ctx, RazorpayPaymentRecord)
            .findOne({ where: { orderId: aggregateOrder.id } });
        if (record?.razorpayPaymentId) {
            return record.razorpayPaymentId;
        }

        const settledPayment = (aggregateOrder.payments ?? []).find(
            (p: Payment) => p.state === 'Settled' && Boolean(p.transactionId),
        );
        return settledPayment?.transactionId ?? null;
    }

    private async recordPerOrderMarketplaceFee(
        ctx: RequestContext,
        aggregateOrder: Order,
        sellerOrder: Order,
        perOrderFeeMinorUnits: number,
    ): Promise<void> {
        if (perOrderFeeMinorUnits <= 0) {
            return;
        }
        const entryType =
            this.options.feeMode === FeeMode.NETTED
                ? FeeLedgerEntryType.MARKETPLACE_PER_ORDER_NETTED
                : FeeLedgerEntryType.MARKETPLACE_PER_ORDER_SHADOW;

        const repo = this.connection.getRepository(ctx, RazorpayFeeLedgerEntry);
        const existing = await repo.findOne({
            where: {
                aggregateOrderId: aggregateOrder.id,
                sellerOrderId: sellerOrder.id,
                entryType,
            },
        });
        if (existing) {
            return;
        }

        await repo.save(
            new RazorpayFeeLedgerEntry({
                channels: [{ id: ctx.channelId } as never],
                channelId: aggregateOrder.channels?.[0]?.id ?? ctx.channelId,
                aggregateOrderId: aggregateOrder.id,
                sellerOrderId: sellerOrder.id,
                entryType,
                bearer: FeeBearer.SELLER,
                mode: this.options.feeMode,
                amountMinorUnits: perOrderFeeMinorUnits,
                taxMinorUnits: 0,
                currencyCode: sellerOrder.currencyCode.toUpperCase(),
                notes:
                    this.options.feeMode === FeeMode.NETTED
                        ? 'Per-order marketplace fee netted (ADR-014 §3)'
                        : 'Per-order marketplace fee tracked in SHADOW mode (ADR-023 D4)',
            }),
        );
    }

    private async recordRouteTransferFee(
        ctx: RequestContext,
        row: RazorpayRouteTransfer,
        transferId: string,
    ): Promise<void> {
        const repo = this.connection.getRepository(ctx, RazorpayFeeLedgerEntry);
        const existing = await repo.findOne({
            where: {
                aggregateOrderId: row.aggregateOrderId,
                sellerOrderId: row.sellerOrderId,
                entryType: FeeLedgerEntryType.TRANSFER_FEE,
            },
        });
        if (existing) {
            return;
        }

        const baseFee = Math.round(
            (row.transferAmountMinorUnits * this.options.transferFeeBps) / 10_000,
        );
        const tax = Math.round((baseFee * this.options.feeGstBps) / 10_000);

        await repo.save(
            new RazorpayFeeLedgerEntry({
                channels: [{ id: row.channelId } as never],
                channelId: row.channelId,
                aggregateOrderId: row.aggregateOrderId,
                sellerOrderId: row.sellerOrderId,
                entryType: FeeLedgerEntryType.TRANSFER_FEE,
                bearer: FeeBearer.PLATFORM,
                mode: FeeMode.NETTED,
                amountMinorUnits: baseFee,
                taxMinorUnits: tax,
                currencyCode: row.currencyCode,
                razorpayEntityId: transferId,
                notes: 'Platform-borne Route transfer fee (ADR-023 D2)',
            }),
        );
    }

    private async deserializeContext(
        serialized: ReturnType<RequestContext['serialize']>,
    ): Promise<RequestContext> {
        return RequestContext.deserialize(serialized);
    }
}

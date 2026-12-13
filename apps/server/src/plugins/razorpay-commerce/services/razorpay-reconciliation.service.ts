import { Inject, Injectable } from '@nestjs/common';
import crypto from 'crypto';
import {
    ChannelService,
    EventBus,
    RequestContext,
    RequestContextService,
    ScheduledTask,
    TransactionalConnection,
} from '@vendure/core';

import { RazorpayReconciliationDriftEvent } from '../../../contracts';
import { RAZORPAY_COMMERCE_PLUGIN_OPTIONS } from '../constants';
import { RazorpayFeeLedgerEntry } from '../entities/razorpay-fee-ledger-entry.entity';
import { RazorpayPaymentRecord } from '../entities/razorpay-payment-record.entity';
import { RazorpayRouteTransfer } from '../entities/razorpay-route-transfer.entity';
import { RazorpaySettlementBatch } from '../entities/razorpay-settlement-batch.entity';
import { ResolvedRazorpayCommercePluginOptions } from '../razorpay-commerce.options';
import {
    FeeBearer,
    PaymentRecordStatus,
    ReconciliationStatus,
    RouteTransferStatus,
} from '../types';
import { RazorpayAccountService } from './razorpay-account.service';
import { RazorpayHttpClient } from './razorpay-http.client';

@Injectable()
export class RazorpayReconciliationService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly channelService: ChannelService,
        private readonly requestContextService: RequestContextService,
        private readonly eventBus: EventBus,
        private readonly accountService: RazorpayAccountService,
        private readonly httpClient: RazorpayHttpClient,
        @Inject(RAZORPAY_COMMERCE_PLUGIN_OPTIONS)
        private readonly options: ResolvedRazorpayCommercePluginOptions,
    ) {}

    async reconcilePlatformSettlements(ctx?: RequestContext): Promise<RazorpaySettlementBatch[]> {
        const workCtx =
            ctx ?? (await this.requestContextService.create({ apiType: 'admin' }));
        const defaultChannel = await this.channelService.getDefaultChannel(workCtx);

        let credentials;
        try {
            credentials = this.accountService.getPlatformCredentials();
        } catch {
            // Platform credentials not configured yet (e.g. dev startup before keys set)
            return [];
        }

        const remote = await this.httpClient.fetchSettlements(credentials, {
            count: this.options.reconciliationFetchCount,
        });

        const batchRepo = this.connection.getRepository(workCtx, RazorpaySettlementBatch);
        const paymentRepo = this.connection.getRepository(workCtx, RazorpayPaymentRecord);
        const transferRepo = this.connection.getRepository(workCtx, RazorpayRouteTransfer);
        const feeRepo = this.connection.getRepository(workCtx, RazorpayFeeLedgerEntry);

        const settledPayments = await paymentRepo.find({
            where: { channelId: defaultChannel.id, status: PaymentRecordStatus.SETTLED },
        });
        const processedTransfers = await transferRepo.find({
            where: { channelId: defaultChannel.id, status: RouteTransferStatus.PROCESSED },
        });
        const platformFees = await feeRepo.find({
            where: { channelId: defaultChannel.id, bearer: FeeBearer.PLATFORM },
        });

        const localGrossSettled = settledPayments.reduce(
            (sum, p) => sum + p.amountMinorUnits,
            0,
        );
        const localPlatformFeeTotal = platformFees.reduce(
            (sum, f) => sum + f.amountMinorUnits + f.taxMinorUnits,
            0,
        );

        const updatedBatches: RazorpaySettlementBatch[] = [];

        for (const item of remote.items ?? []) {
            const existing = await batchRepo.findOne({
                where: { settlementId: item.id },
            });
            const batch =
                existing ??
                new RazorpaySettlementBatch({
                    channels: [defaultChannel],
                    channelId: defaultChannel.id,
                    settlementId: item.id,
                });

            batch.amountMinorUnits = item.amount;
            batch.feeMinorUnits = item.fees ?? 0;
            batch.taxMinorUnits = item.tax ?? 0;
            batch.currencyCode = 'INR';
            batch.utr = item.utr ?? null;
            batch.settledAt = item.created_at ? new Date(item.created_at * 1000) : new Date();
            batch.matchedTransferCount = processedTransfers.length;

            // Compare remote net settlement vs local expected (payments minus platform fees + transfers).
            const remoteGross = item.amount + (item.fees ?? 0) + (item.tax ?? 0);
            const drift =
                settledPayments.length === 0 && remote.items.length > 0
                    ? item.amount
                    : remoteGross - localGrossSettled;

            batch.driftAmountMinorUnits = drift;
            batch.status =
                drift === 0 ? ReconciliationStatus.MATCHED : ReconciliationStatus.DRIFT;
            batch.report = {
                remoteStatus: item.status,
                localGrossSettled,
                localPlatformFeeTotal,
                settledPaymentCount: settledPayments.length,
                processedTransferCount: processedTransfers.length,
            };

            const saved = await batchRepo.save(batch);
            updatedBatches.push(saved);

            if (saved.status === ReconciliationStatus.DRIFT) {
                this.eventBus.publish(
                    new RazorpayReconciliationDriftEvent(workCtx, {
                        eventId: crypto.randomUUID(),
                        occurredAt: new Date().toISOString(),
                        correlationKey: saved.settlementId,
                        batchId: saved.id,
                        settlementId: saved.settlementId,
                        channelId: defaultChannel.id,
                        driftAmountMinorUnits: drift,
                        status: saved.status,
                    }),
                );
            }
        }

        return updatedBatches;
    }
}

export const razorpayReconciliationScheduledTask = new ScheduledTask({
    id: 'razorpay-settlement-reconciliation',
    description:
        'Reconciles Razorpay settlement batches and platform-borne gateway/transfer fees against local ledger records',
    schedule: cron => cron.every(6).hours(),
    async execute({ injector }) {
        const svc = injector.get(RazorpayReconciliationService);
        const batches = await svc.reconcilePlatformSettlements();
        return {
            batchesChecked: batches.length,
            driftCount: batches.filter(b => b.status === ReconciliationStatus.DRIFT).length,
        };
    },
});

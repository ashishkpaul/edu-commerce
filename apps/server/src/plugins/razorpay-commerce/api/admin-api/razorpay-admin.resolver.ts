import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, RequestContext, TransactionalConnection } from '@vendure/core';

import { RazorpayFeeLedgerEntry } from '../../entities/razorpay-fee-ledger-entry.entity';
import { RazorpayRouteTransfer } from '../../entities/razorpay-route-transfer.entity';
import { RazorpaySettlementBatch } from '../../entities/razorpay-settlement-batch.entity';
import { RazorpayWebhookInbox } from '../../entities/razorpay-webhook-inbox.entity';
import {
    managePlatformRazorpayPermission,
    manageSellerRazorpayPermission,
} from '../../permissions';
import {
    RazorpayAccountService,
    SellerRazorpayAccountView,
} from '../../services/razorpay-account.service';
import { RazorpayReconciliationService } from '../../services/razorpay-reconciliation.service';
import { RazorpayRouteSettlementService } from '../../services/razorpay-route-settlement.service';
import { RazorpayMode, RouteTransferStatus, WebhookInboxStatus } from '../../types';

@Resolver()
export class RazorpayAdminResolver {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly accountService: RazorpayAccountService,
        private readonly routeSettlementService: RazorpayRouteSettlementService,
        private readonly reconciliationService: RazorpayReconciliationService,
    ) {}

    @Allow(manageSellerRazorpayPermission.Permission)
    @Query()
    async myRazorpayMerchantAccounts(
        @Ctx() ctx: RequestContext,
    ): Promise<SellerRazorpayAccountView[]> {
        return this.accountService.getSellerAccountViewsForCurrentChannel(ctx);
    }

    @Allow(manageSellerRazorpayPermission.Permission)
    @Mutation()
    async configureMyRazorpayAccount(
        @Ctx() ctx: RequestContext,
        @Args('input')
        input: {
            mode: RazorpayMode;
            keyId: string;
            keySecret: string;
            webhookSecret?: string | null;
        },
    ): Promise<SellerRazorpayAccountView> {
        return this.accountService.configureSellerAccount(ctx, input);
    }

    @Allow(manageSellerRazorpayPermission.Permission)
    @Mutation()
    async verifyMyRazorpayAccount(
        @Ctx() ctx: RequestContext,
        @Args('mode') mode: RazorpayMode,
    ): Promise<SellerRazorpayAccountView> {
        return this.accountService.verifySellerAccount(ctx, mode);
    }

    @Allow(manageSellerRazorpayPermission.Permission)
    @Mutation()
    async toggleMyRazorpayAccount(
        @Ctx() ctx: RequestContext,
        @Args('mode') mode: RazorpayMode,
        @Args('enabled') enabled: boolean,
    ): Promise<SellerRazorpayAccountView> {
        return this.accountService.toggleSellerAccount(ctx, mode, enabled);
    }

    @Allow(managePlatformRazorpayPermission.Permission)
    @Query()
    async razorpayRouteTransfers(
        @Ctx() ctx: RequestContext,
        @Args('aggregateOrderId') aggregateOrderId?: ID | null,
        @Args('status') status?: RouteTransferStatus | null,
    ): Promise<RazorpayRouteTransfer[]> {
        const where: Record<string, unknown> = {};
        if (aggregateOrderId != null) {
            where.aggregateOrderId = aggregateOrderId;
        }
        if (status != null) {
            where.status = status;
        }
        return this.connection.getRepository(ctx, RazorpayRouteTransfer).find({
            where: where as never,
            order: { createdAt: 'DESC' },
            take: 100,
        });
    }

    @Allow(managePlatformRazorpayPermission.Permission)
    @Query()
    async razorpaySettlementBatches(
        @Ctx() ctx: RequestContext,
    ): Promise<RazorpaySettlementBatch[]> {
        return this.connection.getRepository(ctx, RazorpaySettlementBatch).find({
            order: { settledAt: 'DESC' },
            take: 50,
        });
    }

    @Allow(managePlatformRazorpayPermission.Permission)
    @Query()
    async razorpayFeeLedger(
        @Ctx() ctx: RequestContext,
        @Args('aggregateOrderId') aggregateOrderId?: ID | null,
    ): Promise<RazorpayFeeLedgerEntry[]> {
        const where = aggregateOrderId != null ? { aggregateOrderId } : {};
        return this.connection.getRepository(ctx, RazorpayFeeLedgerEntry).find({
            where,
            order: { createdAt: 'DESC' },
            take: 100,
        });
    }

    @Allow(managePlatformRazorpayPermission.Permission)
    @Query()
    async razorpayWebhookInbox(
        @Ctx() ctx: RequestContext,
        @Args('status') status?: WebhookInboxStatus | null,
    ): Promise<RazorpayWebhookInbox[]> {
        const where = status != null ? { status } : {};
        return this.connection.getRepository(ctx, RazorpayWebhookInbox).find({
            where,
            order: { createdAt: 'DESC' },
            take: 100,
        });
    }

    @Allow(managePlatformRazorpayPermission.Permission)
    @Mutation()
    async registerSellerRazorpayLinkedAccount(
        @Ctx() ctx: RequestContext,
        @Args('input')
        input: {
            sellerChannelId: ID;
            linkedAccountId?: string | null;
            createRemotePayload?: {
                email: string;
                phone: string;
                legalBusinessName: string;
                businessType: string;
            } | null;
        },
    ): Promise<SellerRazorpayAccountView> {
        return this.accountService.registerSellerLinkedAccount(ctx, input);
    }

    @Allow(managePlatformRazorpayPermission.Permission)
    @Mutation()
    async syncSellerRazorpayLinkedAccountStatus(
        @Ctx() ctx: RequestContext,
        @Args('sellerChannelId') sellerChannelId: ID,
    ): Promise<SellerRazorpayAccountView> {
        return this.accountService.syncLinkedAccountStatus(ctx, sellerChannelId);
    }

    @Allow(managePlatformRazorpayPermission.Permission)
    @Mutation()
    async retryRazorpayRouteTransfer(
        @Ctx() ctx: RequestContext,
        @Args('transferId') transferId: ID,
    ): Promise<RazorpayRouteTransfer> {
        return this.routeSettlementService.retryFailedTransfer(ctx, transferId);
    }

    @Allow(managePlatformRazorpayPermission.Permission)
    @Mutation()
    async releaseHeldRazorpaySettlement(
        @Ctx() ctx: RequestContext,
        @Args('aggregateOrderId') aggregateOrderId: ID,
    ): Promise<RazorpayRouteTransfer[]> {
        return this.routeSettlementService.releaseHeldSettlement(ctx, aggregateOrderId);
    }

    @Allow(managePlatformRazorpayPermission.Permission)
    @Mutation()
    async runRazorpayReconciliation(
        @Ctx() ctx: RequestContext,
    ): Promise<RazorpaySettlementBatch[]> {
        return this.reconciliationService.reconcilePlatformSettlements(ctx);
    }
}

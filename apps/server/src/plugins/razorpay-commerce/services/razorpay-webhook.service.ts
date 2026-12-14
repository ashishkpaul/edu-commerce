import {
    BadRequestException,
    Inject,
    Injectable,
    OnModuleInit,
    UnauthorizedException,
} from '@nestjs/common';
import crypto from 'crypto';
import {
    Channel,
    ChannelService,
    DeepPartial,
    EventBus,
    ID,
    JobQueue,
    JobQueueService,
    Logger,
    Order,
    OrderService,
    RequestContext,
    RequestContextService,
    ScheduledTask,
    TransactionalConnection,
} from '@vendure/core';
import { LessThanOrEqual } from 'typeorm';

import { RazorpayInboxExhaustedEvent } from '../../../contracts';
import {
    RAZORPAY_COMMERCE_PLUGIN_OPTIONS,
    RAZORPAY_MARKETPLACE_PAYMENT_HANDLER_CODE,
    RAZORPAY_SELLER_PAYMENT_HANDLER_CODE,
    RAZORPAY_WEBHOOK_INBOX_QUEUE,
} from '../constants';
import { RazorpayPaymentRecord } from '../entities/razorpay-payment-record.entity';
import { RazorpayRefundRecord } from '../entities/razorpay-refund-record.entity';
import { RazorpayRouteTransfer } from '../entities/razorpay-route-transfer.entity';
import { RazorpayWebhookInbox } from '../entities/razorpay-webhook-inbox.entity';
import { ResolvedRazorpayCommercePluginOptions } from '../razorpay-commerce.options';
import {
    RefundRecordStatus,
    RouteTransferStatus,
    WebhookInboxStatus,
} from '../types';
import { CredentialCipherService } from './credential-cipher.service';
import { RazorpayAccountService } from './razorpay-account.service';
import {
    INBOX_RECOVERY_BATCH_SIZE,
    INBOX_RECOVERY_MIN_AGE_SECONDS,
    isInboxRecoverable,
} from './webhook-inbox-recovery';

const loggerCtx = 'RazorpayWebhookService';

export interface WebhookInboxJobData {
    inboxId: ID;
}

@Injectable()
export class RazorpayWebhookService implements OnModuleInit {
    private inboxQueue?: JobQueue<WebhookInboxJobData>;

    constructor(
        private readonly connection: TransactionalConnection,
        private readonly channelService: ChannelService,
        private readonly requestContextService: RequestContextService,
        private readonly orderService: OrderService,
        private readonly jobQueueService: JobQueueService,
        private readonly eventBus: EventBus,
        private readonly cipher: CredentialCipherService,
        private readonly accountService: RazorpayAccountService,
        @Inject(RAZORPAY_COMMERCE_PLUGIN_OPTIONS)
        private readonly options: ResolvedRazorpayCommercePluginOptions,
    ) {}

    async onModuleInit(): Promise<void> {
        this.inboxQueue = await this.jobQueueService.createQueue<WebhookInboxJobData>({
            name: RAZORPAY_WEBHOOK_INBOX_QUEUE,
            process: async job => {
                await this.processInboxRow(job.data.inboxId);
            },
        });
    }

    /**
     * Rule P6 (Persist-Before-Process):
     * - Channel-token routes only for seller accounts.
     * - Verifies HMAC-SHA256 over RAW bytes BEFORE JSON.parse.
     * - Requires X-Razorpay-Event-Id.
     * - Persists Channel-aware RazorpayWebhookInbox row inside DB before enqueuing { inboxId }.
     * - Throws if DB persistence fails so controller returns non-2xx and Razorpay retries.
     */
    async ingestWebhook(params: {
        scope: 'platform' | 'seller';
        channelToken?: string;
        rawBody: Buffer;
        signature?: string;
        eventId?: string;
    }): Promise<{ accepted: boolean; deduplicated: boolean; inboxId: ID }> {
        const eventId = params.eventId?.trim();
        const signature = params.signature?.trim();

        if (!eventId) {
            throw new BadRequestException('Missing required X-Razorpay-Event-Id header.');
        }
        if (!signature) {
            throw new UnauthorizedException('Missing X-Razorpay-Signature header.');
        }
        if (!params.rawBody || params.rawBody.length === 0) {
            throw new BadRequestException('Empty webhook body.');
        }

        const adminCtx = await this.requestContextService.create({ apiType: 'admin' });
        const defaultChannel = await this.channelService.getDefaultChannel(adminCtx);

        let targetChannel: Channel;
        let secret: string | undefined;

        if (params.scope === 'platform') {
            targetChannel = defaultChannel;
            secret = this.accountService.getPlatformWebhookSecret();
        } else {
            const token = params.channelToken?.trim();
            if (!token) {
                throw new BadRequestException('Missing seller channelToken route parameter.');
            }
            const found = await this.connection.rawConnection
                .getRepository(Channel)
                .findOne({ where: { token } });
            if (!found || String(found.id) === String(defaultChannel.id)) {
                throw new UnauthorizedException('Unknown seller webhook channel.');
            }
            targetChannel = found;
            secret = await this.accountService.getSellerWebhookSecretForChannel(
                adminCtx,
                found.id,
            );
        }

        if (!secret) {
            throw new UnauthorizedException('Webhook secret is not configured for target channel.');
        }

        const signatureValid = this.cipher.verifyWebhookSignature(
            params.rawBody,
            signature,
            secret,
        );
        if (!signatureValid) {
            throw new UnauthorizedException('Invalid Razorpay webhook signature.');
        }

        let payload: Record<string, unknown>;
        try {
            payload = JSON.parse(params.rawBody.toString('utf8')) as Record<string, unknown>;
        } catch {
            throw new BadRequestException('Malformed JSON webhook payload.');
        }

        const eventType =
            typeof payload.event === 'string' && payload.event.trim()
                ? payload.event.trim()
                : 'unknown';

        // Deduplicate on globally unique provider eventId BEFORE enqueueing.
        const inboxRepo = this.connection.rawConnection.getRepository(RazorpayWebhookInbox);
        const existing = await inboxRepo.findOne({ where: { eventId } });
        if (existing) {
            // A provider redelivery of a row that is still waiting (its queue entry may have been
            // lost, or we crashed after saving it) must not be swallowed: put it back on the queue.
            // The claim is atomic, so a double enqueue is harmless.
            if (isInboxRecoverable(existing, new Date())) {
                await this.enqueueInbox(existing.id);
            }
            return { accepted: true, deduplicated: true, inboxId: existing.id };
        }

        // Persist BEFORE enqueueing (ADR-019 / P6); DB errors propagate as 5xx so provider retries.
        const saved = await inboxRepo.save(
            new RazorpayWebhookInbox({
                channels: [targetChannel],
                channelId: targetChannel.id,
                channelToken: targetChannel.token,
                scope: params.scope,
                eventId,
                eventType,
                payload: payload as DeepPartial<Record<string, unknown>>,
                signatureVerified: true,
                status: WebhookInboxStatus.PENDING,
                attempts: 0,
                maxAttempts: this.options.webhookMaxAttempts,
            }),
        );

        // The row is durable, so a failed enqueue must not fail the webhook: the recovery task
        // (reconcileInbox) re-enqueues it.
        await this.enqueueInbox(saved.id);

        return { accepted: true, deduplicated: false, inboxId: saved.id };
    }

    /** Puts an inbox row on the queue. Never throws: the row is already durable and recoverable. */
    private async enqueueInbox(inboxId: ID): Promise<boolean> {
        if (!this.inboxQueue) {
            return false;
        }
        try {
            await this.inboxQueue.add({ inboxId }, { retries: 2 });
            return true;
        } catch (err) {
            Logger.error(
                `Could not enqueue webhook inbox ${String(inboxId)}; the recovery task will retry: ${
                    err instanceof Error ? err.message : String(err)
                }`,
                loggerCtx,
            );
            return false;
        }
    }

    /**
     * Task 11.2: recovers inbox rows that no worker will ever pick up on its own.
     *  - PENDING rows past their retry backoff (lost queue entry, crash between save and enqueue,
     *    a handler failure waiting for its retry).
     *  - PROCESSING rows whose lease expired (worker died mid-claim). The next claim retries them,
     *    or marks them EXHAUSTED and emits RazorpayInboxExhaustedEvent when attempts are used up.
     * Bounded per run; rows are re-enqueued oldest first.
     */
    async reconcileInbox(
        now: Date = new Date(),
    ): Promise<{ scanned: number; reenqueued: number; failed: number }> {
        const repo = this.connection.rawConnection.getRepository(RazorpayWebhookInbox);
        const candidates = await repo.find({
            where: [
                { status: WebhookInboxStatus.PENDING },
                {
                    status: WebhookInboxStatus.PROCESSING,
                    leaseExpiresAt: LessThanOrEqual(now),
                },
            ],
            order: { updatedAt: 'ASC' },
            take: INBOX_RECOVERY_BATCH_SIZE,
        });

        let reenqueued = 0;
        let failed = 0;
        for (const row of candidates) {
            if (!isInboxRecoverable(row, now, INBOX_RECOVERY_MIN_AGE_SECONDS)) {
                continue;
            }
            if (await this.enqueueInbox(row.id)) {
                reenqueued++;
            } else {
                failed++;
            }
        }
        return { scanned: candidates.length, reenqueued, failed };
    }

    /**
     * Rules P7 & P8:
     * - Atomically claims pending or lease-expired inbox row.
     * - Stops after maxAttempts and emits RazorpayInboxExhaustedEvent.
     * - Creates RequestContext with string `channelToken` (NOT numeric channelId).
     * - Settles `payment.captured` through Vendure OrderService.addPaymentToOrder (single path).
     * - Ignores non-settlement events without reversing or settling orders.
     */
    async processInboxRow(inboxId: ID): Promise<void> {
        const claimed = await this.claimInboxRow(inboxId);
        if (!claimed) {
            return;
        }

        const ctx = await this.requestContextService.create({
            apiType: 'admin',
            channelOrToken: claimed.channelToken,
        });
        const repo = this.connection.rawConnection.getRepository(RazorpayWebhookInbox);

        if (claimed.attempts > claimed.maxAttempts) {
            await repo.update(
                { id: claimed.id },
                {
                    status: WebhookInboxStatus.EXHAUSTED,
                    leaseExpiresAt: null,
                    lastError: claimed.lastError ?? 'Maximum webhook processing attempts exceeded.',
                },
            );
            this.eventBus.publish(
                new RazorpayInboxExhaustedEvent(ctx, {
                    eventId: crypto.randomUUID(),
                    occurredAt: new Date().toISOString(),
                    correlationKey: claimed.eventId,
                    inboxId: claimed.id,
                    razorpayEventId: claimed.eventId,
                    eventType: claimed.eventType,
                    channelId: claimed.channelId,
                    attempts: claimed.attempts,
                    reasonCode: 'WEBHOOK_MAX_ATTEMPTS_EXCEEDED',
                }),
            );
            return;
        }

        try {
            if (claimed.eventType === 'payment.captured') {
                await this.handlePaymentCapturedEvent(ctx, claimed);
                await repo.update(
                    { id: claimed.id },
                    {
                        status: WebhookInboxStatus.PROCESSED,
                        processedAt: new Date(),
                        leaseExpiresAt: null,
                        lastError: null,
                    },
                );
            } else if (
                claimed.eventType === 'transfer.processed' ||
                claimed.eventType === 'transfer.failed'
            ) {
                await this.handleTransferLifecycleEvent(ctx, claimed);
                await repo.update(
                    { id: claimed.id },
                    {
                        status: WebhookInboxStatus.PROCESSED,
                        processedAt: new Date(),
                        leaseExpiresAt: null,
                        lastError: null,
                    },
                );
            } else if (
                claimed.eventType === 'refund.processed' ||
                claimed.eventType === 'refund.failed'
            ) {
                await this.handleRefundLifecycleEvent(ctx, claimed);
                await repo.update(
                    { id: claimed.id },
                    {
                        status: WebhookInboxStatus.PROCESSED,
                        processedAt: new Date(),
                        leaseExpiresAt: null,
                        lastError: null,
                    },
                );
            } else {
                // P7: Non-settlement events are stored for audit and safely ignored.
                await repo.update(
                    { id: claimed.id },
                    {
                        status: WebhookInboxStatus.IGNORED,
                        processedAt: new Date(),
                        leaseExpiresAt: null,
                    },
                );
            }
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            const exhausted = claimed.attempts >= claimed.maxAttempts;
            await repo.update(
                { id: claimed.id },
                {
                    status: exhausted ? WebhookInboxStatus.EXHAUSTED : WebhookInboxStatus.PENDING,
                    leaseExpiresAt: null,
                    lastError: errorMessage,
                },
            );

            if (exhausted) {
                this.eventBus.publish(
                    new RazorpayInboxExhaustedEvent(ctx, {
                        eventId: crypto.randomUUID(),
                        occurredAt: new Date().toISOString(),
                        correlationKey: claimed.eventId,
                        inboxId: claimed.id,
                        razorpayEventId: claimed.eventId,
                        eventType: claimed.eventType,
                        channelId: claimed.channelId,
                        attempts: claimed.attempts,
                        reasonCode: 'WEBHOOK_MAX_ATTEMPTS_EXCEEDED',
                    }),
                );
            } else {
                // The row stays PENDING and is re-enqueued by reconcileInbox once its backoff
                // (see inboxRetryDelaySeconds) has elapsed. Re-enqueuing here would burn every
                // attempt within seconds on a transient fault.
                Logger.warn(
                    `Deferred retry for webhook inbox ${String(claimed.id)} (${claimed.eventType}): ${errorMessage}`,
                    loggerCtx,
                );
            }
        }
    }

    private async claimInboxRow(inboxId: ID): Promise<RazorpayWebhookInbox | null> {
        const repo = this.connection.rawConnection.getRepository(RazorpayWebhookInbox);
        const now = new Date();
        const leaseUntil = new Date(now.getTime() + this.options.webhookLeaseSeconds * 1000);

        const updateResult = await repo
            .createQueryBuilder()
            .update(RazorpayWebhookInbox)
            .set({
                status: WebhookInboxStatus.PROCESSING,
                leaseExpiresAt: leaseUntil,
                attempts: () => 'attempts + 1',
            })
            .where('id = :inboxId', { inboxId })
            .andWhere(
                // Column names are quoted: PostgreSQL folds unquoted identifiers to lower case, so the
            // camelCase column "leaseExpiresAt" would not be found.
            '(status = :pending OR (status = :processing AND "leaseExpiresAt" IS NOT NULL AND "leaseExpiresAt" <= :now))',
                {
                    pending: WebhookInboxStatus.PENDING,
                    processing: WebhookInboxStatus.PROCESSING,
                    now,
                },
            )
            .execute();

        if (!updateResult.affected) {
            return null;
        }

        return repo.findOne({ where: { id: inboxId } });
    }

    private async handlePaymentCapturedEvent(
        ctx: RequestContext,
        inbox: RazorpayWebhookInbox,
    ): Promise<void> {
        const paymentEntity = (
            inbox.payload as {
                payload?: {
                    payment?: {
                        entity?: {
                            id?: string;
                            order_id?: string;
                            notes?: Record<string, string>;
                        };
                    };
                };
            }
        )?.payload?.payment?.entity;

        const razorpayPaymentId = paymentEntity?.id;
        const razorpayOrderId = paymentEntity?.order_id;
        if (!razorpayPaymentId || !razorpayOrderId) {
            throw new Error('Webhook payment.captured payload lacks payment.id or payment.order_id');
        }

        const record = await this.connection
            .getRepository(ctx, RazorpayPaymentRecord)
            .findOne({ where: { razorpayOrderId } });

        const orderCode = record?.orderCode ?? paymentEntity?.notes?.vendureOrderCode;
        if (!orderCode) {
            throw new Error(`No Vendure order mapping found for razorpayOrderId ${razorpayOrderId}`);
        }

        const order = await this.connection.getRepository(ctx, Order).findOne({
            where: { code: orderCode },
            relations: ['payments'],
        });
        if (!order) {
            throw new Error(`Vendure Order ${orderCode} not found in channel ${inbox.channelToken}`);
        }

        const alreadySettled = (order.payments ?? []).some(
            p => p.state === 'Settled' && p.transactionId === razorpayPaymentId,
        );
        if (alreadySettled) {
            return;
        }

        const methodCode =
            inbox.scope === 'platform'
                ? RAZORPAY_MARKETPLACE_PAYMENT_HANDLER_CODE
                : RAZORPAY_SELLER_PAYMENT_HANDLER_CODE;

        // P7: Route webhook settlement back through Vendure OrderService.addPaymentToOrder
        // so the exact same PaymentMethodHandler & truth-check code executes.
        const result = await this.orderService.addPaymentToOrder(ctx, order.id, {
            method: methodCode,
            metadata: {
                razorpayOrderId,
                razorpayPaymentId,
                fromWebhook: true,
            },
        });

        if (!(result instanceof Order)) {
            throw new Error(
                `addPaymentToOrder declined or errored for ${order.code}: ${result.message}`,
            );
        }
    }

    private async handleTransferLifecycleEvent(
        ctx: RequestContext,
        inbox: RazorpayWebhookInbox,
    ): Promise<void> {
        const transferEntity = (
            inbox.payload as {
                payload?: { transfer?: { entity?: { id?: string } } };
            }
        )?.payload?.transfer?.entity;
        if (!transferEntity?.id) {
            return;
        }

        const repo = this.connection.getRepository(ctx, RazorpayRouteTransfer);
        const existing = await repo.findOne({ where: { razorpayTransferId: transferEntity.id } });
        if (!existing) {
            return;
        }
        if (inbox.eventType === 'transfer.processed') {
            existing.status = RouteTransferStatus.PROCESSED;
            existing.processedAt = new Date();
            existing.lastError = null;
        } else if (inbox.eventType === 'transfer.failed') {
            existing.status = RouteTransferStatus.FAILED;
            existing.lastError = 'Marked failed by Razorpay transfer.failed webhook';
        }
        await repo.save(existing);
    }

    private async handleRefundLifecycleEvent(
        ctx: RequestContext,
        inbox: RazorpayWebhookInbox,
    ): Promise<void> {
        const refundEntity = (
            inbox.payload as {
                payload?: { refund?: { entity?: { id?: string } } };
            }
        )?.payload?.refund?.entity;
        if (!refundEntity?.id) {
            return;
        }

        const repo = this.connection.getRepository(ctx, RazorpayRefundRecord);
        const existing = await repo.findOne({ where: { razorpayRefundId: refundEntity.id } });
        if (!existing) {
            return;
        }
        if (inbox.eventType === 'refund.processed') {
            existing.status = RefundRecordStatus.SETTLED;
            existing.lastError = null;
        } else if (inbox.eventType === 'refund.failed') {
            existing.status = RefundRecordStatus.REFUND_FAILED;
            existing.lastError = 'Marked failed by Razorpay refund.failed webhook';
        }
        await repo.save(existing);
    }
}

export const razorpayInboxRecoveryScheduledTask = new ScheduledTask({
    id: 'razorpay-webhook-inbox-recovery',
    description:
        'Re-enqueues Razorpay webhook inbox rows stranded by a lost queue entry, a crash, or an expired processing lease',
    schedule: cron => cron.every(1).minutes(),
    timeout: 60_000,
    preventOverlap: true,
    async execute({ injector }) {
        return injector.get(RazorpayWebhookService).reconcileInbox();
    },
});

import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import {
    ID,
    JobQueue,
    JobQueueService,
    Logger,
    RequestContext,
    Seller,
    TransactionalConnection,
} from '@vendure/core';

import {
    SELLER_ENQUIRY_NOTIFICATION_QUEUE,
    SELLER_MARKETPLACE_PLUGIN_OPTIONS,
} from '../constants';
import { ServiceEnquiry } from '../entities/service-enquiry.entity';
import { ResolvedSellerMarketplacePluginOptions } from '../seller-marketplace.options';

const loggerCtx = 'EnquiryNotificationService';

export type EnquiryNotificationJobData =
    | {
          kind: 'ENQUIRY_CREATED';
          enquiryId: ID;
          channelId: ID;
      }
    | {
          kind: 'COMPLETION_CONFIRMATION';
          enquiryId: ID;
          channelId: ID;
          confirmationToken: string;
          expiresAtIso: string;
      };

@Injectable()
export class EnquiryNotificationService implements OnModuleInit {
    private queue?: JobQueue<EnquiryNotificationJobData>;

    constructor(
        private readonly jobQueueService: JobQueueService,
        private readonly connection: TransactionalConnection,
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options: ResolvedSellerMarketplacePluginOptions,
    ) {}

    async onModuleInit(): Promise<void> {
        this.queue = await this.jobQueueService.createQueue<EnquiryNotificationJobData>({
            name: SELLER_ENQUIRY_NOTIFICATION_QUEUE,
            process: async job => {
                await this.processNotificationJob(job.data);
            },
        });
    }

    async enqueueEnquiryCreated(
        ctx: RequestContext,
        enquiryId: ID,
        channelId: ID,
    ): Promise<void> {
        if (!this.queue) {
            await this.processNotificationJob({
                kind: 'ENQUIRY_CREATED',
                enquiryId,
                channelId,
            });
            return;
        }
        await this.queue.add(
            {
                kind: 'ENQUIRY_CREATED',
                enquiryId,
                channelId,
            },
            { ctx, retries: 3 },
        );
    }

    async enqueueCompletionConfirmation(
        ctx: RequestContext,
        enquiryId: ID,
        channelId: ID,
        confirmationToken: string,
        expiresAt: Date,
    ): Promise<void> {
        const data: EnquiryNotificationJobData = {
            kind: 'COMPLETION_CONFIRMATION',
            enquiryId,
            channelId,
            confirmationToken,
            expiresAtIso: expiresAt.toISOString(),
        };

        if (!this.queue) {
            await this.processNotificationJob(data);
            return;
        }
        await this.queue.add(data, { ctx, retries: 3 });
    }

    private async processNotificationJob(data: EnquiryNotificationJobData): Promise<void> {
        const enquiry = await this.connection.rawConnection
            .getRepository(ServiceEnquiry)
            .findOne({ where: { id: data.enquiryId } });
        if (!enquiry) {
            return;
        }

        const seller = await this.connection.rawConnection
            .getRepository(Seller)
            .findOne({ where: { id: enquiry.sellerId } });

        if (data.kind === 'ENQUIRY_CREATED') {
            const sellerEmail = seller?.customFields?.contactEmail?.trim();

            if (!sellerEmail) {
                Logger.verbose(
                    `No contact email for sellerId=${String(enquiry.sellerId)}; skipping enquiry notification for enquiryId=${String(enquiry.id)}`,
                    loggerCtx,
                );
                return;
            }

            // Mark the notification as sent. The actual email is delivered by the
            // NewServiceEnquiryHandler listening for ServiceEnquiryCreatedEvent via EventBus.
            await this.connection.rawConnection
                .getRepository(ServiceEnquiry)
                .update({ id: enquiry.id }, { notificationSentAt: new Date() });

            Logger.verbose(
                `Marked enquiry notification sent for enquiryId=${String(enquiry.id)} channelId=${String(enquiry.channelId)}`,
                loggerCtx,
            );
            return;
        }

        if (data.kind === 'COMPLETION_CONFIRMATION') {
            Logger.verbose(
                `Completion confirmation job for enquiryId=${String(enquiry.id)} (email handled by NewServiceEnquiryHandler)`,
                loggerCtx,
            );
        }
    }
}

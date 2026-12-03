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
            const dispatched =
                Boolean(sellerEmail) && Boolean(this.options.notificationDispatcher);
            if (dispatched) {
                await this.options.notificationDispatcher!({
                    type: 'ENQUIRY_CREATED',
                    recipient: sellerEmail!,
                    enquiryCode: enquiry.code,
                    sellerName: seller?.name,
                    subject: `New service enquiry ${enquiry.code}`,
                });
                // Only mark the notification sent once it has actually been dispatched.
                await this.connection.rawConnection
                    .getRepository(ServiceEnquiry)
                    .update({ id: enquiry.id }, { notificationSentAt: new Date() });
            }

            Logger.verbose(
                `Dispatched seller notification for enquiryId=${String(enquiry.id)} channelId=${String(enquiry.channelId)} dispatched=${dispatched}`,
                loggerCtx,
            );
            return;
        }

        if (data.kind === 'COMPLETION_CONFIRMATION') {
            if (this.options.notificationDispatcher) {
                await this.options.notificationDispatcher({
                    type: 'COMPLETION_CONFIRMATION',
                    recipient: enquiry.buyerEmail,
                    enquiryCode: enquiry.code,
                    sellerName: seller?.name,
                    tokenOrOtp: data.confirmationToken,
                    expiresAt: new Date(data.expiresAtIso),
                    subject: `Confirm service completion for enquiry ${enquiry.code}`,
                });
            }

            Logger.verbose(
                `Dispatched completion confirmation notice for enquiryId=${String(enquiry.id)}`,
                loggerCtx,
            );
        }
    }
}

import { Inject, Injectable } from '@nestjs/common';
import {
    AdministratorService,
    ForbiddenError,
    ID,
    RequestContext,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';

import { ServiceEnquiryStatus } from '../catalogue/service-classification';
import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../constants';
import { ServiceEnquiry } from '../entities/service-enquiry.entity';
import { ServiceEnquiryAudit } from '../entities/service-enquiry-audit.entity';
import { ContactTokenService } from '../onboarding/contact-token.service';
import { ResolvedSellerMarketplacePluginOptions } from '../seller-marketplace.options';
import { ServiceEnquiryEventsPublisher } from '../subscribers/service-enquiry-events.publisher';
import { EnquiryNotificationService } from './enquiry-notification.service';
import { ServiceEnquiryService } from './service-enquiry.service';
import { ServiceEnquiryStateMachine } from './service-enquiry-state-machine';

export interface ReportPostpaidCompletionInput {
    enquiryId: ID;
    completionSummary?: string | null;
}

@Injectable()
export class CompletionReportService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly administratorService: AdministratorService,
        private readonly serviceEnquiryService: ServiceEnquiryService,
        private readonly stateMachine: ServiceEnquiryStateMachine,
        private readonly contactTokenService: ContactTokenService,
        private readonly notificationService: EnquiryNotificationService,
        private readonly eventsPublisher: ServiceEnquiryEventsPublisher,
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options: ResolvedSellerMarketplacePluginOptions,
    ) {}

    async reportCompletion(
        ctx: RequestContext,
        input: ReportPostpaidCompletionInput,
    ): Promise<ServiceEnquiry> {
        if (!this.options.enablePostpaidCompletionWorkflow) {
            throw new ForbiddenError();
        }

        const rawToken = this.contactTokenService.generateOpaqueToken(32);
        const tokenHash = this.contactTokenService.hashToken(rawToken);
        const now = new Date();
        const expiresAt = new Date(
            now.getTime() + this.options.buyerConfirmationTtlDays * 24 * 60 * 60_000,
        );

        const updatedEnquiry = await this.connection.withTransaction(ctx, async txCtx => {
            const enquiry = await this.serviceEnquiryService.findOneForChannel(
                txCtx,
                input.enquiryId,
            );
            const previousStatus = enquiry.status;
            this.stateMachine.assertTransition(
                previousStatus,
                ServiceEnquiryStatus.COMPLETION_REPORTED,
            );

            if (!enquiry.buyerEmail?.trim()) {
                throw new UserInputError(
                    'Cannot issue buyer confirmation link because buyerEmail is missing.',
                );
            }

            const actorAdmin = await this.administratorService.resolveActorAdministrator(txCtx);
            const summary = input.completionSummary?.trim() || null;

            await this.connection.getRepository(txCtx, ServiceEnquiry).update(
                { id: enquiry.id, channelId: enquiry.channelId },
                {
                    status: ServiceEnquiryStatus.COMPLETION_REPORTED,
                    completionReportedAt: now,
                    completionReportedByAdministratorId: actorAdmin?.id ?? null,
                    completionSummary: summary,
                    buyerConfirmationTokenHash: tokenHash,
                    buyerConfirmationExpiresAt: expiresAt,
                },
            );

            Object.assign(enquiry, {
                status: ServiceEnquiryStatus.COMPLETION_REPORTED,
                completionReportedAt: now,
                completionReportedByAdministratorId: actorAdmin?.id ?? null,
                completionSummary: summary,
                buyerConfirmationTokenHash: tokenHash,
                buyerConfirmationExpiresAt: expiresAt,
            });

            await this.connection.getRepository(txCtx, ServiceEnquiryAudit).save(
                new ServiceEnquiryAudit({
                    enquiryId: enquiry.id,
                    channelId: enquiry.channelId,
                    actorType: 'SELLER_ADMIN',
                    actorId: actorAdmin?.id ?? null,
                    previousStatus,
                    newStatus: ServiceEnquiryStatus.COMPLETION_REPORTED,
                    note: summary ?? 'Seller reported postpaid service completion',
                    metadata: {
                        expiresAt: expiresAt.toISOString(),
                    },
                }),
            );

            return enquiry;
        });

        await this.notificationService.enqueueCompletionConfirmation(
            ctx,
            updatedEnquiry.id,
            updatedEnquiry.channelId,
            rawToken,
            expiresAt,
        );
        this.eventsPublisher.publishCompletionReported(ctx, updatedEnquiry);

        return updatedEnquiry;
    }
}

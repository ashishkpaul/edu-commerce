import { Inject, Injectable } from '@nestjs/common';
import {
    AdministratorService,
    ChannelService,
    EntityNotFoundError,
    ForbiddenError,
    ID,
    ListQueryBuilder,
    ListQueryOptions,
    PaginatedList,
    RequestContext,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';
import { IsNull, LessThanOrEqual, Not } from 'typeorm';

import { ServiceEnquiryStatus } from '../catalogue/service-classification';
import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../constants';
import { ServiceEnquiry } from '../entities/service-enquiry.entity';
import { ServiceEnquiryAudit } from '../entities/service-enquiry-audit.entity';
import { ResolvedSellerMarketplacePluginOptions } from '../seller-marketplace.options';
import { ServiceEnquiryEventsPublisher } from '../subscribers/service-enquiry-events.publisher';
import { ServiceEnquiryStateMachine } from './service-enquiry-state-machine';

export interface ResolvePostpaidDisputeInput {
    enquiryId: ID;
    approveReviewEligibility: boolean;
    resolutionNotes: string;
}

@Injectable()
export class PostpaidDisputeService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly listQueryBuilder: ListQueryBuilder,
        private readonly administratorService: AdministratorService,
        private readonly channelService: ChannelService,
        private readonly stateMachine: ServiceEnquiryStateMachine,
        private readonly eventsPublisher: ServiceEnquiryEventsPublisher,
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options: ResolvedSellerMarketplacePluginOptions,
    ) {}

    async listDisputedEnquiries(
        ctx: RequestContext,
        options?: ListQueryOptions<ServiceEnquiry>,
    ): Promise<PaginatedList<ServiceEnquiry>> {
        // Global portal dispute view: returns disputes across all seller Channels.
        // The channelId is visible in each result so portal operations can identify
        // the owning seller Channel. Seller-channel-scoped access is handled by
        // ServiceEnquiryService.findEnquiriesForChannel / findOneForChannel.
        const qb = this.listQueryBuilder.build(ServiceEnquiry, options, {
            ctx,
        });
        qb.andWhere('serviceenquiry.status IN (:...disputeStatuses)', {
            disputeStatuses: [
                ServiceEnquiryStatus.BUYER_DISPUTED,
                ServiceEnquiryStatus.UNDER_REVIEW,
            ],
        });

        const [items, totalItems] = await qb.getManyAndCount();
        return { items, totalItems };
    }

    async resolveDispute(
        ctx: RequestContext,
        input: ResolvePostpaidDisputeInput,
    ): Promise<ServiceEnquiry> {
        if (!this.options.enablePostpaidCompletionWorkflow) {
            throw new ForbiddenError();
        }

        const notes = input.resolutionNotes.trim();
        if (!notes) {
            throw new UserInputError('Dispute resolution notes are required.');
        }

        const targetStatus = input.approveReviewEligibility
            ? ServiceEnquiryStatus.REVIEW_ELIGIBLE
            : ServiceEnquiryStatus.CLOSED;

        const resolved = await this.connection.withTransaction(ctx, async txCtx => {
            const enquiry = await this.connection.getRepository(txCtx, ServiceEnquiry).findOne({
                where: { id: input.enquiryId },
            });
            if (!enquiry) {
                throw new EntityNotFoundError('ServiceEnquiry', input.enquiryId);
            }

            if (
                enquiry.status !== ServiceEnquiryStatus.UNDER_REVIEW &&
                enquiry.status !== ServiceEnquiryStatus.BUYER_DISPUTED
            ) {
                throw new UserInputError(
                    `Enquiry ${enquiry.code} is not in a disputed state awaiting portal review.`,
                );
            }

            this.stateMachine.assertTransition(enquiry.status, targetStatus);

            const actorAdmin = await this.administratorService.resolveActorAdministrator(txCtx);
            const now = new Date();

            const patch: Partial<ServiceEnquiry> = {
                status: targetStatus,
                disputeResolvedAt: now,
                disputeResolvedByAdministratorId: actorAdmin?.id ?? null,
                disputeResolutionNotes: notes,
                buyerConfirmationTokenHash: null,
                ...(input.approveReviewEligibility
                    ? { reviewEligibilityCreatedAt: now }
                    : { closedAt: now }),
            };

            await this.connection
                .getRepository(txCtx, ServiceEnquiry)
                .update({ id: enquiry.id }, patch);

            await this.connection.getRepository(txCtx, ServiceEnquiryAudit).save(
                new ServiceEnquiryAudit({
                    enquiryId: enquiry.id,
                    channelId: enquiry.channelId,
                    actorType: 'PORTAL_ADMIN',
                    actorId: actorAdmin?.id ?? null,
                    previousStatus: enquiry.status,
                    newStatus: targetStatus,
                    note: notes,
                    metadata: {
                        approveReviewEligibility: input.approveReviewEligibility,
                    },
                }),
            );

            Object.assign(enquiry, patch);
            return enquiry;
        });

        if (input.approveReviewEligibility) {
            this.eventsPublisher.publishBuyerConfirmed(ctx, resolved);
        }

        return resolved;
    }

    async expireStaleConfirmationTokens(olderThan = new Date()): Promise<number> {
        const expired = await this.connection.rawConnection
            .getRepository(ServiceEnquiry)
            .find({
                where: {
                    status: ServiceEnquiryStatus.COMPLETION_REPORTED,
                    buyerConfirmationTokenHash: Not(IsNull()),
                    buyerConfirmationExpiresAt: LessThanOrEqual(olderThan),
                },
            });

        let count = 0;
        for (const enquiry of expired) {
            await this.connection.withTransaction(async txCtx => {
                // Conditional update: only close if still COMPLETION_REPORTED with an
                // unexpired confirmation token. Prevents overwriting a buyer
                // confirmation that completed between the read and the update.
                const result = await this.connection
                    .getRepository(txCtx, ServiceEnquiry)
                    .update(
                        {
                            id: enquiry.id,
                            status: ServiceEnquiryStatus.COMPLETION_REPORTED,
                            buyerConfirmationTokenHash: Not(IsNull()),
                            buyerConfirmationExpiresAt: LessThanOrEqual(olderThan),
                        },
                        {
                            buyerConfirmationTokenHash: null,
                            status: ServiceEnquiryStatus.CLOSED,
                            closedAt: olderThan,
                        },
                    );

                if (!result.affected) {
                    // Another transaction already changed this enquiry.
                    return;
                }

                await this.connection
                    .getRepository(txCtx, ServiceEnquiryAudit)
                    .save(
                        new ServiceEnquiryAudit({
                            enquiryId: enquiry.id,
                            channelId: enquiry.channelId,
                            actorType: 'SYSTEM',
                            actorId: null,
                            previousStatus: ServiceEnquiryStatus.COMPLETION_REPORTED,
                            newStatus: ServiceEnquiryStatus.CLOSED,
                            note: 'Buyer confirmation token expired; enquiry closed automatically',
                        }),
                    );
                count += 1;
            });
        }
        return count;
    }
}

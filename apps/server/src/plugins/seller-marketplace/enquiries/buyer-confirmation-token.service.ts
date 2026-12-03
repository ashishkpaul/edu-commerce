import { Inject, Injectable } from '@nestjs/common';
import {
    Administrator,
    Customer,
    ForbiddenError,
    Product,
    RequestContext,
    Seller,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';

import {
    POSTPAID_REVIEW_DISCLOSURE_LABEL,
    ServiceEnquiryStatus,
} from '../catalogue/service-classification';
import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../constants';
import { ServiceEnquiry } from '../entities/service-enquiry.entity';
import { ServiceEnquiryAudit } from '../entities/service-enquiry-audit.entity';
import { ContactTokenService } from '../onboarding/contact-token.service';
import { ResolvedSellerMarketplacePluginOptions } from '../seller-marketplace.options';
import { ServiceEnquiryEventsPublisher } from '../subscribers/service-enquiry-events.publisher';
import { ServiceEnquiryStateMachine } from './service-enquiry-state-machine';

export interface PostpaidConfirmationPreview {
    enquiryCode: string;
    sellerName: string;
    serviceTitle: string;
    completionReportedAt: Date | null;
    completionSummary: string | null;
    expiresAt: Date | null;
    disclosureLabel: string;
}

@Injectable()
export class BuyerConfirmationTokenService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly contactTokenService: ContactTokenService,
        private readonly stateMachine: ServiceEnquiryStateMachine,
        private readonly eventsPublisher: ServiceEnquiryEventsPublisher,
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options: ResolvedSellerMarketplacePluginOptions,
    ) {}

    async inspectConfirmationToken(
        ctx: RequestContext,
        rawToken: string,
    ): Promise<PostpaidConfirmationPreview> {
        if (!this.options.enablePostpaidCompletionWorkflow) {
            throw new ForbiddenError();
        }

        const enquiry = await this.findEnquiryByValidToken(ctx, rawToken);
        const [seller, product] = await Promise.all([
            this.connection.getRepository(ctx, Seller).findOne({
                where: { id: enquiry.sellerId },
            }),
            this.connection.getRepository(ctx, Product).findOne({
                where: { id: enquiry.productId },
                relations: { translations: true },
            }),
        ]);

        const serviceTitle =
            product?.translations?.[0]?.name ?? `Service #${String(enquiry.productId)}`;

        return {
            enquiryCode: enquiry.code,
            sellerName: seller?.name ?? 'Marketplace Seller',
            serviceTitle,
            completionReportedAt: enquiry.completionReportedAt,
            completionSummary: enquiry.completionSummary,
            expiresAt: enquiry.buyerConfirmationExpiresAt,
            disclosureLabel: POSTPAID_REVIEW_DISCLOSURE_LABEL,
        };
    }

    async confirmCompletion(ctx: RequestContext, rawToken: string): Promise<ServiceEnquiry> {
        if (!this.options.enablePostpaidCompletionWorkflow) {
            throw new ForbiddenError();
        }

        const confirmed = await this.connection.withTransaction(ctx, async txCtx => {
            const enquiry = await this.findEnquiryByValidToken(txCtx, rawToken);
            await this.assertNotSellerSelfConfirmation(txCtx, enquiry);

            this.stateMachine.assertTransition(
                enquiry.status,
                ServiceEnquiryStatus.BUYER_CONFIRMED,
            );

            const tokenHash = this.contactTokenService.hashToken(rawToken.trim());
            const now = new Date();

            // Atomic single-use claim guarded on matching hash and COMPLETION_REPORTED status.
            const claimResult = await this.connection
                .getRepository(txCtx, ServiceEnquiry)
                .update(
                    {
                        id: enquiry.id,
                        status: ServiceEnquiryStatus.COMPLETION_REPORTED,
                        buyerConfirmationTokenHash: tokenHash,
                    },
                    {
                        status: ServiceEnquiryStatus.REVIEW_ELIGIBLE,
                        buyerConfirmationTokenHash: null,
                        buyerConfirmedAt: now,
                        reviewEligibilityCreatedAt: now,
                    },
                );

            if (!claimResult.affected) {
                throw new UserInputError(
                    'Completion confirmation token has already been used or invalidated.',
                );
            }

            await this.connection.getRepository(txCtx, ServiceEnquiryAudit).save([
                new ServiceEnquiryAudit({
                    enquiryId: enquiry.id,
                    channelId: enquiry.channelId,
                    actorType: 'BUYER',
                    actorId: enquiry.buyerCustomerId ?? null,
                    previousStatus: ServiceEnquiryStatus.COMPLETION_REPORTED,
                    newStatus: ServiceEnquiryStatus.BUYER_CONFIRMED,
                    note: 'Buyer confirmed postpaid service completion',
                }),
                new ServiceEnquiryAudit({
                    enquiryId: enquiry.id,
                    channelId: enquiry.channelId,
                    actorType: 'SYSTEM',
                    actorId: null,
                    previousStatus: ServiceEnquiryStatus.BUYER_CONFIRMED,
                    newStatus: ServiceEnquiryStatus.REVIEW_ELIGIBLE,
                    note: 'Postpaid review eligibility unlocked (buyer-confirmed)',
                }),
            ]);

            Object.assign(enquiry, {
                status: ServiceEnquiryStatus.REVIEW_ELIGIBLE,
                buyerConfirmationTokenHash: null,
                buyerConfirmedAt: now,
                reviewEligibilityCreatedAt: now,
            });

            return enquiry;
        });

        this.eventsPublisher.publishBuyerConfirmed(ctx, confirmed);
        return confirmed;
    }

    async disputeCompletion(
        ctx: RequestContext,
        rawToken: string,
        category: string,
        reason: string,
    ): Promise<ServiceEnquiry> {
        if (!this.options.enablePostpaidCompletionWorkflow) {
            throw new ForbiddenError();
        }

        const normalizedCategory = category.trim();
        const normalizedReason = reason.trim();
        if (!normalizedCategory || !normalizedReason) {
            throw new UserInputError('Dispute category and reason are required.');
        }

        const disputed = await this.connection.withTransaction(ctx, async txCtx => {
            const enquiry = await this.findEnquiryByValidToken(txCtx, rawToken);
            await this.assertNotSellerSelfConfirmation(txCtx, enquiry);

            this.stateMachine.assertTransition(
                enquiry.status,
                ServiceEnquiryStatus.BUYER_DISPUTED,
            );

            const tokenHash = this.contactTokenService.hashToken(rawToken.trim());
            const now = new Date();

            const claimResult = await this.connection
                .getRepository(txCtx, ServiceEnquiry)
                .update(
                    {
                        id: enquiry.id,
                        status: ServiceEnquiryStatus.COMPLETION_REPORTED,
                        buyerConfirmationTokenHash: tokenHash,
                    },
                    {
                        status: ServiceEnquiryStatus.UNDER_REVIEW,
                        buyerConfirmationTokenHash: null,
                        buyerDisputedAt: now,
                        disputeCategory: normalizedCategory,
                        disputeReason: normalizedReason,
                    },
                );

            if (!claimResult.affected) {
                throw new UserInputError(
                    'Completion confirmation token has already been used or invalidated.',
                );
            }

            await this.connection.getRepository(txCtx, ServiceEnquiryAudit).save([
                new ServiceEnquiryAudit({
                    enquiryId: enquiry.id,
                    channelId: enquiry.channelId,
                    actorType: 'BUYER',
                    actorId: enquiry.buyerCustomerId ?? null,
                    previousStatus: ServiceEnquiryStatus.COMPLETION_REPORTED,
                    newStatus: ServiceEnquiryStatus.BUYER_DISPUTED,
                    note: `${normalizedCategory}: ${normalizedReason}`,
                }),
                new ServiceEnquiryAudit({
                    enquiryId: enquiry.id,
                    channelId: enquiry.channelId,
                    actorType: 'SYSTEM',
                    actorId: null,
                    previousStatus: ServiceEnquiryStatus.BUYER_DISPUTED,
                    newStatus: ServiceEnquiryStatus.UNDER_REVIEW,
                    note: 'Disputed completion escalated to portal operations review',
                }),
            ]);

            Object.assign(enquiry, {
                status: ServiceEnquiryStatus.UNDER_REVIEW,
                buyerConfirmationTokenHash: null,
                buyerDisputedAt: now,
                disputeCategory: normalizedCategory,
                disputeReason: normalizedReason,
            });

            return enquiry;
        });

        this.eventsPublisher.publishBuyerDisputed(ctx, disputed);
        return disputed;
    }

    private async findEnquiryByValidToken(
        ctx: RequestContext,
        rawToken: string,
    ): Promise<ServiceEnquiry> {
        const trimmed = rawToken.trim();
        if (!trimmed) {
            throw new UserInputError('Completion confirmation token is invalid or has expired.');
        }

        const candidateHash = this.contactTokenService.hashToken(trimmed);
        const enquiry = await this.connection.getRepository(ctx, ServiceEnquiry).findOne({
            where: { buyerConfirmationTokenHash: candidateHash },
        });

        if (
            !enquiry ||
            !enquiry.buyerConfirmationTokenHash ||
            !this.contactTokenService.constantTimeHashEquals(
                enquiry.buyerConfirmationTokenHash,
                candidateHash,
            )
        ) {
            throw new UserInputError('Completion confirmation token is invalid or has expired.');
        }

        if (enquiry.status !== ServiceEnquiryStatus.COMPLETION_REPORTED) {
            throw new UserInputError('This service completion is no longer awaiting confirmation.');
        }

        if (
            !enquiry.buyerConfirmationExpiresAt ||
            enquiry.buyerConfirmationExpiresAt.getTime() <= Date.now()
        ) {
            throw new UserInputError('Completion confirmation token has expired.');
        }

        return enquiry;
    }

    private async assertNotSellerSelfConfirmation(
        ctx: RequestContext,
        enquiry: ServiceEnquiry,
    ): Promise<void> {
        if (!ctx.activeUserId) {
            return;
        }

        const activeAdmin = await this.connection.getRepository(ctx, Administrator).findOne({
            where: { user: { id: ctx.activeUserId } },
            relations: { user: { roles: { channels: true } } },
        });

        if (activeAdmin) {
            const belongsToSellerChannel = (activeAdmin.user?.roles ?? []).some(role =>
                (role.channels ?? []).some(ch => String(ch.id) === String(enquiry.channelId)),
            );
            if (belongsToSellerChannel) {
                throw new ForbiddenError();
            }
        }

        if (enquiry.buyerCustomerId != null) {
            const activeCustomer = await this.connection.getRepository(ctx, Customer).findOne({
                where: { user: { id: ctx.activeUserId } },
            });
            if (
                activeCustomer &&
                String(activeCustomer.id) !== String(enquiry.buyerCustomerId)
            ) {
                throw new ForbiddenError();
            }
        }
    }
}

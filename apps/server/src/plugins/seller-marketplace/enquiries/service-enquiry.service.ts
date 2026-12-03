import { Inject, Injectable } from '@nestjs/common';
import {
    AdministratorService,
    Channel,
    ChannelService,
    Customer,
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
import crypto from 'crypto';

import {
    ServiceClassification,
    ServiceEnquiryStatus,
} from '../catalogue/service-classification';
import { ServiceProductValidator } from '../catalogue/service-product.validator';
import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../constants';
import { ServiceEnquiry } from '../entities/service-enquiry.entity';
import { ServiceEnquiryAudit } from '../entities/service-enquiry-audit.entity';
import { SellerReadinessPolicy } from '../onboarding/seller-readiness.policy';
import { ResolvedSellerMarketplacePluginOptions } from '../seller-marketplace.options';
import { ServiceEnquiryEventsPublisher } from '../subscribers/service-enquiry-events.publisher';
import { EnquiryNotificationService } from './enquiry-notification.service';
import { ServiceEnquiryStateMachine } from './service-enquiry-state-machine';

export interface CreateServiceEnquiryInput {
    productId: ID;
    productVariantId?: ID | null;
    buyerName: string;
    buyerEmail: string;
    buyerPhone?: string | null;
    message: string;
}

@Injectable()
export class ServiceEnquiryService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly listQueryBuilder: ListQueryBuilder,
        private readonly channelService: ChannelService,
        private readonly administratorService: AdministratorService,
        private readonly productValidator: ServiceProductValidator,
        private readonly readinessPolicy: SellerReadinessPolicy,
        private readonly stateMachine: ServiceEnquiryStateMachine,
        private readonly notificationService: EnquiryNotificationService,
        private readonly eventsPublisher: ServiceEnquiryEventsPublisher,
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options: ResolvedSellerMarketplacePluginOptions,
    ) {}

    async createEnquiry(
        ctx: RequestContext,
        input: CreateServiceEnquiryInput,
    ): Promise<ServiceEnquiry> {
        const buyerName = input.buyerName.trim();
        const buyerEmail = input.buyerEmail.trim().toLowerCase();
        const message = input.message.trim();

        if (!buyerName || !buyerEmail || !message) {
            throw new UserInputError(
                'Buyer name, email address, and enquiry message are required.',
            );
        }

        const resolved = await this.productValidator.resolveAuthoritativeListing(
            ctx,
            input.productId,
            input.productVariantId,
        );

        if (!resolved.product.enabled || (resolved.variant && !resolved.variant.enabled)) {
            throw new UserInputError('This service listing is not currently accepting enquiries.');
        }

        if (resolved.serviceClassification !== ServiceClassification.POSTPAID_SERVICE) {
            throw new UserInputError(
                'Service enquiries can only be submitted for POSTPAID_SERVICE listings.',
            );
        }

        if (!this.readinessPolicy.canAcceptPostpaidEnquiries(resolved.seller)) {
            throw new UserInputError(
                'This seller has not completed verification and cannot accept enquiries yet.',
            );
        }

        const buyerCustomer = ctx.activeUserId
            ? await this.connection.getRepository(ctx, Customer).findOne({
                  where: { user: { id: ctx.activeUserId } },
              })
            : null;

        const created = await this.connection.withTransaction(ctx, async txCtx => {
            const defaultChannel = await this.channelService.getDefaultChannel(txCtx);
            const code = `ENQ-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

            const enquiry = await this.connection.getRepository(txCtx, ServiceEnquiry).save(
                new ServiceEnquiry({
                    code,
                    sellerId: resolved.seller.id,
                    channelId: resolved.channel.id,
                    productId: resolved.product.id,
                    productVariantId: resolved.variant?.id ?? null,
                    buyerCustomerId: buyerCustomer?.id ?? null,
                    buyerName,
                    buyerEmail,
                    buyerPhone: input.buyerPhone?.trim() || null,
                    message,
                    pricingDisplayModeSnapshot: resolved.pricingDisplayMode,
                    indicativePriceSnapshot:
                        resolved.product.customFields?.indicativePriceText ?? null,
                    status: ServiceEnquiryStatus.NEW,
                    channels: this.dedupeChannels([defaultChannel, resolved.channel]),
                }),
            );

            await this.connection.getRepository(txCtx, ServiceEnquiryAudit).save(
                new ServiceEnquiryAudit({
                    enquiryId: enquiry.id,
                    channelId: resolved.channel.id,
                    actorType: 'BUYER',
                    actorId: buyerCustomer?.id ?? null,
                    previousStatus: null,
                    newStatus: ServiceEnquiryStatus.NEW,
                    note: 'Postpaid service enquiry submitted',
                }),
            );

            return enquiry;
        });

        await this.notificationService.enqueueEnquiryCreated(ctx, created.id, created.channelId);
        this.eventsPublisher.publishEnquiryCreated(ctx, created);

        return created;
    }

    async findEnquiriesForChannel(
        ctx: RequestContext,
        options?: ListQueryOptions<ServiceEnquiry>,
    ): Promise<PaginatedList<ServiceEnquiry>> {
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        if (String(ctx.channelId) === String(defaultChannel.id)) {
            // Return empty list instead of throwing ForbiddenError for default channel
            return {
                items: [],
                totalItems: 0,
            };
        }

        return this.listQueryBuilder
            .build(ServiceEnquiry, options, {
                ctx,
                where: { channelId: ctx.channelId },
            })
            .getManyAndCount()
            .then(([items, totalItems]) => ({
                items,
                totalItems,
            }));
    }

    async findOneForChannel(ctx: RequestContext, enquiryId: ID): Promise<ServiceEnquiry> {
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        if (String(ctx.channelId) === String(defaultChannel.id)) {
            throw new ForbiddenError();
        }

        const enquiry = await this.connection.getRepository(ctx, ServiceEnquiry).findOne({
            where: { id: enquiryId, channelId: ctx.channelId },
        });
        if (!enquiry) {
            throw new EntityNotFoundError('ServiceEnquiry', enquiryId);
        }
        return enquiry;
    }

    async findMyEnquiries(
        ctx: RequestContext,
        options?: ListQueryOptions<ServiceEnquiry>,
    ): Promise<PaginatedList<ServiceEnquiry>> {
        if (!ctx.activeUserId) {
            throw new ForbiddenError();
        }

        const customer = await this.connection.getRepository(ctx, Customer).findOne({
            where: { user: { id: ctx.activeUserId } },
        });
        if (!customer) {
            return { items: [], totalItems: 0 };
        }

        return this.listQueryBuilder
            .build(ServiceEnquiry, options, {
                ctx,
                where: { buyerCustomerId: customer.id },
            })
            .getManyAndCount()
            .then(([items, totalItems]) => ({
                items,
                totalItems,
            }));
    }

    async acknowledgeEnquiry(
        ctx: RequestContext,
        enquiryId: ID,
        note?: string | null,
    ): Promise<ServiceEnquiry> {
        return this.transitionBySellerAdmin(ctx, enquiryId, ServiceEnquiryStatus.ACKNOWLEDGED, note);
    }

    async markEnquiryContacted(
        ctx: RequestContext,
        enquiryId: ID,
        note?: string | null,
    ): Promise<ServiceEnquiry> {
        return this.transitionBySellerAdmin(ctx, enquiryId, ServiceEnquiryStatus.CONTACTED, note);
    }

    async convertEnquiry(
        ctx: RequestContext,
        enquiryId: ID,
        note?: string | null,
    ): Promise<ServiceEnquiry> {
        return this.transitionBySellerAdmin(ctx, enquiryId, ServiceEnquiryStatus.CONVERTED, note);
    }

    async closeEnquiry(
        ctx: RequestContext,
        enquiryId: ID,
        note?: string | null,
    ): Promise<ServiceEnquiry> {
        return this.transitionBySellerAdmin(ctx, enquiryId, ServiceEnquiryStatus.CLOSED, note);
    }

    async listAuditsForChannel(ctx: RequestContext, enquiryId: ID): Promise<ServiceEnquiryAudit[]> {
        await this.findOneForChannel(ctx, enquiryId);
        return this.connection.getRepository(ctx, ServiceEnquiryAudit).find({
            where: { enquiryId, channelId: ctx.channelId },
            order: { createdAt: 'ASC' },
        });
    }

    private async transitionBySellerAdmin(
        ctx: RequestContext,
        enquiryId: ID,
        targetStatus: ServiceEnquiryStatus,
        note?: string | null,
    ): Promise<ServiceEnquiry> {
        return this.connection.withTransaction(ctx, async txCtx => {
            const enquiry = await this.findOneForChannel(txCtx, enquiryId);
            const previousStatus = enquiry.status;
            this.stateMachine.assertTransition(previousStatus, targetStatus);

            const now = new Date();
            const timestampPatch: Partial<ServiceEnquiry> = {
                status: targetStatus,
            };
            if (targetStatus === ServiceEnquiryStatus.ACKNOWLEDGED) {
                timestampPatch.acknowledgedAt = now;
            } else if (targetStatus === ServiceEnquiryStatus.CONTACTED) {
                timestampPatch.contactedAt = now;
            } else if (targetStatus === ServiceEnquiryStatus.CONVERTED) {
                timestampPatch.convertedAt = now;
            } else if (targetStatus === ServiceEnquiryStatus.CLOSED) {
                timestampPatch.closedAt = now;
            }

            await this.connection.getRepository(txCtx, ServiceEnquiry).update(
                { id: enquiry.id, channelId: ctx.channelId },
                timestampPatch,
            );

            Object.assign(enquiry, timestampPatch);

            const actorAdmin = await this.administratorService.resolveActorAdministrator(txCtx);
            await this.connection.getRepository(txCtx, ServiceEnquiryAudit).save(
                new ServiceEnquiryAudit({
                    enquiryId: enquiry.id,
                    channelId: enquiry.channelId,
                    actorType: 'SELLER_ADMIN',
                    actorId: actorAdmin?.id ?? null,
                    previousStatus,
                    newStatus: targetStatus,
                    note: note?.trim() || `Enquiry moved to ${targetStatus}`,
                }),
            );

            return enquiry;
        });
    }

    private dedupeChannels(channels: Channel[]): Channel[] {
        const seen = new Set<string>();
        return channels.filter(ch => {
            const key = String(ch.id);
            if (seen.has(key)) {
                return false;
            }
            seen.add(key);
            return true;
        });
    }
}

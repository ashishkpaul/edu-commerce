import { Inject, Injectable } from '@nestjs/common';
import crypto from 'crypto';
import {
    AdministratorService,
    Channel,
    ChannelService,
    EntityNotFoundError,
    EventBus,
    ForbiddenError,
    ID,
    Logger,
    Permission,
    RequestContext,
    Seller,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';
import { IsNull, LessThanOrEqual } from 'typeorm';

import {
    SellerApplicationStatus,
    SellerStatus,
    VerificationTokenPurpose,
} from '../catalogue/service-classification';
import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../constants';
import { SellerApplication } from '../entities/seller-application.entity';
import { SellerLifecycleAudit } from '../entities/seller-lifecycle-audit.entity';
import { SellerVerificationToken } from '../entities/seller-verification-token.entity';
import { ResolvedSellerMarketplacePluginOptions } from '../seller-marketplace.options';
import { SellerReadinessView } from '../types';
import { ContactTokenService } from './contact-token.service';
import { PhoneOtpService } from './phone-otp.service';
import { SellerReadinessPolicy } from './seller-readiness.policy';
import {
    SellerEmailVerificationEvent,
    SellerReviewRequiredEvent,
    SellerApprovedEvent,
    SellerRejectedEvent,
} from '../../../contracts/events/seller-events';
import { encryptVerificationToken } from '../../../email/configuration/email.token-encryption';

const loggerCtx = 'SellerVerificationService';

export interface SellerVerificationQueueItem {
    seller: Seller;
    channelId: ID | null;
    channelCode: string | null;
    readiness: SellerReadinessView;
}

@Injectable()
export class SellerVerificationService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly channelService: ChannelService,
        private readonly administratorService: AdministratorService,
        private readonly contactTokenService: ContactTokenService,
        private readonly phoneOtpService: PhoneOtpService,
        private readonly readinessPolicy: SellerReadinessPolicy,
        private readonly eventBus: EventBus,
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options: ResolvedSellerMarketplacePluginOptions,
    ) {}

    async initiateEmailVerification(ctx: RequestContext): Promise<{
        expiresAt: Date;
        rawToken: string;
        contactEmail: string;
        sellerId: ID;
        sellerName: string;
        channelId: ID | null;
    }> {
        const seller = await this.getAuthoritativeSellerForChannel(ctx);
        const contactEmail = seller.customFields?.contactEmail?.trim();
        if (!contactEmail) {
            throw new UserInputError('Seller does not have a contact email configured.');
        }

        const issued = await this.contactTokenService.issueToken(ctx, {
            sellerId: seller.id,
            purpose: VerificationTokenPurpose.EMAIL_VERIFICATION,
            targetIdentifier: contactEmail,
            ttlMinutes: this.options.emailVerificationTtlMinutes,
            maxAttempts: 5,
        });

        // Return token info so the caller can publish the event AFTER
        // the transaction commits. This prevents a queued email from
        // referencing a token whose transaction has rolled back.
        return {
            expiresAt: issued.entity.expiresAt,
            rawToken: issued.rawToken,
            contactEmail,
            sellerId: seller.id,
            sellerName: seller.name,
            channelId: seller.customFields?.primaryChannelId ?? null,
        };
    }

    async verifySellerEmail(ctx: RequestContext, rawToken: string): Promise<SellerReadinessView> {
        const result = await this.connection.withTransaction(ctx, async txCtx => {
            const consumed = await this.contactTokenService.verifyAndConsumeEmailToken(
                txCtx,
                rawToken,
            );
            const seller = await this.connection
                .getRepository(txCtx, Seller)
                .findOne({ where: { id: consumed.sellerId } });
            if (!seller) {
                throw new EntityNotFoundError('Seller', consumed.sellerId);
            }

            const previousStatus = seller.customFields?.status ?? SellerStatus.PENDING_CONTACT_VERIFICATION;

            const updatedSeller = await this.applyVerificationProgress(txCtx, seller, {
                emailVerified: true,
                actorType: 'SELLER',
                reason: 'Contact email verified',
            });

            return {
                readiness: this.readinessPolicy.evaluate(updatedSeller),
                previousStatus,
                sellerId: seller.id,
                sellerName: seller.name,
                contactEmail: seller.customFields?.contactEmail?.trim() ?? undefined,
                channelId: seller.customFields?.primaryChannelId ?? null,
            };
        });

        // Publish seller review required event after transaction commits if status changed to PENDING_REVIEW
        if (result.readiness.status === SellerStatus.PENDING_REVIEW) {
            const contactEmail = result.contactEmail;
            if (contactEmail) {
                this.eventBus.publish(
                    new SellerReviewRequiredEvent(ctx, {
                        eventId: crypto.randomUUID(),
                        occurredAt: new Date().toISOString(),
                        sellerId: result.sellerId,
                        recipientEmail: contactEmail,
                        sellerName: result.sellerName,
                        channelId: result.channelId,
                        reason: 'Both contact email and phone verified; manual review required before activation',
                    }),
                );
            }
        }

        return result.readiness;
    }

    async initiatePhoneOtp(
        ctx: RequestContext,
        phoneNumber?: string | null,
    ): Promise<{ expiresAt: Date }> {
        const seller = await this.getAuthoritativeSellerForChannel(ctx);
        const targetPhone = (phoneNumber?.trim() || seller.customFields?.contactPhone || '').trim();
        if (!targetPhone) {
            throw new UserInputError('A phone number is required to send verification OTP.');
        }

        if (phoneNumber && phoneNumber.trim() !== seller.customFields?.contactPhone) {
            await this.connection.getRepository(ctx, Seller).update(
                { id: seller.id },
                {
                    customFields: {
                        ...(seller.customFields ?? {}),
                        contactPhone: targetPhone,
                        phoneVerified: false,
                    },
                },
            );
        }

        return this.phoneOtpService.sendPhoneOtp(ctx, seller.id, targetPhone, seller.name);
    }

    async verifySellerPhoneOtp(
        ctx: RequestContext,
        otpCode: string,
        sellerIdOverride?: ID,
    ): Promise<SellerReadinessView> {
        const result = await this.connection.withTransaction(ctx, async txCtx => {
            const seller = sellerIdOverride
                ? await this.findSellerByIdOrThrow(txCtx, sellerIdOverride)
                : await this.getAuthoritativeSellerForChannel(txCtx);

            const previousStatus = seller.customFields?.status ?? SellerStatus.PENDING_CONTACT_VERIFICATION;

            const verified = await this.phoneOtpService.verifyPhoneOtp(txCtx, seller.id, otpCode);

            const updatedSeller = await this.applyVerificationProgress(txCtx, seller, {
                phoneVerified: true,
                contactPhone: verified.targetPhone,
                actorType: 'SELLER',
                reason: 'Contact phone OTP verified',
            });

            return {
                readiness: this.readinessPolicy.evaluate(updatedSeller),
                previousStatus,
                sellerId: seller.id,
                sellerName: seller.name,
                contactEmail: seller.customFields?.contactEmail?.trim() ?? undefined,
                channelId: seller.customFields?.primaryChannelId ?? null,
            };
        });

        // Publish seller review required event after transaction commits if status changed to PENDING_REVIEW
        if (result.readiness.status === SellerStatus.PENDING_REVIEW) {
            const contactEmail = result.contactEmail;
            if (contactEmail) {
                this.eventBus.publish(
                    new SellerReviewRequiredEvent(ctx, {
                        eventId: crypto.randomUUID(),
                        occurredAt: new Date().toISOString(),
                        sellerId: result.sellerId,
                        recipientEmail: contactEmail,
                        sellerName: result.sellerName,
                        channelId: result.channelId,
                        reason: 'Both contact email and phone verified; manual review required before activation',
                    }),
                );
            }
        }

        return result.readiness;
    }

    async getReadinessForCurrentChannel(ctx: RequestContext): Promise<SellerReadinessView> {
        const seller = await this.getAuthoritativeSellerForChannel(ctx);
        return this.readinessPolicy.evaluate(seller);
    }

    async getSellerReadinessBySellerId(
        ctx: RequestContext,
        sellerId: ID,
    ): Promise<SellerReadinessView> {
        const seller = await this.findSellerByIdOrThrow(ctx, sellerId);
        return this.readinessPolicy.evaluate(seller);
    }

    async listVerificationQueue(
        ctx: RequestContext,
        statuses?: SellerStatus[],
    ): Promise<SellerVerificationQueueItem[]> {
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const sellers = await this.connection.getRepository(ctx, Seller).find({
            order: { createdAt: 'DESC' },
        });
        const channels = await this.connection.getRepository(ctx, Channel).find();
        const channelBySellerId = new Map<string, Channel>();
        for (const channel of channels) {
            if (channel.sellerId != null) {
                channelBySellerId.set(String(channel.sellerId), channel);
            }
        }

        const filterSet = statuses?.length ? new Set(statuses) : null;
        const result: SellerVerificationQueueItem[] = [];

        for (const seller of sellers) {
            // Exclude the Default Seller (seller attached to the default channel)
            const channel = channelBySellerId.get(String(seller.id));
            if (channel && String(channel.id) === String(defaultChannel.id)) {
                continue;
            }
            // Only include sellers associated with a valid non-default channel
            if (!channel) {
                continue;
            }

            const readiness = this.readinessPolicy.evaluate(seller);
            if (filterSet && !filterSet.has(readiness.status)) {
                continue;
            }
            result.push({
                seller,
                channelId: channel.id,
                channelCode: channel.code,
                readiness,
            });
        }

        return result;
    }

    async listLifecycleAudits(ctx: RequestContext, sellerId: ID): Promise<SellerLifecycleAudit[]> {
        return this.connection.getRepository(ctx, SellerLifecycleAudit).find({
            where: { sellerId },
            order: { createdAt: 'DESC' },
        });
    }

    async approveSeller(
        ctx: RequestContext,
        sellerId: ID,
        reason?: string | null,
    ): Promise<SellerReadinessView> {
        const result = await this.transitionSellerByPortalAdmin(
            ctx,
            sellerId,
            SellerStatus.ACTIVE,
            reason,
            { requireContactsVerified: true },
        );

        // Publish seller approval event after transaction commits
        const seller = await this.connection.getRepository(ctx, Seller).findOne({
            where: { id: sellerId },
        });
        if (seller) {
            const contactEmail = seller.customFields?.contactEmail?.trim();
            if (contactEmail) {
                this.eventBus.publish(
                    new SellerApprovedEvent(ctx, {
                        eventId: crypto.randomUUID(),
                        occurredAt: new Date().toISOString(),
                        sellerId: seller.id,
                        recipientEmail: contactEmail,
                        sellerName: seller.name,
                        channelId: seller.customFields?.primaryChannelId ?? null,
                        approvedBy: undefined,
                        reason: reason ?? undefined,
                    }),
                );
            }
        }

        return result;
    }

    async rejectSeller(
        ctx: RequestContext,
        sellerId: ID,
        reason: string,
    ): Promise<SellerReadinessView> {
        if (!reason.trim()) {
            throw new UserInputError('A rejection reason is required.');
        }
        const result = await this.transitionSellerByPortalAdmin(
            ctx,
            sellerId,
            SellerStatus.REJECTED,
            reason,
        );

        // Publish seller rejection event after transaction commits
        const seller = await this.connection.getRepository(ctx, Seller).findOne({
            where: { id: sellerId },
        });
        if (seller) {
            const contactEmail = seller.customFields?.contactEmail?.trim();
            if (contactEmail) {
                this.eventBus.publish(
                    new SellerRejectedEvent(ctx, {
                        eventId: crypto.randomUUID(),
                        occurredAt: new Date().toISOString(),
                        sellerId: seller.id,
                        recipientEmail: contactEmail,
                        sellerName: seller.name,
                        channelId: seller.customFields?.primaryChannelId ?? null,
                        rejectedBy: undefined,
                        reason,
                    }),
                );
            }
        }

        return result;
    }

    async suspendSeller(
        ctx: RequestContext,
        sellerId: ID,
        reason: string,
    ): Promise<SellerReadinessView> {
        if (!reason.trim()) {
            throw new UserInputError('A suspension reason is required.');
        }
        return this.transitionSellerByPortalAdmin(ctx, sellerId, SellerStatus.SUSPENDED, reason);
    }

    async reactivateSeller(
        ctx: RequestContext,
        sellerId: ID,
        reason?: string | null,
    ): Promise<SellerReadinessView> {
        return this.transitionSellerByPortalAdmin(ctx, sellerId, SellerStatus.ACTIVE, reason, {
            requireContactsVerified: true,
        });
    }

    async expireStaleVerificationTokens(olderThan = new Date()): Promise<number> {
        const result = await this.connection.rawConnection
            .getRepository(SellerVerificationToken)
            .update(
                {
                    consumedAt: IsNull(),
                    expiresAt: LessThanOrEqual(olderThan),
                },
                { consumedAt: olderThan },
            );
        return result.affected ?? 0;
    }

    async expireAndPurgeSellerApplications(now = new Date()): Promise<{
        expiredCount: number;
        purgedCount: number;
    }> {
        const appRepo = this.connection.rawConnection.getRepository(SellerApplication);

        const expireResult = await appRepo
            .createQueryBuilder()
            .update(SellerApplication)
            .set({
                status: SellerApplicationStatus.EXPIRED,
                otpHash: null,
            })
            .where('status = :status', { status: SellerApplicationStatus.PENDING_OTP })
            .andWhere('otpExpiresAt <= :now', { now })
            .execute();

        const retentionDays = this.options.applicationRetentionDays ?? 30;
        const purgeCutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);
        const purgeResult = await appRepo
            .createQueryBuilder()
            .delete()
            .from(SellerApplication)
            .where('status IN (:...statuses)', {
                statuses: [SellerApplicationStatus.EXPIRED, SellerApplicationStatus.REJECTED],
            })
            .andWhere('updatedAt <= :cutoff', { cutoff: purgeCutoff })
            .execute();

        return {
            expiredCount: expireResult.affected ?? 0,
            purgedCount: purgeResult.affected ?? 0,
        };
    }

    async getAuthoritativeSellerForChannel(ctx: RequestContext): Promise<Seller> {
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        if (String(ctx.channelId) === String(defaultChannel.id)) {
            throw new ForbiddenError();
        }

        const channel = await this.connection.getRepository(ctx, Channel).findOne({
            where: { id: ctx.channelId },
            relations: { seller: true },
        });
        if (!channel?.seller) {
            throw new EntityNotFoundError('Seller', ctx.channelId);
        }
        return channel.seller;
    }

    private async transitionSellerByPortalAdmin(
        ctx: RequestContext,
        sellerId: ID,
        targetStatus: SellerStatus,
        reason?: string | null,
        opts?: { requireContactsVerified?: boolean },
    ): Promise<SellerReadinessView> {
        return this.connection.withTransaction(ctx, async txCtx => {
            const seller = await this.findSellerByIdOrThrow(txCtx, sellerId);
            const cf = seller.customFields ?? {};
            const previousStatus = cf.status ?? SellerStatus.PENDING_CONTACT_VERIFICATION;
            const requirePhone = this.options.requirePhoneVerification;

            if (
                opts?.requireContactsVerified &&
                (!cf.emailVerified || (requirePhone && !cf.phoneVerified))
            ) {
                throw new UserInputError(
                    requirePhone
                        ? 'Seller cannot be activated until both contact email and phone are verified.'
                        : 'Seller cannot be activated until contact email is verified.',
                );
            }

            if (
                previousStatus === SellerStatus.REJECTED &&
                targetStatus === SellerStatus.SUSPENDED
            ) {
                throw new UserInputError('Rejected sellers cannot transition directly to SUSPENDED.');
            }

            const now = new Date();
            const updatedCustomFields = {
                ...cf,
                status: targetStatus,
                approvedAt: targetStatus === SellerStatus.ACTIVE ? cf.approvedAt ?? now : cf.approvedAt ?? null,
                statusReason: reason?.trim() || null,
            };

            await this.connection.getRepository(txCtx, Seller).update(
                { id: seller.id },
                { customFields: updatedCustomFields },
            );
            seller.customFields = updatedCustomFields;

            const actorAdmin = await this.administratorService.resolveActorAdministrator(txCtx);
            await this.connection.getRepository(txCtx, SellerLifecycleAudit).save(
                new SellerLifecycleAudit({
                    sellerId: seller.id,
                    channelId: cf.primaryChannelId ?? null,
                    actorAdministratorId: actorAdmin?.id ?? null,
                    actorType: 'PORTAL_ADMIN',
                    previousStatus,
                    newStatus: targetStatus,
                    reason: reason?.trim() || `Seller transitioned to ${targetStatus}`,
                }),
            );

            return this.readinessPolicy.evaluate(seller);
        });
    }

    private async applyVerificationProgress(
        ctx: RequestContext,
        seller: Seller,
        patch: {
            emailVerified?: boolean;
            phoneVerified?: boolean;
            contactPhone?: string;
            actorType: 'SELLER' | 'SYSTEM';
            reason: string;
        },
    ): Promise<Seller> {
        const cf = seller.customFields ?? {};
        const previousStatus = cf.status ?? SellerStatus.PENDING_CONTACT_VERIFICATION;
        const nextEmailVerified = patch.emailVerified ?? Boolean(cf.emailVerified);
        const nextPhoneVerified = patch.phoneVerified ?? Boolean(cf.phoneVerified);
        const nextContactPhone = patch.contactPhone ?? cf.contactPhone ?? null;

        let nextStatus = previousStatus;
        let approvedAt = cf.approvedAt ?? null;
        if (
            previousStatus === SellerStatus.PENDING_CONTACT_VERIFICATION ||
            previousStatus === SellerStatus.CONTACT_VERIFIED
        ) {
            if (nextEmailVerified && nextPhoneVerified) {
                nextStatus = this.options.requireManualReviewBeforeActive
                    ? SellerStatus.PENDING_REVIEW
                    : SellerStatus.ACTIVE;
                if (nextStatus === SellerStatus.ACTIVE) {
                    approvedAt = approvedAt ?? new Date();
                }
            } else if (nextEmailVerified || nextPhoneVerified) {
                nextStatus = SellerStatus.CONTACT_VERIFIED;
            }
        }

        const updatedCustomFields = {
            ...cf,
            emailVerified: nextEmailVerified,
            phoneVerified: nextPhoneVerified,
            contactPhone: nextContactPhone,
            status: nextStatus,
            approvedAt,
        };

        await this.connection.getRepository(ctx, Seller).update(
            { id: seller.id },
            { customFields: updatedCustomFields },
        );
        seller.customFields = updatedCustomFields;

        if (nextStatus !== previousStatus) {
            await this.connection.getRepository(ctx, SellerLifecycleAudit).save(
                new SellerLifecycleAudit({
                    sellerId: seller.id,
                    channelId: cf.primaryChannelId ?? null,
                    actorAdministratorId: null,
                    actorType: patch.actorType,
                    previousStatus,
                    newStatus: nextStatus,
                    reason: patch.reason,
                    metadata: {
                        emailVerified: nextEmailVerified,
                        phoneVerified: nextPhoneVerified,
                    },
                }),
            );
        }

        return seller;
    }

    private async findSellerByIdOrThrow(ctx: RequestContext, sellerId: ID): Promise<Seller> {
        const seller = await this.connection.getRepository(ctx, Seller).findOne({
            where: { id: sellerId },
        });
        if (!seller) {
            throw new EntityNotFoundError('Seller', sellerId);
        }
        return seller;
    }
}

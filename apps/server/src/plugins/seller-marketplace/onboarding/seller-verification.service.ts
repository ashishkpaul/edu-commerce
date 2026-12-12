import { Inject, Injectable, Optional } from '@nestjs/common';
import crypto from 'crypto';
import {
    Administrator,
    AdministratorService,
    Channel,
    ChannelService,
    EntityNotFoundError,
    EventBus,
    ForbiddenError,
    ID,
    Logger,
    RequestContext,
    Role,
    RoleService,
    Seller,
    SellerService,
    SessionService,
    ShippingMethod,
    ShippingMethodService,
    StockLocation,
    StockLocationService,
    TransactionalConnection,
    User,
    UserInputError,
} from '@vendure/core';
import { In, IsNull, LessThanOrEqual } from 'typeorm';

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
    SellerApprovedEvent,
    SellerDeletedEvent,
    SellerReactivatedEvent,
    SellerRejectedEvent,
    SellerSuspendedEvent,
} from '../../../contracts/events/seller-events';

const loggerCtx = 'SellerVerificationService';

export interface SellerVerificationQueueItem {
    seller: Seller;
    channelId: ID | null;
    channelCode: string | null;
    readiness: SellerReadinessView;
}

export interface DeleteSellerResult {
    deleted: boolean;
    sellerId: ID;
    deletedChannelIds: ID[];
    deletedRoleIds: ID[];
    deletedAdministratorIds: ID[];
}

export interface ChannelOwnershipViolation {
    sellerId: ID;
    sellerName: string;
    channelIds: ID[];
}

interface DetachedRoleSnapshot {
    userId: string;
    roleIds: string[];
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
        @Optional() private readonly sessionService?: SessionService,
        @Optional() private readonly roleService?: RoleService,
        @Optional() private readonly shippingMethodService?: ShippingMethodService,
        @Optional() private readonly stockLocationService?: StockLocationService,
        @Optional() private readonly sellerService?: SellerService,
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
        const trimmedReason = reason.trim();
        if (!trimmedReason) {
            throw new UserInputError('A suspension reason is required.');
        }

        const { view, seller, revokedSessions } = await this.connection.withTransaction(
            ctx,
            async txCtx => {
                const targetSeller = await this.findSellerByIdOrThrow(txCtx, sellerId);
                const cf = targetSeller.customFields ?? {};
                const previousStatus =
                    cf.status ?? SellerStatus.PENDING_CONTACT_VERIFICATION;

                if (previousStatus === SellerStatus.REJECTED) {
                    throw new UserInputError(
                        'Rejected sellers cannot transition directly to SUSPENDED.',
                    );
                }

                const channelIds = await this.findNonDefaultSellerChannelIds(txCtx, sellerId);
                const detachedRoles = await this.detachSellerChannelRolesAndSessions(
                    txCtx,
                    channelIds,
                );

                const updatedCustomFields = {
                    ...cf,
                    status: SellerStatus.SUSPENDED,
                    statusReason: trimmedReason,
                };
                await this.connection.getRepository(txCtx, Seller).update(
                    { id: targetSeller.id },
                    { customFields: updatedCustomFields },
                );
                targetSeller.customFields = updatedCustomFields;

                const actorAdmin = await this.administratorService.resolveActorAdministrator(txCtx);
                await this.connection.getRepository(txCtx, SellerLifecycleAudit).save(
                    new SellerLifecycleAudit({
                        sellerId: targetSeller.id,
                        channelId: cf.primaryChannelId ?? null,
                        actorAdministratorId: actorAdmin?.id ?? null,
                        actorType: 'PORTAL_ADMIN',
                        previousStatus,
                        newStatus: SellerStatus.SUSPENDED,
                        reason: trimmedReason,
                        metadata: {
                            detachedRoles,
                            revokedUserCount: detachedRoles.length,
                        },
                    }),
                );

                return {
                    view: this.readinessPolicy.evaluate(targetSeller),
                    seller: targetSeller,
                    revokedSessions: detachedRoles.length,
                };
            },
        );

        const contactEmail = seller.customFields?.contactEmail?.trim();
        if (contactEmail) {
            this.eventBus.publish(
                new SellerSuspendedEvent(ctx, {
                    eventId: crypto.randomUUID(),
                    occurredAt: new Date().toISOString(),
                    sellerId: seller.id,
                    recipientEmail: contactEmail,
                    sellerName: seller.name,
                    channelId: seller.customFields?.primaryChannelId ?? null,
                    reason: trimmedReason,
                    revokedSessions,
                }),
            );
        }

        return view;
    }

    async reactivateSeller(
        ctx: RequestContext,
        sellerId: ID,
        reason?: string | null,
    ): Promise<SellerReadinessView> {
        const { view, seller, restoredRoleCount } = await this.connection.withTransaction(
            ctx,
            async txCtx => {
                const targetSeller = await this.findSellerByIdOrThrow(txCtx, sellerId);
                const cf = targetSeller.customFields ?? {};
                const previousStatus =
                    cf.status ?? SellerStatus.PENDING_CONTACT_VERIFICATION;
                const requirePhone = this.options.requirePhoneVerification;

                if (!cf.emailVerified || (requirePhone && !cf.phoneVerified)) {
                    throw new UserInputError(
                        requirePhone
                            ? 'Seller cannot be activated until both contact email and phone are verified.'
                            : 'Seller cannot be activated until contact email is verified.',
                    );
                }

                const restoredCount = await this.restoreDetachedRolesFromAudit(txCtx, sellerId);
                const now = new Date();
                const updatedCustomFields = {
                    ...cf,
                    status: SellerStatus.ACTIVE,
                    approvedAt: cf.approvedAt ?? now,
                    statusReason: reason?.trim() || null,
                };

                await this.connection.getRepository(txCtx, Seller).update(
                    { id: targetSeller.id },
                    { customFields: updatedCustomFields },
                );
                targetSeller.customFields = updatedCustomFields;

                const actorAdmin = await this.administratorService.resolveActorAdministrator(txCtx);
                await this.connection.getRepository(txCtx, SellerLifecycleAudit).save(
                    new SellerLifecycleAudit({
                        sellerId: targetSeller.id,
                        channelId: cf.primaryChannelId ?? null,
                        actorAdministratorId: actorAdmin?.id ?? null,
                        actorType: 'PORTAL_ADMIN',
                        previousStatus,
                        newStatus: SellerStatus.ACTIVE,
                        reason: reason?.trim() || `Seller transitioned to ${SellerStatus.ACTIVE}`,
                        metadata: {
                            restoredRoleCount: restoredCount,
                        },
                    }),
                );

                return {
                    view: this.readinessPolicy.evaluate(targetSeller),
                    seller: targetSeller,
                    restoredRoleCount: restoredCount,
                };
            },
        );

        const contactEmail = seller.customFields?.contactEmail?.trim();
        if (contactEmail) {
            this.eventBus.publish(
                new SellerReactivatedEvent(ctx, {
                    eventId: crypto.randomUUID(),
                    occurredAt: new Date().toISOString(),
                    sellerId: seller.id,
                    recipientEmail: contactEmail,
                    sellerName: seller.name,
                    channelId: seller.customFields?.primaryChannelId ?? null,
                    reason: reason?.trim() || undefined,
                    restoredRoles: restoredRoleCount,
                }),
            );
        }

        return view;
    }

    async deleteSeller(
        ctx: RequestContext,
        sellerId: ID,
        reason: string,
        confirm: boolean,
    ): Promise<DeleteSellerResult> {
        if (!confirm) {
            throw new UserInputError(
                'Explicit confirmation (confirm: true) is required to delete a seller.',
            );
        }
        const trimmedReason = reason.trim();
        if (!trimmedReason) {
            throw new UserInputError('A deletion reason is required.');
        }

        const outcome = await this.connection.withTransaction(ctx, async txCtx => {
            const seller = await this.findSellerByIdOrThrow(txCtx, sellerId);
            const defaultChannel = await this.channelService.getDefaultChannel(txCtx);
            const sellerChannels = await this.connection.getRepository(txCtx, Channel).find({
                where: { sellerId: seller.id },
            });

            if (sellerChannels.some(ch => String(ch.id) === String(defaultChannel.id))) {
                throw new ForbiddenError();
            }

            const channelIds = sellerChannels.map(ch => ch.id);
            const previousStatus =
                seller.customFields?.status ?? SellerStatus.PENDING_CONTACT_VERIFICATION;

            const deletedRoleIds: ID[] = [];
            const deletedAdministratorIds: ID[] = [];
            const deletedShippingMethodIds: ID[] = [];
            const deletedStockLocationIds: ID[] = [];

            if (channelIds.length > 0) {
                const roles = await this.findRolesScopedOnlyToChannels(txCtx, channelIds);
                const roleIdSet = new Set(roles.map(r => String(r.id)));

                // Revoke sessions and soft-delete administrators belonging solely to these channel roles.
                const affectedUsers = await this.findUsersWithRoleIds(txCtx, Array.from(roleIdSet));
                for (const user of affectedUsers) {
                    if (this.sessionService) {
                        await this.sessionService.deleteSessionsByUser(txCtx, user);
                    }
                    const remainingRoles = (user.roles ?? []).filter(
                        r => !roleIdSet.has(String(r.id)),
                    );
                    user.roles = remainingRoles;
                    await this.connection.getRepository(txCtx, User).save(user);

                    if (remainingRoles.length === 0) {
                        const admin = await this.connection
                            .getRepository(txCtx, Administrator)
                            .findOne({ where: { user: { id: user.id } as any } });
                        if (admin) {
                            await this.administratorService.softDelete(txCtx, admin.id);
                            deletedAdministratorIds.push(admin.id);
                        }
                    }
                }

                for (const role of roles) {
                    if (this.roleService) {
                        await this.roleService.delete(txCtx, role.id);
                    } else {
                        await this.connection.getRepository(txCtx, Role).delete({ id: role.id });
                    }
                    deletedRoleIds.push(role.id);
                }

                // Soft-delete ShippingMethods belonging exclusively to the seller's Channel(s)
                if (this.shippingMethodService) {
                    const methods = await this.connection
                        .getRepository(txCtx, ShippingMethod)
                        .createQueryBuilder('sm')
                        .leftJoinAndSelect('sm.channels', 'channel')
                        .where('sm.deletedAt IS NULL')
                        .getMany();
                    const channelIdSet = new Set(channelIds.map(String));
                    const sellerMethods = methods.filter(sm => {
                        const smChannelIds = (sm.channels ?? []).map(c => String(c.id));
                        return (
                            smChannelIds.some(id => channelIdSet.has(id)) &&
                            smChannelIds.every(
                                id => channelIdSet.has(id) || id === String(defaultChannel.id),
                            )
                        );
                    });
                    for (const sm of sellerMethods) {
                        await this.shippingMethodService.softDelete(txCtx, sm.id);
                        deletedShippingMethodIds.push(sm.id);
                    }
                }

                // Remove StockLocations from channel & delete if unused elsewhere
                if (this.stockLocationService) {
                    const locations = await this.connection
                        .getRepository(txCtx, StockLocation)
                        .createQueryBuilder('sl')
                        .leftJoinAndSelect('sl.channels', 'channel')
                        .getMany();
                    const channelIdSet = new Set(channelIds.map(String));
                    for (const loc of locations) {
                        const locChannelIds = (loc.channels ?? []).map(c => String(c.id));
                        const matching = locChannelIds.filter(id => channelIdSet.has(id));
                        if (!matching.length) {
                            continue;
                        }
                        for (const chId of matching) {
                            await this.stockLocationService.removeStockLocationsFromChannel(txCtx, {
                                channelId: chId,
                                stockLocationIds: [loc.id],
                            });
                        }
                        if (locChannelIds.every(id => channelIdSet.has(id))) {
                            try {
                                const delRes = await this.stockLocationService.delete(txCtx, {
                                    id: loc.id,
                                });
                                if (String(delRes.result) === 'DELETED') {
                                    deletedStockLocationIds.push(loc.id);
                                }
                            } catch (err) {
                                Logger.warn(
                                    `Could not delete StockLocation ${String(loc.id)}: ${err instanceof Error ? err.message : String(err)}`,
                                    loggerCtx,
                                );
                            }
                        }
                    }
                }

                // Release active SellerApplication links
                await this.connection
                    .getRepository(txCtx, SellerApplication)
                    .update(
                        { provisionedChannelId: In(channelIds) },
                        {
                            status: SellerApplicationStatus.REJECTED,
                            provisionedChannelId: null,
                            rejectionReason: `Seller deleted: ${trimmedReason.slice(0, 200)}`,
                            rejectedAt: new Date(),
                        },
                    );

                for (const chId of channelIds) {
                    const chDelete = await this.channelService.delete(txCtx, chId);
                    if (String(chDelete.result) !== 'DELETED') {
                        throw new UserInputError(
                            chDelete.message ||
                                `Channel ${String(chId)} cannot be deleted because it still has dependent records.`,
                        );
                    }
                }
            }

            if (this.sellerService) {
                const sellerDel = await this.sellerService.delete(txCtx, seller.id);
                if (String(sellerDel.result) !== 'DELETED') {
                    throw new UserInputError(
                        sellerDel.message ||
                            'Seller has dependent records and cannot be permanently deleted; suspend instead.',
                    );
                }
            } else {
                await this.connection.getRepository(txCtx, Seller).delete({ id: seller.id });
            }

            const actorAdmin = await this.administratorService.resolveActorAdministrator(txCtx);
            await this.connection.getRepository(txCtx, SellerLifecycleAudit).save(
                new SellerLifecycleAudit({
                    sellerId: seller.id,
                    channelId: seller.customFields?.primaryChannelId ?? null,
                    actorAdministratorId: actorAdmin?.id ?? null,
                    actorType: 'PORTAL_ADMIN',
                    previousStatus,
                    newStatus: SellerStatus.REJECTED,
                    reason: `Seller deleted: ${trimmedReason}`,
                    metadata: {
                        deleted: true,
                        sellerName: seller.name,
                        deletedChannelIds: channelIds.map(String),
                        deletedRoleIds: deletedRoleIds.map(String),
                        deletedAdministratorIds: deletedAdministratorIds.map(String),
                        deletedShippingMethodIds: deletedShippingMethodIds.map(String),
                        deletedStockLocationIds: deletedStockLocationIds.map(String),
                    },
                }),
            );

            return {
                deleted: true,
                sellerId: seller.id,
                sellerName: seller.name,
                deletedChannelIds: channelIds,
                deletedRoleIds,
                deletedAdministratorIds,
            };
        });

        this.eventBus.publish(
            new SellerDeletedEvent(ctx, {
                eventId: crypto.randomUUID(),
                occurredAt: new Date().toISOString(),
                sellerId: outcome.sellerId,
                sellerName: outcome.sellerName,
                deletedChannelIds: outcome.deletedChannelIds,
                reason: trimmedReason,
            }),
        );

        return {
            deleted: outcome.deleted,
            sellerId: outcome.sellerId,
            deletedChannelIds: outcome.deletedChannelIds,
            deletedRoleIds: outcome.deletedRoleIds,
            deletedAdministratorIds: outcome.deletedAdministratorIds,
        };
    }

    /**
     * Reconcile ADR-001 §1 single-channel-per-seller invariant across all Channels.
     */
    async reconcileSingleChannelPerSeller(
        ctx: RequestContext,
    ): Promise<ChannelOwnershipViolation[]> {
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const channels = await this.connection.getRepository(ctx, Channel).find({
            relations: { seller: true },
        });
        const bySeller = new Map<
            string,
            { sellerId: ID; sellerName: string; channelIds: ID[] }
        >();

        for (const ch of channels) {
            if (String(ch.id) === String(defaultChannel.id) || !ch.sellerId) {
                continue;
            }
            const key = String(ch.sellerId);
            const entry = bySeller.get(key) ?? {
                sellerId: ch.sellerId,
                sellerName: ch.seller?.name ?? `Seller ${key}`,
                channelIds: [],
            };
            entry.channelIds.push(ch.id);
            bySeller.set(key, entry);
        }

        return Array.from(bySeller.values()).filter(item => item.channelIds.length > 1);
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

    private async findNonDefaultSellerChannelIds(
        ctx: RequestContext,
        sellerId: ID,
    ): Promise<ID[]> {
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const channels = await this.connection.getRepository(ctx, Channel).find({
            where: { sellerId },
        });
        return channels
            .filter(ch => String(ch.id) !== String(defaultChannel.id))
            .map(ch => ch.id);
    }

    private async findRolesScopedOnlyToChannels(
        ctx: RequestContext,
        channelIds: ID[],
    ): Promise<Role[]> {
        if (!channelIds.length) {
            return [];
        }
        const channelIdSet = new Set(channelIds.map(String));
        const allRoles = await this.connection.getRepository(ctx, Role).find({
            relations: { channels: true },
        });
        return allRoles.filter(role => {
            if (
                role.code === '__super_admin_role__' ||
                role.code === '__customer_role__'
            ) {
                return false;
            }
            const roleChannelIds = (role.channels ?? []).map(c => String(c.id));
            return (
                roleChannelIds.length > 0 &&
                roleChannelIds.every(id => channelIdSet.has(id))
            );
        });
    }

    private async findUsersWithRoleIds(
        ctx: RequestContext,
        roleIds: string[],
    ): Promise<User[]> {
        if (!roleIds.length) {
            return [];
        }
        return this.connection
            .getRepository(ctx, User)
            .createQueryBuilder('user')
            .innerJoin('user.roles', 'matchedRole', 'matchedRole.id IN (:...roleIds)', {
                roleIds,
            })
            .leftJoinAndSelect('user.roles', 'role')
            .getMany();
    }

    private async detachSellerChannelRolesAndSessions(
        ctx: RequestContext,
        channelIds: ID[],
    ): Promise<DetachedRoleSnapshot[]> {
        if (!channelIds.length) {
            return [];
        }
        const scopedRoles = await this.findRolesScopedOnlyToChannels(ctx, channelIds);
        if (!scopedRoles.length) {
            return [];
        }
        const scopedRoleIds = new Set(scopedRoles.map(r => String(r.id)));
        const affectedUsers = await this.findUsersWithRoleIds(
            ctx,
            Array.from(scopedRoleIds),
        );
        const snapshots: DetachedRoleSnapshot[] = [];

        for (const user of affectedUsers) {
            if (this.sessionService) {
                await this.sessionService.deleteSessionsByUser(ctx, user);
            }
            const removedIds: string[] = [];
            const keptRoles: Role[] = [];
            for (const role of user.roles ?? []) {
                if (scopedRoleIds.has(String(role.id))) {
                    removedIds.push(String(role.id));
                } else {
                    keptRoles.push(role);
                }
            }
            if (removedIds.length > 0) {
                user.roles = keptRoles;
                await this.connection.getRepository(ctx, User).save(user);
                snapshots.push({ userId: String(user.id), roleIds: removedIds });
            }
        }

        return snapshots;
    }

    private async restoreDetachedRolesFromAudit(
        ctx: RequestContext,
        sellerId: ID,
    ): Promise<number> {
        const latestSuspend = await this.connection
            .getRepository(ctx, SellerLifecycleAudit)
            .findOne({
                where: { sellerId, newStatus: SellerStatus.SUSPENDED },
                order: { createdAt: 'DESC' },
            });
        const rawSnapshots = latestSuspend?.metadata?.detachedRoles as
            | DetachedRoleSnapshot[]
            | undefined;
        if (!Array.isArray(rawSnapshots) || !rawSnapshots.length) {
            return 0;
        }

        let restoredTotal = 0;
        const userRepo = this.connection.getRepository(ctx, User);
        const roleRepo = this.connection.getRepository(ctx, Role);

        for (const snap of rawSnapshots) {
            const user = await userRepo.findOne({
                where: { id: snap.userId as any },
                relations: { roles: true },
            });
            if (!user) {
                continue;
            }
            const existingRoleIds = new Set((user.roles ?? []).map(r => String(r.id)));
            const missingIds = snap.roleIds.filter(id => !existingRoleIds.has(String(id)));
            if (!missingIds.length) {
                continue;
            }
            const rolesToAdd = await roleRepo.find({
                where: { id: In(missingIds as any[]) },
            });
            if (rolesToAdd.length) {
                user.roles = [...(user.roles ?? []), ...rolesToAdd];
                await userRepo.save(user);
                restoredTotal += rolesToAdd.length;
            }
        }

        return restoredTotal;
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

import { Inject, Injectable } from '@nestjs/common';
import {
    Channel,
    ChannelService,
    EntityNotFoundError,
    ForbiddenError,
    ID,
    RequestContext,
    Seller,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';

import { RAZORPAY_COMMERCE_PLUGIN_OPTIONS } from '../constants';
import { RazorpayMerchantAccount } from '../entities/razorpay-merchant-account.entity';
import { ResolvedRazorpayCommercePluginOptions } from '../razorpay-commerce.options';
import {
    DecryptedRazorpayCredentials,
    LinkedAccountStatus,
    RazorpayAccountStatus,
    RazorpayMode,
} from '../types';
import { CredentialCipherService } from './credential-cipher.service';
import { RazorpayHttpClient } from './razorpay-http.client';

export interface SellerRazorpayAccountView {
    id: ID;
    channelId: ID;
    sellerId: ID;
    mode: RazorpayMode;
    status: RazorpayAccountStatus;
    isEnabled: boolean;
    verified: boolean;
    verifiedAt: Date | null;
    maskedKeyId: string;
    hasWebhookSecret: boolean;
    linkedAccountId: string | null;
    linkedAccountStatus: LinkedAccountStatus;
    linkedAccountActivatedAt: Date | null;
    lastError: string | null;
    updatedAt: Date;
}

@Injectable()
export class RazorpayAccountService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly channelService: ChannelService,
        private readonly cipher: CredentialCipherService,
        private readonly httpClient: RazorpayHttpClient,
        @Inject(RAZORPAY_COMMERCE_PLUGIN_OPTIONS)
        private readonly options: ResolvedRazorpayCommercePluginOptions,
    ) {}

    getPlatformCredentials(): DecryptedRazorpayCredentials {
        if (!this.options.platformKeyId || !this.options.platformKeySecret) {
            throw new UserInputError(
                'Platform Razorpay credentials are not configured on this server.',
            );
        }
        const mode = this.options.platformKeyId.startsWith('rzp_live_')
            ? RazorpayMode.LIVE
            : RazorpayMode.TEST;
        return {
            keyId: this.options.platformKeyId,
            keySecret: this.options.platformKeySecret,
            webhookSecret: this.options.platformWebhookSecret,
            mode,
        };
    }

    getPlatformWebhookSecret(): string | undefined {
        return this.options.platformWebhookSecret;
    }

    async configureSellerAccount(
        ctx: RequestContext,
        input: {
            mode: RazorpayMode;
            keyId: string;
            keySecret: string;
            webhookSecret?: string | null;
        },
    ): Promise<SellerRazorpayAccountView> {
        const { seller, channel } = await this.requireSellerChannel(ctx);

        const trimmedKeyId = input.keyId.trim();
        const trimmedSecret = input.keySecret.trim();
        if (!trimmedKeyId || !trimmedSecret) {
            throw new UserInputError('Both keyId and keySecret are required.');
        }

        const expectedPrefix = input.mode === RazorpayMode.LIVE ? 'rzp_live_' : 'rzp_test_';
        if (!trimmedKeyId.startsWith(expectedPrefix)) {
            throw new UserInputError(
                `Razorpay ${input.mode} keyId must begin with ${expectedPrefix}.`,
            );
        }

        const encryptedKeySecret = await this.cipher.encrypt(trimmedSecret);
        const encryptedWebhookSecret = input.webhookSecret?.trim()
            ? await this.cipher.encrypt(input.webhookSecret.trim())
            : null;

        const saved = await this.connection.withTransaction(ctx, async txCtx => {
            const repo = this.connection.getRepository(txCtx, RazorpayMerchantAccount);
            const existing = await repo.findOne({
                where: { channelId: channel.id, mode: input.mode },
                relations: ['channels'],
            });

            const account =
                existing ??
                new RazorpayMerchantAccount({
                    channelId: channel.id,
                    sellerId: seller.id,
                    channels: [channel],
                    mode: input.mode,
                });

            account.keyId = trimmedKeyId;
            account.encryptedKeySecret = encryptedKeySecret;
            account.encryptedWebhookSecret = encryptedWebhookSecret;
            account.keyVersion = 'v1';
            account.verified = false;
            account.verifiedAt = null;
            account.isEnabled = false;
            account.status =
                input.mode === RazorpayMode.LIVE
                    ? RazorpayAccountStatus.LIVE_PENDING_VERIFY
                    : RazorpayAccountStatus.UNCONFIGURED;
            account.lastError = null;
            if (!account.channels?.some(ch => String(ch.id) === String(channel.id))) {
                account.channels = [channel];
            }

            const persisted = await repo.save(account);

            if (input.mode === RazorpayMode.LIVE) {
                await this.patchSellerReadinessFlags(txCtx, seller, {
                    liveCredentialsConfigured: true,
                    livePaymentsEnabled: false,
                });
            }

            return persisted;
        });

        return this.toView(saved);
    }

    async verifySellerAccount(
        ctx: RequestContext,
        mode: RazorpayMode,
    ): Promise<SellerRazorpayAccountView> {
        const { seller, channel } = await this.requireSellerChannel(ctx);
        const repo = this.connection.getRepository(ctx, RazorpayMerchantAccount);
        const account = await repo.findOne({
            where: { channelId: channel.id, mode },
        });
        if (!account) {
            throw new EntityNotFoundError('RazorpayMerchantAccount', `${channel.id}:${mode}`);
        }

        const decrypted = await this.cipher.decrypt(account.encryptedKeySecret);
        const webhookDecrypted = account.encryptedWebhookSecret
            ? await this.cipher.decrypt(account.encryptedWebhookSecret)
            : null;

        try {
            await this.httpClient.testCredentials({
                keyId: account.keyId,
                keySecret: decrypted.plaintext,
                webhookSecret: webhookDecrypted?.plaintext,
                mode: account.mode,
            });
        } catch (err) {
            account.verified = false;
            account.isEnabled = false;
            account.lastError =
                err instanceof Error ? err.message : 'Credential verification failed';
            await repo.save(account);
            throw new UserInputError(account.lastError);
        }

        const now = new Date();
        account.verified = true;
        account.verifiedAt = now;
        account.isEnabled = true;
        account.lastError = null;
        account.status =
            mode === RazorpayMode.LIVE
                ? RazorpayAccountStatus.LIVE_ACTIVE
                : RazorpayAccountStatus.TEST_VERIFIED;

        // Re-encrypt transparently if decrypted with the rotation fallback key.
        if (decrypted.usedPreviousKey) {
            account.encryptedKeySecret = await this.cipher.encrypt(decrypted.plaintext);
        }
        if (webhookDecrypted?.usedPreviousKey) {
            account.encryptedWebhookSecret = await this.cipher.encrypt(webhookDecrypted.plaintext);
        }

        const updated = await this.connection.withTransaction(ctx, async txCtx => {
            const saved = await this.connection
                .getRepository(txCtx, RazorpayMerchantAccount)
                .save(account);
            if (mode === RazorpayMode.TEST) {
                await this.patchSellerReadinessFlags(txCtx, seller, {
                    testIntegrationVerified: true,
                });
            } else {
                await this.patchSellerReadinessFlags(txCtx, seller, {
                    liveCredentialsConfigured: true,
                    livePaymentsEnabled: true,
                });
            }
            return saved;
        });

        return this.toView(updated);
    }

    async toggleSellerAccount(
        ctx: RequestContext,
        mode: RazorpayMode,
        enabled: boolean,
    ): Promise<SellerRazorpayAccountView> {
        const { seller, channel } = await this.requireSellerChannel(ctx);
        const repo = this.connection.getRepository(ctx, RazorpayMerchantAccount);
        const account = await repo.findOne({
            where: { channelId: channel.id, mode },
        });
        if (!account) {
            throw new EntityNotFoundError('RazorpayMerchantAccount', `${channel.id}:${mode}`);
        }
        if (enabled && !account.verified) {
            throw new UserInputError(
                'Credentials must pass verification before enabling checkout.',
            );
        }

        account.isEnabled = enabled;
        if (!enabled) {
            account.status = RazorpayAccountStatus.SUSPENDED;
        } else {
            account.status =
                mode === RazorpayMode.LIVE
                    ? RazorpayAccountStatus.LIVE_ACTIVE
                    : RazorpayAccountStatus.TEST_VERIFIED;
        }

        const updated = await this.connection.withTransaction(ctx, async txCtx => {
            const saved = await this.connection
                .getRepository(txCtx, RazorpayMerchantAccount)
                .save(account);
            if (mode === RazorpayMode.LIVE) {
                await this.patchSellerReadinessFlags(txCtx, seller, {
                    livePaymentsEnabled: enabled,
                });
            } else {
                await this.patchSellerReadinessFlags(txCtx, seller, {
                    testIntegrationVerified: enabled,
                });
            }
            return saved;
        });

        return this.toView(updated);
    }

    async getSellerAccountViewsForCurrentChannel(
        ctx: RequestContext,
    ): Promise<SellerRazorpayAccountView[]> {
        const { channel } = await this.requireSellerChannel(ctx);
        const rows = await this.connection.getRepository(ctx, RazorpayMerchantAccount).find({
            where: { channelId: channel.id },
            order: { mode: 'ASC' },
        });
        return rows.map(row => this.toView(row));
    }

    async getActiveSellerCredentialsForChannel(
        ctx: RequestContext,
        channelId: ID,
    ): Promise<DecryptedRazorpayCredentials> {
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        if (String(channelId) === String(defaultChannel.id)) {
            throw new ForbiddenError();
        }

        const repo = this.connection.getRepository(ctx, RazorpayMerchantAccount);
        const candidates = await repo.find({
            where: { channelId, isEnabled: true, verified: true },
        });

        // Prefer LIVE over TEST when both are enabled and verified.
        const selected =
            candidates.find(c => c.mode === RazorpayMode.LIVE) ??
            candidates.find(c => c.mode === RazorpayMode.TEST);

        if (!selected) {
            throw new UserInputError(
                'Seller storefront Razorpay credentials are not verified or enabled.',
            );
        }

        return this.decryptAccountCredentials(selected);
    }

    async getSellerWebhookSecretForChannel(
        ctx: RequestContext,
        channelId: ID,
    ): Promise<string | undefined> {
        const candidates = await this.connection
            .getRepository(ctx, RazorpayMerchantAccount)
            .find({
                where: { channelId },
            });
        const selected =
            candidates.find(c => c.mode === RazorpayMode.LIVE && c.encryptedWebhookSecret) ??
            candidates.find(c => Boolean(c.encryptedWebhookSecret));

        if (!selected?.encryptedWebhookSecret) {
            return undefined;
        }
        const decrypted = await this.cipher.decrypt(selected.encryptedWebhookSecret);
        return decrypted.plaintext;
    }

    /**
     * Registers or attaches a Razorpay Route linked account ID to a seller Channel (Platform ops).
     */
    async registerSellerLinkedAccount(
        ctx: RequestContext,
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
        const channel = await this.connection.getRepository(ctx, Channel).findOne({
            where: { id: input.sellerChannelId },
            relations: ['seller'],
        });
        if (!channel?.seller) {
            throw new EntityNotFoundError('SellerChannel', input.sellerChannelId);
        }

        let linkedAccountId = input.linkedAccountId?.trim() || null;
        let linkedStatus = LinkedAccountStatus.CREATED;

        if (!linkedAccountId && input.createRemotePayload) {
            const platformCreds = this.getPlatformCredentials();
            const remote = await this.httpClient.createLinkedAccount(platformCreds, {
                email: input.createRemotePayload.email,
                phone: input.createRemotePayload.phone,
                type: 'route',
                legal_business_name: input.createRemotePayload.legalBusinessName,
                business_type: input.createRemotePayload.businessType,
            });
            linkedAccountId = remote.id;
            linkedStatus = this.mapLinkedAccountStatus(remote.status);
        }

        if (!linkedAccountId) {
            throw new UserInputError(
                'Either linkedAccountId or createRemotePayload must be supplied.',
            );
        }

        const saved = await this.connection.withTransaction(ctx, async txCtx => {
            const repo = this.connection.getRepository(txCtx, RazorpayMerchantAccount);
            const existing = await repo.findOne({
                where: { channelId: channel.id },
                order: { mode: 'ASC' },
                relations: ['channels'],
            });

            const target =
                existing ??
                new RazorpayMerchantAccount({
                    channelId: channel.id,
                    sellerId: channel.seller!.id,
                    channels: [channel],
                    mode: RazorpayMode.LIVE,
                    status: RazorpayAccountStatus.UNCONFIGURED,
                    isEnabled: false,
                    verified: false,
                    keyId: 'route-linked-only',
                    encryptedKeySecret: await this.cipher.encrypt('route-linked-placeholder'),
                });

            target.linkedAccountId = linkedAccountId;
            target.linkedAccountStatus = linkedStatus;
            if (linkedStatus === LinkedAccountStatus.ACTIVATED) {
                target.linkedAccountActivatedAt = target.linkedAccountActivatedAt ?? new Date();
            }

            const persisted = await repo.save(target);
            const sellerRepo = this.connection.getRepository(txCtx, Seller);
            await sellerRepo.update(
                { id: channel.seller!.id },
                {
                    customFields: {
                        ...(channel.seller!.customFields ?? {}),
                        razorpayLinkedAccountId: linkedAccountId,
                    },
                },
            );
            return persisted;
        });

        return this.toView(saved);
    }

    async resolveSellerLinkedAccountForChannel(
        ctx: RequestContext,
        sellerChannelId: ID,
    ): Promise<{
        linkedAccountId: string;
        status: LinkedAccountStatus;
        activatedAt: Date | null;
    } | null> {
        const accounts = await this.connection
            .getRepository(ctx, RazorpayMerchantAccount)
            .find({
                where: { channelId: sellerChannelId },
            });
        const withLinked = accounts.find(a => Boolean(a.linkedAccountId));
        if (withLinked?.linkedAccountId) {
            return {
                linkedAccountId: withLinked.linkedAccountId,
                status: withLinked.linkedAccountStatus,
                activatedAt: withLinked.linkedAccountActivatedAt,
            };
        }

        const channel = await this.connection.getRepository(ctx, Channel).findOne({
            where: { id: sellerChannelId },
            relations: ['seller'],
        });
        const fallbackId = channel?.seller?.customFields?.razorpayLinkedAccountId;
        if (!fallbackId) {
            return null;
        }
        return {
            linkedAccountId: fallbackId,
            status: LinkedAccountStatus.ACTIVATED,
            activatedAt: null,
        };
    }

    async syncLinkedAccountStatus(
        ctx: RequestContext,
        sellerChannelId: ID,
    ): Promise<SellerRazorpayAccountView> {
        const repo = this.connection.getRepository(ctx, RazorpayMerchantAccount);
        const accounts = await repo.find({ where: { channelId: sellerChannelId } });
        const target = accounts.find(a => Boolean(a.linkedAccountId));
        if (!target?.linkedAccountId) {
            throw new EntityNotFoundError('RazorpayLinkedAccount', sellerChannelId);
        }

        const remote = await this.httpClient.fetchLinkedAccount(
            this.getPlatformCredentials(),
            target.linkedAccountId,
        );
        target.linkedAccountStatus = this.mapLinkedAccountStatus(remote.status);
        if (target.linkedAccountStatus === LinkedAccountStatus.ACTIVATED) {
            target.linkedAccountActivatedAt = target.linkedAccountActivatedAt ?? new Date();
        }
        const saved = await repo.save(target);
        return this.toView(saved);
    }

    private async decryptAccountCredentials(
        account: RazorpayMerchantAccount,
    ): Promise<DecryptedRazorpayCredentials> {
        const secret = await this.cipher.decrypt(account.encryptedKeySecret);
        const webhook = account.encryptedWebhookSecret
            ? await this.cipher.decrypt(account.encryptedWebhookSecret)
            : null;
        return {
            keyId: account.keyId,
            keySecret: secret.plaintext,
            webhookSecret: webhook?.plaintext,
            mode: account.mode,
        };
    }

    private mapLinkedAccountStatus(remoteStatus: string): LinkedAccountStatus {
        const normalized = remoteStatus.toLowerCase();
        if (normalized === 'activated') return LinkedAccountStatus.ACTIVATED;
        if (normalized === 'under_review') return LinkedAccountStatus.UNDER_REVIEW;
        if (normalized === 'needs_clarification') return LinkedAccountStatus.NEEDS_CLARIFICATION;
        if (normalized === 'suspended') return LinkedAccountStatus.SUSPENDED;
        return LinkedAccountStatus.CREATED;
    }

    private async requireSellerChannel(
        ctx: RequestContext,
    ): Promise<{ seller: Seller; channel: Channel }> {
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        if (String(ctx.channelId) === String(defaultChannel.id)) {
            throw new ForbiddenError();
        }
        const channel = await this.connection.getRepository(ctx, Channel).findOne({
            where: { id: ctx.channelId },
            relations: ['seller'],
        });
        if (!channel?.seller) {
            throw new EntityNotFoundError('Seller', ctx.channelId);
        }
        return { seller: channel.seller, channel };
    }

    private async patchSellerReadinessFlags(
        ctx: RequestContext,
        seller: Seller,
        patch: Partial<{
            testIntegrationVerified: boolean;
            liveCredentialsConfigured: boolean;
            livePaymentsEnabled: boolean;
        }>,
    ): Promise<void> {
        const merged = {
            ...(seller.customFields ?? {}),
            ...patch,
        };
        await this.connection
            .getRepository(ctx, Seller)
            .update({ id: seller.id }, { customFields: merged });
        seller.customFields = merged;
    }

    private toView(account: RazorpayMerchantAccount): SellerRazorpayAccountView {
        const keyId = account.keyId ?? '';
        const maskedKeyId =
            keyId.length > 10 ? `${keyId.slice(0, 10)}...${keyId.slice(-4)}` : keyId;
        return {
            id: account.id,
            channelId: account.channelId,
            sellerId: account.sellerId,
            mode: account.mode,
            status: account.status,
            isEnabled: account.isEnabled,
            verified: account.verified,
            verifiedAt: account.verifiedAt,
            maskedKeyId,
            hasWebhookSecret: Boolean(account.encryptedWebhookSecret),
            linkedAccountId: account.linkedAccountId,
            linkedAccountStatus: account.linkedAccountStatus,
            linkedAccountActivatedAt: account.linkedAccountActivatedAt,
            lastError: account.lastError,
            updatedAt: account.updatedAt,
        };
    }
}

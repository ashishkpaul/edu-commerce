import { Injectable, Optional } from '@nestjs/common';
import {
    AdministratorService,
    Channel,
    ChannelService,
    EntityNotFoundError,
    ID,
    RequestContext,
    RequestContextService,
    SettingsStoreService,
    TransactionalConnection,
    User,
    UserInputError,
} from '@vendure/core';

import { SellerStatus } from '../catalogue/service-classification';
import { SellerLifecycleAudit } from '../entities/seller-lifecycle-audit.entity';
import {
    DEFAULT_MARKETPLACE_QUOTAS,
    QUOTA_SETTING_KEYS,
} from '../fields/settings-store-fields';

export interface MarketplaceQuotaSettingsView {
    channelId: ID;
    freeRoomDailyMinutes: number;
    freeRoomMonthlyBudgetMinutes: number;
    maxBbbRoomsPerSeller: number;
    previewCapMinutes: number;
}

export interface UpdateMarketplaceQuotaSettingsInput {
    channelId?: ID | null;
    freeRoomDailyMinutes?: number;
    freeRoomMonthlyBudgetMinutes?: number;
    maxBbbRoomsPerSeller?: number;
    previewCapMinutes?: number;
}

@Injectable()
export class MarketplaceQuotaService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly channelService: ChannelService,
        private readonly settingsStoreService: SettingsStoreService,
        @Optional() private readonly requestContextService?: RequestContextService,
        @Optional() private readonly administratorService?: AdministratorService,
    ) {}

    async getQuotaSettings(
        ctx: RequestContext,
        channelId?: ID | null,
    ): Promise<MarketplaceQuotaSettingsView> {
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const targetChannel = channelId
            ? await this.resolveChannelOrThrow(ctx, channelId)
            : ctx.channel ?? defaultChannel;

        const targetCtx = await this.createChannelScopedCtx(ctx, targetChannel);
        const values = await this.readSettingsFromScope(targetCtx);

        // If reading a seller Channel that doesn't have an explicit override yet,
        // fall back to platform-default channel quota values before static defaults.
        let defaultValues: Partial<MarketplaceQuotaSettingsView> = {};
        if (String(targetChannel.id) !== String(defaultChannel.id)) {
            const defaultCtx = await this.createChannelScopedCtx(ctx, defaultChannel);
            defaultValues = await this.readSettingsFromScope(defaultCtx);
        }

        return {
            channelId: targetChannel.id,
            freeRoomDailyMinutes:
                values.freeRoomDailyMinutes ??
                defaultValues.freeRoomDailyMinutes ??
                DEFAULT_MARKETPLACE_QUOTAS.freeRoomDailyMinutes,
            freeRoomMonthlyBudgetMinutes:
                values.freeRoomMonthlyBudgetMinutes ??
                defaultValues.freeRoomMonthlyBudgetMinutes ??
                DEFAULT_MARKETPLACE_QUOTAS.freeRoomMonthlyBudgetMinutes,
            maxBbbRoomsPerSeller:
                values.maxBbbRoomsPerSeller ??
                defaultValues.maxBbbRoomsPerSeller ??
                DEFAULT_MARKETPLACE_QUOTAS.maxBbbRoomsPerSeller,
            previewCapMinutes:
                values.previewCapMinutes ??
                defaultValues.previewCapMinutes ??
                DEFAULT_MARKETPLACE_QUOTAS.previewCapMinutes,
        };
    }

    async updateQuotaSettings(
        ctx: RequestContext,
        input: UpdateMarketplaceQuotaSettingsInput,
    ): Promise<MarketplaceQuotaSettingsView> {
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const targetChannel = input.channelId
            ? await this.resolveChannelOrThrow(ctx, input.channelId)
            : defaultChannel;

        const previous = await this.getQuotaSettings(ctx, targetChannel.id);
        const patch: Record<string, any> = {};

        if (input.freeRoomDailyMinutes !== undefined) {
            patch[QUOTA_SETTING_KEYS.freeRoomDailyMinutes] = input.freeRoomDailyMinutes;
        }
        if (input.freeRoomMonthlyBudgetMinutes !== undefined) {
            patch[QUOTA_SETTING_KEYS.freeRoomMonthlyBudgetMinutes] =
                input.freeRoomMonthlyBudgetMinutes;
        }
        if (input.maxBbbRoomsPerSeller !== undefined) {
            patch[QUOTA_SETTING_KEYS.maxBbbRoomsPerSeller] = input.maxBbbRoomsPerSeller;
        }
        if (input.previewCapMinutes !== undefined) {
            patch[QUOTA_SETTING_KEYS.previewCapMinutes] = input.previewCapMinutes;
        }

        if (Object.keys(patch).length === 0) {
            throw new UserInputError('At least one quota field must be supplied.');
        }

        const targetCtx = await this.createChannelScopedCtx(ctx, targetChannel);
        const results = await this.settingsStoreService.setMany(targetCtx, patch);
        const failed = results.filter(r => !r.result);
        if (failed.length > 0) {
            throw new UserInputError(
                failed.map(f => `${f.key}: ${f.error ?? 'validation failed'}`).join('; '),
            );
        }

        const updated = await this.getQuotaSettings(ctx, targetChannel.id);

        const actorAdmin = this.administratorService
            ? await this.administratorService.resolveActorAdministrator(ctx)
            : undefined;
        await this.connection.getRepository(ctx, SellerLifecycleAudit).save(
            new SellerLifecycleAudit({
                sellerId: targetChannel.sellerId ?? 0,
                channelId: targetChannel.id,
                actorAdministratorId: actorAdmin?.id ?? null,
                actorType: 'PORTAL_ADMIN',
                previousStatus: null,
                newStatus: SellerStatus.ACTIVE,
                reason: 'Updated marketplace BBB quota settings',
                metadata: {
                    previousQuotas: previous,
                    updatedQuotas: updated,
                },
            }),
        );

        return updated;
    }

    private async readSettingsFromScope(
        ctx: RequestContext,
    ): Promise<Partial<MarketplaceQuotaSettingsView>> {
        const raw = await this.settingsStoreService.getMany(ctx, [
            QUOTA_SETTING_KEYS.freeRoomDailyMinutes,
            QUOTA_SETTING_KEYS.freeRoomMonthlyBudgetMinutes,
            QUOTA_SETTING_KEYS.maxBbbRoomsPerSeller,
            QUOTA_SETTING_KEYS.previewCapMinutes,
        ]);

        const asNum = (val: unknown): number | undefined =>
            typeof val === 'number' && Number.isFinite(val) ? val : undefined;

        return {
            freeRoomDailyMinutes: asNum(raw[QUOTA_SETTING_KEYS.freeRoomDailyMinutes]),
            freeRoomMonthlyBudgetMinutes: asNum(
                raw[QUOTA_SETTING_KEYS.freeRoomMonthlyBudgetMinutes],
            ),
            maxBbbRoomsPerSeller: asNum(raw[QUOTA_SETTING_KEYS.maxBbbRoomsPerSeller]),
            previewCapMinutes: asNum(raw[QUOTA_SETTING_KEYS.previewCapMinutes]),
        };
    }

    private async resolveChannelOrThrow(
        ctx: RequestContext,
        channelId: ID,
    ): Promise<Channel> {
        const channel = await this.connection.getRepository(ctx, Channel).findOne({
            where: { id: channelId },
        });
        if (!channel) {
            throw new EntityNotFoundError('Channel', channelId);
        }
        return channel;
    }

    private async createChannelScopedCtx(
        sourceCtx: RequestContext,
        channel: Channel,
    ): Promise<RequestContext> {
        if (String(sourceCtx.channelId) === String(channel.id)) {
            return sourceCtx;
        }
        if (this.requestContextService) {
            const activeUserId = sourceCtx.activeUserId ?? sourceCtx.session?.user?.id;
            const user = activeUserId
                ? (await this.connection.getRepository(sourceCtx, User).findOne({
                      where: { id: activeUserId },
                      relations: { roles: { channels: true } },
                  })) ?? undefined
                : undefined;
            return this.requestContextService.create({
                apiType: sourceCtx.apiType,
                channelOrToken: channel,
                user,
                languageCode: sourceCtx.languageCode,
            });
        }
        return Object.assign(Object.create(sourceCtx), {
            channel,
            channelId: channel.id,
        });
    }
}

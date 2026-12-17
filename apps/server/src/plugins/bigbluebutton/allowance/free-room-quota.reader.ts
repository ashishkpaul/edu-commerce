import { Injectable } from '@nestjs/common';
import {
    Channel,
    ChannelService,
    ID,
    RequestContext,
    RequestContextService,
    SettingsStoreService,
    TransactionalConnection,
} from '@vendure/core';

import {
    DEFAULT_FREE_ROOM_DAILY_MINUTES,
    DEFAULT_FREE_ROOM_MONTHLY_BUDGET_MINUTES,
    MARKETPLACE_QUOTA_KEYS,
} from '../../../contracts';

export interface FreeRoomCaps {
    dailySeconds: number;
    monthlySeconds: number;
}

const asMinutes = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined;

/**
 * Reads the free-room caps the portal sets in the Dashboard (ADR-005). The seller Channel's own value wins,
 * then the Default Channel's, then the built-in default. A cap of 0 is a real value: it closes the room.
 * This plugin never writes these settings.
 */
@Injectable()
export class FreeRoomQuotaReader {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly channelService: ChannelService,
        private readonly settingsStore: SettingsStoreService,
        private readonly requestContextService: RequestContextService,
    ) {}

    async capsFor(ctx: RequestContext, channelId: ID): Promise<FreeRoomCaps> {
        const own = await this.read(await this.ctxForChannel(ctx, channelId));
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const fallback =
            own.daily !== undefined && own.monthly !== undefined
                ? {}
                : String(defaultChannel.id) === String(channelId)
                  ? {}
                  : await this.read(await this.ctxForChannel(ctx, defaultChannel.id));
        const daily = own.daily ?? (fallback as { daily?: number }).daily ?? DEFAULT_FREE_ROOM_DAILY_MINUTES;
        const monthly =
            own.monthly ?? (fallback as { monthly?: number }).monthly ?? DEFAULT_FREE_ROOM_MONTHLY_BUDGET_MINUTES;
        return { dailySeconds: daily * 60, monthlySeconds: monthly * 60 };
    }

    private async read(ctx: RequestContext): Promise<{ daily?: number; monthly?: number }> {
        const raw = await this.settingsStore.getMany(ctx, [
            MARKETPLACE_QUOTA_KEYS.freeRoomDailyMinutes,
            MARKETPLACE_QUOTA_KEYS.freeRoomMonthlyBudgetMinutes,
        ]);
        return {
            daily: asMinutes(raw[MARKETPLACE_QUOTA_KEYS.freeRoomDailyMinutes]),
            monthly: asMinutes(raw[MARKETPLACE_QUOTA_KEYS.freeRoomMonthlyBudgetMinutes]),
        };
    }

    private async ctxForChannel(ctx: RequestContext, channelId: ID): Promise<RequestContext> {
        if (String(ctx.channelId) === String(channelId)) {
            return ctx;
        }
        const channel = await this.connection.getRepository(ctx, Channel).findOne({ where: { id: channelId } });
        if (!channel) {
            throw new Error(`Channel ${String(channelId)} not found`);
        }
        return this.requestContextService.create({ apiType: 'admin', channelOrToken: channel });
    }
}

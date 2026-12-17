import { Injectable } from '@nestjs/common';
import { Channel, ID, Logger, RequestContext, TransactionalConnection } from '@vendure/core';
import { randomBytes } from 'crypto';

import { BbbRoomKind, BbbRoomState } from '../bbb.types';
import { loggerCtx } from '../constants';
import { BbbRoom } from '../entities/bbb-room.entity';

export const FREE_ROOM_NAME = 'Free room';

/**
 * Creates the seller's single free room (ADR-005). It is only a database row: BBB has no room to create ahead of
 * time, the meeting is created on the first join. So this works whether or not BBB is reachable, and it is safe to
 * call twice, even at the same time: the partial unique index lets one insert win and the others do nothing.
 */
@Injectable()
export class BbbFreeRoomService {
    constructor(private readonly connection: TransactionalConnection) {}

    async ensureFreeRoom(ctx: RequestContext, channelId: ID): Promise<BbbRoom> {
        const repo = this.connection.getRepository(ctx, BbbRoom);
        const existing = await repo.findOne({ where: { channelId, kind: BbbRoomKind.FREE } });
        if (existing) {
            return existing;
        }
        await repo
            .createQueryBuilder()
            .insert()
            .into(BbbRoom)
            .values({
                channelId,
                kind: BbbRoomKind.FREE,
                name: FREE_ROOM_NAME,
                roomUid: `r${randomBytes(12).toString('hex')}`,
                state: BbbRoomState.IDLE,
            })
            .orIgnore()
            .execute();
        return (await repo.findOneOrFail({ where: { channelId, kind: BbbRoomKind.FREE } })) as BbbRoom;
    }

    /**
     * Gives a free room to every active seller Channel that has none: the safety net for a missed
     * `SellerProvisionedEvent` (a crash between commit and delivery). Returns how many rooms it created.
     */
    async backfill(ctx: RequestContext, limit = 200): Promise<number> {
        const channels = await this.connection
            .getRepository(ctx, Channel)
            .createQueryBuilder('channel')
            .innerJoin('channel.seller', 'seller')
            .where('seller.customFields.status = :status', { status: 'ACTIVE' })
            .andWhere(
                `NOT EXISTS (SELECT 1 FROM bbb_room room WHERE room."channelId" = channel.id AND room.kind = :kind)`,
                { kind: BbbRoomKind.FREE },
            )
            .orderBy('channel.id', 'ASC')
            .take(limit)
            .getMany();
        let created = 0;
        for (const channel of channels) {
            try {
                await this.ensureFreeRoom(ctx, channel.id);
                created++;
            } catch (error) {
                Logger.warn(`Could not create the free room for Channel ${String(channel.id)}: ${(error as Error).message}`, loggerCtx);
            }
        }
        if (created > 0) {
            Logger.info(`Created ${created} missing free room(s)`, loggerCtx);
        }
        return created;
    }
}

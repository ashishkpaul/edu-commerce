import { Injectable } from '@nestjs/common';
import { ID, RequestContext, TransactionalConnection } from '@vendure/core';
import { createHash, randomBytes } from 'crypto';
import { IsNull } from 'typeorm';

import { BBB_INVITE_MAX_USES, BBB_INVITE_TTL_HOURS } from '../constants';
import { BbbRoomInvite } from '../entities/bbb-room-invite.entity';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface IssuedInvite {
    /** Shown once. Only its hash is stored. */
    token: string;
    expiresAt: Date;
    maxUses: number;
}

export function hashInviteToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function isUsableInvite(invite: BbbRoomInvite | null | undefined, now: Date): invite is BbbRoomInvite {
    return Boolean(
        invite && !invite.revokedAt && invite.expiresAt.getTime() > now.getTime() && invite.useCount < invite.maxUses,
    );
}

/** Creates, finds and spends invite links for a free room's one attendee. */
@Injectable()
export class BbbInviteService {
    constructor(private readonly connection: TransactionalConnection) {}

    /** Revokes the room's other invites and issues a new one, in one transaction. */
    async issue(ctx: RequestContext, room: { id: ID; channelId: ID }, createdByUserId: ID | null, now: Date = new Date()): Promise<IssuedInvite> {
        const token = randomBytes(32).toString('base64url');
        const expiresAt = new Date(now.getTime() + BBB_INVITE_TTL_HOURS * 3_600_000);
        await this.connection.withTransaction(ctx, async txCtx => {
            const repo = this.connection.getRepository(txCtx, BbbRoomInvite);
            await repo.update({ roomId: room.id, revokedAt: IsNull() }, { revokedAt: now });
            await repo.save(
                new BbbRoomInvite({
                    roomId: room.id,
                    channelId: room.channelId,
                    tokenHash: hashInviteToken(token),
                    expiresAt,
                    revokedAt: null,
                    useCount: 0,
                    maxUses: BBB_INVITE_MAX_USES,
                    createdByUserId,
                }),
            );
        });
        return { token, expiresAt, maxUses: BBB_INVITE_MAX_USES };
    }

    /** Returns the invite for a token, or null for a malformed or unknown one. Does not check expiry. */
    async find(ctx: RequestContext, token: string): Promise<BbbRoomInvite | null> {
        if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return null;
        return (await this.connection.getRepository(ctx, BbbRoomInvite).findOne({ where: { tokenHash: hashInviteToken(token) } })) ?? null;
    }

    /**
     * Spends one use. The conditions are part of the UPDATE, so two people racing on the last use cannot both win.
     * Returns false when the invite is no longer usable.
     */
    async spend(ctx: RequestContext, inviteId: ID, now: Date = new Date()): Promise<boolean> {
        const result = await this.connection
            .getRepository(ctx, BbbRoomInvite)
            .createQueryBuilder()
            .update(BbbRoomInvite)
            .set({ useCount: () => '"useCount" + 1' })
            .where('id = :id', { id: inviteId })
            .andWhere('"revokedAt" IS NULL')
            .andWhere('"expiresAt" > :now', { now })
            .andWhere('"useCount" < "maxUses"')
            .execute();
        return (result.affected ?? 0) === 1;
    }
}

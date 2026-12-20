import { Injectable } from '@nestjs/common';
import { Logger, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';

import { BbbRoomKind } from '../bbb.types';
import { loggerCtx } from '../constants';
import { BbbRoom } from '../entities/bbb-room.entity';
import { MIN_MEETING_SECONDS } from '../provisioning/bbb-free-meeting.service';
import { BbbScopeService } from '../services/bbb-scope.service';
import { canManageInvites } from './bbb-room-access.policy';
import { denyMessage } from './bbb-room-access.service';
import { BbbSellerGateService } from './bbb-seller-gate.service';

export interface RoomAvailabilityInput {
    availableFrom?: Date | null;
    availableUntil?: Date | null;
}

/**
 * The seller's optional availability window for its own room. It only limits when a new meeting can start and
 * when a running one ends; it never starts anything (DEC-089). The room is taken from the active Channel, never
 * from the client, and the same seller-readiness gate as invites applies, so a suspended seller cannot change it.
 */
@Injectable()
export class BbbRoomAvailabilityService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly scopes: BbbScopeService,
        private readonly gate: BbbSellerGateService,
    ) {}

    async set(ctx: RequestContext, input: RoomAvailabilityInput, now: Date = new Date()): Promise<void> {
        const scope = await this.scopes.scope(ctx);
        const repo = this.connection.getRepository(ctx, BbbRoom);
        const room = scope.platform ? null : await repo.findOne({ where: { channelId: scope.channelId, kind: BbbRoomKind.FREE } });
        const sellerCanUseBbb = scope.platform ? false : await this.gate.canUseBbb(ctx, scope.channelId);
        const decision = canManageInvites({
            platformView: scope.platform,
            sellerCanUseBbb,
            room: room ? { state: room.state } : null,
        });
        if (decision.outcome === 'DENY' || !room) {
            throw new UserInputError(denyMessage(decision.reason));
        }

        const from = validDate(input.availableFrom, 'The opening time');
        const until = validDate(input.availableUntil, 'The closing time');
        if (until && until.getTime() <= now.getTime()) {
            throw new UserInputError('The closing time must be in the future.');
        }
        if (from && until && until.getTime() - from.getTime() < MIN_MEETING_SECONDS * 1000) {
            throw new UserInputError('The closing time must be at least a minute after the opening time.');
        }

        // A plain update: the window is not part of the room's state machine, so it does not touch `version`.
        // The row lock the update takes also queues it behind a meeting reservation that is in progress.
        await repo.update({ id: room.id }, { availableFrom: from, availableUntil: until });
        Logger.verbose(`Availability window ${from || until ? 'set' : 'cleared'} for room ${String(room.id)}`, loggerCtx);
    }
}

function validDate(value: Date | null | undefined, label: string): Date | null {
    if (value === null || value === undefined) return null;
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
        throw new UserInputError(`${label} is not a valid date and time.`);
    }
    return value;
}

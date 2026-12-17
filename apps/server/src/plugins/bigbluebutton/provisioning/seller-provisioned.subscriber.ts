import { Injectable, OnModuleInit } from '@nestjs/common';
import { EventBus, Logger, RequestContextService } from '@vendure/core';

import { SellerProvisionedEvent } from '../../../contracts';
import { loggerCtx } from '../constants';
import { BbbFreeRoomService } from './bbb-free-room.service';

/**
 * Gives a newly provisioned seller its free room (ADR-005). Vendure delivers `SellerProvisionedEvent` only after
 * the provisioning transaction has committed, so a failure here can never undo the seller. A missed event is
 * healed by the backfill task. Works from a fresh context, not the event's, whose transaction is already closed.
 */
@Injectable()
export class SellerProvisionedFreeRoomSubscriber implements OnModuleInit {
    constructor(
        private readonly eventBus: EventBus,
        private readonly requestContextService: RequestContextService,
        private readonly freeRooms: BbbFreeRoomService,
    ) {}

    onModuleInit(): void {
        this.eventBus.ofType(SellerProvisionedEvent).subscribe(event => {
            void this.handle(event.payload.channelId);
        });
    }

    private async handle(channelId: unknown): Promise<void> {
        try {
            const ctx = await this.requestContextService.create({ apiType: 'admin' });
            await this.freeRooms.ensureFreeRoom(ctx, channelId as never);
        } catch (error) {
            Logger.warn(`Could not create the free room for Channel ${String(channelId)}: ${(error as Error).message}`, loggerCtx);
        }
    }
}

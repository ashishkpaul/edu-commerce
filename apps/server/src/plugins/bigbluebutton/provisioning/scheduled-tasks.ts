import { RequestContextService, ScheduledTask } from '@vendure/core';

import { BbbFreeRoomService } from './bbb-free-room.service';
import { BbbMeetingProvisionerService } from './bbb-meeting-provisioner.service';

export const bbbFreeRoomBackfillScheduledTask = new ScheduledTask({
    id: 'bbb-free-room-backfill',
    description: 'Creates the free room for any active seller Channel that has none (a missed SellerProvisionedEvent)',
    schedule: cron => cron.every(10).minutes(),
    timeout: 60_000,
    preventOverlap: true,
    async execute({ injector }) {
        const ctx = await injector.get(RequestContextService).create({ apiType: 'admin' });
        return injector.get(BbbFreeRoomService).backfill(ctx);
    },
});

export const bbbMeetingRecoveryScheduledTask = new ScheduledTask({
    id: 'bbb-meeting-recovery',
    description: 'Requeues meetings stuck before BBB confirmed them and releases the reserved time of failed meetings',
    schedule: cron => cron.every(1).minutes(),
    timeout: 60_000,
    preventOverlap: true,
    async execute({ injector }) {
        const ctx = await injector.get(RequestContextService).create({ apiType: 'admin' });
        return injector.get(BbbMeetingProvisionerService).recover(ctx);
    },
});

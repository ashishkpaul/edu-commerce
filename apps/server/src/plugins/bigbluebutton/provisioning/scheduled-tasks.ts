import { RequestContextService, ScheduledTask } from '@vendure/core';

import { BbbCallbackService } from '../callback/bbb-callback.service';
import { BbbReconciliationService } from '../completion/bbb-reconciliation.service';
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

export const bbbMeetingReconciliationScheduledTask = new ScheduledTask({
    id: 'bbb-meeting-reconciliation',
    description: 'Completes running meetings whose end BigBlueButton confirms, and finishes saved end callbacks that were not processed',
    schedule: cron => cron.every(1).minutes(),
    timeout: 60_000,
    preventOverlap: true,
    async execute({ injector }) {
        const ctx = await injector.get(RequestContextService).create({ apiType: 'admin' });
        const retried = await injector.get(BbbCallbackService).retryPending(ctx);
        const reconciled = await injector.get(BbbReconciliationService).run(ctx);
        return { ...retried, ...reconciled };
    },
});

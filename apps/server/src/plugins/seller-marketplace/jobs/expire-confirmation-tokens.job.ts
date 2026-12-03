import { Logger, ScheduledTask } from '@vendure/core';

import { PostpaidDisputeService } from '../enquiries/postpaid-dispute.service';

const loggerCtx = 'ConfirmationTokenExpiryJob';

export const expireConfirmationTokensScheduledTask = new ScheduledTask({
    id: 'seller-marketplace-expire-confirmation-tokens',
    description: 'Clears expired buyer postpaid completion confirmation tokens',
    schedule: '15 * * * *',
    timeout: 60_000,
    preventOverlap: true,
    execute: async ({ injector }) => {
        const disputeService = injector.get(PostpaidDisputeService);
        const expiredCount = await disputeService.expireStaleConfirmationTokens();
        if (expiredCount > 0) {
            Logger.info(`Closed ${expiredCount} expired buyer confirmation enquiries`, loggerCtx);
        }
        return { expiredCount };
    },
});

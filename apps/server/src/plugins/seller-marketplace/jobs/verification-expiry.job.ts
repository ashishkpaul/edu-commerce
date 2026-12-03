import { Logger, ScheduledTask } from '@vendure/core';

import { SellerVerificationService } from '../onboarding/seller-verification.service';

const loggerCtx = 'SellerVerificationExpiryJob';

export const verificationExpiryScheduledTask = new ScheduledTask({
    id: 'seller-marketplace-expire-verification-tokens',
    description: 'Expires unconsumed seller contact email and phone OTP verification tokens',
    schedule: '0 * * * *',
    timeout: 60_000,
    preventOverlap: true,
    execute: async ({ injector }) => {
        const verificationService = injector.get(SellerVerificationService);
        const expiredCount = await verificationService.expireStaleVerificationTokens();
        if (expiredCount > 0) {
            Logger.info(`Expired ${expiredCount} stale seller verification tokens`, loggerCtx);
        }
        return { expiredCount };
    },
});

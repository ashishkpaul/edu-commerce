import { Logger, ScheduledTask } from '@vendure/core';

import { SellerVerificationService } from '../onboarding/seller-verification.service';

const loggerCtx = 'SellerApplicationExpiryJob';

/**
 * Scheduled task (P1-2 / ADR-008):
 * 1) Marks expired PENDING_OTP seller applications as EXPIRED and clears otpHash.
 * 2) Purges EXPIRED / REJECTED applications past the configured retention window.
 */
export const applicationExpiryScheduledTask = new ScheduledTask({
    id: 'seller-marketplace-expire-and-purge-applications',
    description: 'Expires timed-out seller applications and purges stale expired/rejected records',
    schedule: '30 * * * *',
    timeout: 60_000,
    preventOverlap: true,
    execute: async ({ injector }) => {
        const verificationService = injector.get(SellerVerificationService);
        const { expiredCount, purgedCount } =
            await verificationService.expireAndPurgeSellerApplications();
        if (expiredCount > 0 || purgedCount > 0) {
            Logger.info(
                `Seller application maintenance: expired=${expiredCount}, purged=${purgedCount}`,
                loggerCtx,
            );
        }
        return { expiredCount, purgedCount };
    },
});

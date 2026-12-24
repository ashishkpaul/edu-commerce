import { Logger, ScheduledTask } from '@vendure/core';

import { SellerProvisioningService } from '../onboarding/seller-provisioning.service';
import { SellerVerificationService } from '../onboarding/seller-verification.service';

const loggerCtx = 'SingleChannelInvariantTask';

/**
 * ADR-001 §1: exactly one primary seller Channel per Seller. The rule is enforced when Channels are
 * created, but a Channel added by hand in the native Channel editor would break it without any
 * signal until someone ran `singleChannelOwnershipViolations`. This task runs that check daily and
 * writes an error line per violating Seller so log alerting can pick it up. It only reads and
 * logs: it never changes Sellers, Channels or Roles.
 */
export const singleChannelInvariantScheduledTask = new ScheduledTask({
    id: 'seller-marketplace-check-single-channel-invariant',
    description: 'Logs an error for each Seller that owns more than one Channel (ADR-001 §1)',
    schedule: '15 3 * * *',
    timeout: 5 * 60_000,
    preventOverlap: true,
    execute: async ({ injector }) => {
        const provisioning = injector.get(SellerProvisioningService);
        const verification = injector.get(SellerVerificationService);
        const ctx = await provisioning.createSystemContext();
        const violations = await verification.reconcileSingleChannelPerSeller(ctx);
        for (const violation of violations) {
            Logger.error(
                `ADR-001 single-channel invariant violated: seller ${violation.sellerId} owns ${violation.channelIds.length} channels (${violation.channelIds.join(', ')})`,
                loggerCtx,
            );
        }
        if (violations.length === 0) {
            Logger.verbose('Single-channel invariant holds for every seller', loggerCtx);
        }
        return { violationCount: violations.length };
    },
});

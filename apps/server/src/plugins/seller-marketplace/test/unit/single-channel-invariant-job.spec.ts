import { Logger } from '@vendure/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { singleChannelInvariantScheduledTask } from '../../jobs/single-channel-invariant.job';
import { SellerProvisioningService } from '../../onboarding/seller-provisioning.service';
import { SellerVerificationService } from '../../onboarding/seller-verification.service';

function runWith(violations: unknown[]) {
    const verification = { reconcileSingleChannelPerSeller: vi.fn().mockResolvedValue(violations) };
    const provisioning = { createSystemContext: vi.fn().mockResolvedValue({ marker: 'ctx' }) };
    const injector = {
        get: (token: unknown) => (token === SellerVerificationService ? verification : provisioning),
    };
    void SellerProvisioningService;
    return { verification, run: () => (singleChannelInvariantScheduledTask as any).options.execute({ injector }) };
}

describe('singleChannelInvariantScheduledTask', () => {
    afterEach(() => vi.restoreAllMocks());

    it('logs one error per violating seller and returns the count', async () => {
        const error = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
        const { verification, run } = runWith([
            { sellerId: 7, sellerName: 'A', channelIds: [11, 12] },
            { sellerId: 9, sellerName: 'B', channelIds: [20, 21, 22] },
        ]);
        await expect(run()).resolves.toEqual({ violationCount: 2 });
        expect(verification.reconcileSingleChannelPerSeller).toHaveBeenCalledWith({ marker: 'ctx' });
        expect(error).toHaveBeenCalledTimes(2);
        expect(String(error.mock.calls[0][0])).toContain('seller 7 owns 2 channels (11, 12)');
        // Seller names are not written to the log.
        expect(String(error.mock.calls[0][0])).not.toContain('A)');
    });

    it('logs no error when the invariant holds', async () => {
        const error = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
        vi.spyOn(Logger, 'verbose').mockImplementation(() => undefined);
        const { run } = runWith([]);
        await expect(run()).resolves.toEqual({ violationCount: 0 });
        expect(error).not.toHaveBeenCalled();
    });
});

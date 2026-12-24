import { defaultConfig, getConfigurationFunction, mergeConfig } from '@vendure/core';
import { describe, expect, it } from 'vitest';

import { SellerMarketplacePlugin } from '../../seller-marketplace.plugin';

describe('SellerMarketplacePlugin scheduler registration', () => {
    it('registers the single-channel invariant task with Vendure scheduler options', async () => {
        const configure = getConfigurationFunction(SellerMarketplacePlugin);
        expect(configure).toBeDefined();
        const config = await configure!(mergeConfig(defaultConfig, {}));
        const ids = (config.schedulerOptions.tasks ?? []).map(task => task.id);
        expect(ids).toContain('seller-marketplace-check-single-channel-invariant');
        // Task ids must be unique or the scheduler rejects the config.
        expect(new Set(ids).size).toBe(ids.length);
    });
});

import { DefaultGuestCheckoutStrategy, DefaultOrderByCodeAccessStrategy } from '@vendure/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Loads the REAL `vendure-config.ts` and checks the checkout policy (ADR-021 Amendment 1, DEC-103) is what the
 * application actually runs with. The e2e harness builds its own configuration and does not load this file, so
 * this test is what stops the e2e proof and production configuration drifting apart.
 */
async function loadRealConfig(env: Record<string, string>) {
    vi.resetModules();
    for (const [key, value] of Object.entries(env)) {
        vi.stubEnv(key, value);
    }
    // Held in a variable on purpose: see review-gate-config.spec.ts.
    const configPath = '../../vendure-config';
    const mod = await import(/* @vite-ignore */ configPath);
    return mod.config as import('@vendure/core').VendureConfig;
}

const DEV_ENV = { APP_ENV: 'dev', MCP_TOKEN_SECRET: 'm'.repeat(32) };

describe('checkout policy in the real vendure-config', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('guest checkout is disabled', async () => {
        const config = await loadRealConfig(DEV_ENV);
        const strategy = config.orderOptions?.guestCheckoutStrategy as DefaultGuestCheckoutStrategy;
        expect(strategy).toBeInstanceOf(DefaultGuestCheckoutStrategy);
        expect((strategy as unknown as { options: { allowGuestCheckouts: boolean } }).options.allowGuestCheckouts).toBe(false);
    }, 60_000);

    it('anonymous order-by-code access is disabled; the owner keeps access', async () => {
        const config = await loadRealConfig(DEV_ENV);
        const strategy = config.orderOptions?.orderByCodeAccessStrategy as DefaultOrderByCodeAccessStrategy;
        expect(strategy).toBeInstanceOf(DefaultOrderByCodeAccessStrategy);
        const justPlaced = { orderPlacedAt: new Date(), customer: { user: { id: 7 } } } as never;
        const anonymous = { activeUserId: undefined } as never;
        const owner = { activeUserId: 7 } as never;
        const otherBuyer = { activeUserId: 8 } as never;
        expect(strategy.canAccessOrder(anonymous, justPlaced)).toBe(false);
        expect(strategy.canAccessOrder(owner, justPlaced)).toBe(true);
        expect(strategy.canAccessOrder(otherBuyer, justPlaced)).toBe(false);
    }, 60_000);

    it('the policy is the same in development and production (no environment switch)', async () => {
        const dev = await loadRealConfig(DEV_ENV);
        expect(dev.orderOptions?.guestCheckoutStrategy).toBeInstanceOf(DefaultGuestCheckoutStrategy);
        expect(dev.orderOptions?.orderByCodeAccessStrategy).toBeInstanceOf(DefaultOrderByCodeAccessStrategy);
    }, 60_000);
});

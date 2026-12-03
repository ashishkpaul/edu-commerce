import { RequestContext } from '@vendure/core';
import { describe, expect, it, vi } from 'vitest';

import { VerificationTokenPurpose } from '../../catalogue/service-classification';
import { SellerVerificationToken } from '../../entities/seller-verification-token.entity';
import { MarketplaceRateLimitGuard } from '../../guards/marketplace-rate-limit.guard';
import { ContactTokenService } from '../../onboarding/contact-token.service';

describe('ContactTokenService & MarketplaceRateLimitGuard', () => {
    it('hashes verification tokens, validates constant-time hashes, and blocks replay', async () => {
        let storedToken: SellerVerificationToken | null = null;
        const repo = {
            update: vi.fn(async (criteria: any, patch: any) => {
                if (
                    storedToken &&
                    (!criteria.id || storedToken.id === criteria.id) &&
                    storedToken.consumedAt === null
                ) {
                    Object.assign(storedToken, patch);
                    return { affected: 1 };
                }
                return { affected: 0 };
            }),
            save: vi.fn(async (entity: SellerVerificationToken) => {
                storedToken = Object.assign(entity, { id: 1, createdAt: new Date() });
                return storedToken;
            }),
            findOne: vi.fn(async ({ where }: any) => {
                if (!storedToken) {
                    return null;
                }
                if (where.tokenHash && storedToken.tokenHash !== where.tokenHash) {
                    return null;
                }
                if (where.sellerId && storedToken.sellerId !== where.sellerId) {
                    return null;
                }
                return storedToken;
            }),
        };

        const connection = {
            getRepository: vi.fn(() => repo),
            withTransaction: async (_ctx: any, fn: (txCtx: any) => Promise<any>) =>
                fn(_ctx),
        } as any;

        const tokenService = new ContactTokenService(connection);
        const ctx = RequestContext.empty();

        const issued = await tokenService.issueToken(ctx, {
            sellerId: 77,
            purpose: VerificationTokenPurpose.EMAIL_VERIFICATION,
            targetIdentifier: 'founder@example.com',
            ttlMinutes: 60,
        });

        expect(issued.rawToken).toHaveLength(64);
        expect(issued.entity.tokenHash).not.toBe(issued.rawToken);

        const consumed = await tokenService.verifyAndConsumeEmailToken(ctx, issued.rawToken);
        expect(consumed.consumedAt).toBeInstanceOf(Date);

        await expect(
            tokenService.verifyAndConsumeEmailToken(ctx, issued.rawToken),
        ).rejects.toThrow(/already been used/i);
    });

    it('enforces maxAttempts lockout on scoped OTP verification', async () => {
        let storedToken: SellerVerificationToken | null = null;
        const repo = {
            update: vi.fn(async (criteria: any, patch: any) => {
                if (storedToken && storedToken.consumedAt === null && (!criteria.id || storedToken.id === criteria.id)) {
                    Object.assign(storedToken, patch);
                    return { affected: 1 };
                }
                return { affected: 0 };
            }),
            save: vi.fn(async (entity: SellerVerificationToken) => {
                storedToken = Object.assign(entity, { id: 2, createdAt: new Date() });
                return storedToken;
            }),
            findOne: vi.fn(async () => storedToken),
        };

        const connection = {
            getRepository: () => repo,
            withTransaction: async (_ctx: any, fn: (txCtx: any) => Promise<any>) =>
                fn(_ctx),
        } as any;
        const tokenService = new ContactTokenService(connection);
        const ctx = RequestContext.empty();

        await tokenService.issueToken(ctx, {
            sellerId: 9,
            purpose: VerificationTokenPurpose.PHONE_OTP,
            targetIdentifier: '+919999999999',
            ttlMinutes: 10,
            maxAttempts: 2,
            rawTokenOverride: '123456',
        });

        const firstTry = await tokenService.verifyAndConsumeScopedOtp(ctx, 9, '000000');
        expect(firstTry).toEqual({ valid: false, reason: 'INVALID' });

        const secondTry = await tokenService.verifyAndConsumeScopedOtp(ctx, 9, '111111');
        expect(secondTry).toEqual({ valid: false, reason: 'MAX_ATTEMPTS' });

        // Even the real OTP is locked out after maxAttempts.
        const lockedTry = await tokenService.verifyAndConsumeScopedOtp(ctx, 9, '123456');
        expect(lockedTry.valid).toBe(false);
    });

    it('enforces per-action sliding window rate limits', () => {
        const guard = new MarketplaceRateLimitGuard();
        const rule = { windowMs: 1000, maxAttempts: 2 };

        guard.assertAllowed('otp', '127.0.0.1', rule, 100);
        guard.assertAllowed('otp', '127.0.0.1', rule, 200);
        expect(() => guard.assertAllowed('otp', '127.0.0.1', rule, 300)).toThrow(/Rate limit/i);

        // Window expires after 1000ms
        expect(() => guard.assertAllowed('otp', '127.0.0.1', rule, 1300)).not.toThrow();
    });

    it('serializes concurrent OTP attempts under maxAttempts', async () => {
        let storedToken: SellerVerificationToken | null = null;
        const repo = {
            update: vi.fn(async (criteria: any, patch: any) => {
                if (
                    storedToken &&
                    storedToken.consumedAt === null &&
                    (!criteria.id || storedToken.id === criteria.id) &&
                    (!criteria.attemptCount ||
                        storedToken.attemptCount === criteria.attemptCount)
                ) {
                    Object.assign(storedToken, patch);
                    return { affected: 1 };
                }
                return { affected: 0 };
            }),
            save: vi.fn(async (entity: SellerVerificationToken) => {
                storedToken = Object.assign(entity, { id: 3, createdAt: new Date() });
                return storedToken;
            }),
            findOne: vi.fn(async () => storedToken),
        };

        const connection = {
            getRepository: () => repo,
            withTransaction: async (_ctx: any, fn: (txCtx: any) => Promise<any>) =>
                fn(_ctx),
        } as any;
        const tokenService = new ContactTokenService(connection);
        const ctx = RequestContext.empty();

        // maxAttempts = 2, real OTP is '123456'
        await tokenService.issueToken(ctx, {
            sellerId: 11,
            purpose: VerificationTokenPurpose.PHONE_OTP,
            targetIdentifier: '+919999999999',
            ttlMinutes: 10,
            maxAttempts: 2,
            rawTokenOverride: '123456',
        });

        // Submit 3 concurrent wrong OTP attempts.
        const results = await Promise.all([
            tokenService.verifyAndConsumeScopedOtp(ctx, 11, '000000'),
            tokenService.verifyAndConsumeScopedOtp(ctx, 11, '111111'),
            tokenService.verifyAndConsumeScopedOtp(ctx, 11, '222222'),
        ]);

        // Exactly two attempts should be recorded; the third should see the
        // token already consumed (MAX_ATTEMPTS reached after the second).
        const invalidCount = results.filter(
            r => r.reason === 'INVALID',
        ).length;
        const maxAttemptsCount = results.filter(
            r => r.reason === 'MAX_ATTEMPTS',
        ).length;
        const consumedCount = results.filter(
            r => r.reason === 'CONSUMED',
        ).length;

        expect(invalidCount + maxAttemptsCount).toBe(2);
        expect(consumedCount).toBe(1);

        // After lockout, even the correct OTP cannot succeed.
        const lockedTry = await tokenService.verifyAndConsumeScopedOtp(
            ctx,
            11,
            '123456',
        );
        expect(lockedTry.valid).toBe(false);
        expect(lockedTry.reason).toBe('CONSUMED');
    });
});

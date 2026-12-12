import { Inject, Injectable, Optional } from '@nestjs/common';
import { ID, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';
import crypto from 'crypto';
import { IsNull, MoreThan } from 'typeorm';

import { VerificationTokenPurpose } from '../catalogue/service-classification';
import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../constants';
import { SellerVerificationToken } from '../entities/seller-verification-token.entity';
import { ResolvedSellerMarketplacePluginOptions } from '../seller-marketplace.options';

export interface IssueVerificationTokenInput {
    sellerId: ID;
    purpose: VerificationTokenPurpose;
    targetIdentifier: string;
    ttlMinutes: number;
    maxAttempts?: number;
    rawTokenOverride?: string;
}

export interface IssuedVerificationToken {
    entity: SellerVerificationToken;
    rawToken: string;
}

export interface VerifyTokenResult {
    valid: boolean;
    tokenEntity?: SellerVerificationToken;
    reason?: 'INVALID' | 'EXPIRED' | 'CONSUMED' | 'MAX_ATTEMPTS';
}

@Injectable()
export class ContactTokenService {
    constructor(
        private readonly connection: TransactionalConnection,
        @Optional()
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options?: ResolvedSellerMarketplacePluginOptions,
    ) {}

    generateOpaqueToken(byteLength = 32): string {
        return crypto.randomBytes(byteLength).toString('hex');
    }

    hashToken(rawToken: string, scopeSalt?: string): string {
        const material = scopeSalt ? `${scopeSalt}:${rawToken}` : rawToken;
        return crypto.createHash('sha256').update(material, 'utf8').digest('hex');
    }

    hmacHash(rawToken: string, scopeSalt?: string): string {
        const secret = this.getHmacSecret();
        const material = scopeSalt ? `${scopeSalt}:${rawToken}` : rawToken;
        return crypto.createHmac('sha256', secret).update(material, 'utf8').digest('hex');
    }

    private getHmacSecret(): string {
        const configured = this.options?.otpHmacSecret;
        if (configured && configured.trim().length > 0) {
            return configured;
        }
        if (this.options?.isDev !== false) {
            return 'dev-only-otp-hmac-secret-do-not-use-in-prod';
        }
        throw new Error('OTP_HMAC_SECRET or COOKIE_SECRET is required in production.');
    }

    constantTimeHashEquals(expectedHash: string, candidateHash: string): boolean {
        const expectedBuf = Buffer.from(expectedHash, 'utf8');
        const candidateBuf = Buffer.from(candidateHash, 'utf8');
        if (expectedBuf.length !== candidateBuf.length) {
            return false;
        }
        return crypto.timingSafeEqual(expectedBuf, candidateBuf);
    }

    async issueToken(
        ctx: RequestContext,
        input: IssueVerificationTokenInput,
    ): Promise<IssuedVerificationToken> {
        const rawToken = input.rawTokenOverride ?? this.generateOpaqueToken();
        const scopeSalt =
            input.purpose === VerificationTokenPurpose.PHONE_OTP
                ? `${String(input.sellerId)}:${input.purpose}`
                : undefined;
        const tokenHash = this.hashToken(rawToken, scopeSalt);
        const now = new Date();
        const expiresAt = new Date(now.getTime() + input.ttlMinutes * 60_000);

        const repo = this.connection.getRepository(ctx, SellerVerificationToken);

        // Supersede any previously active tokens for the same seller and purpose.
        await repo.update(
            {
                sellerId: input.sellerId,
                purpose: input.purpose,
                consumedAt: IsNull(),
            },
            { consumedAt: now },
        );

        const created = await repo.save(
            new SellerVerificationToken({
                sellerId: input.sellerId,
                purpose: input.purpose,
                targetIdentifier: input.targetIdentifier.trim(),
                tokenHash,
                expiresAt,
                consumedAt: null,
                attemptCount: 0,
                maxAttempts: input.maxAttempts ?? 5,
                lastAttemptAt: null,
            }),
        );

        return {
            entity: created,
            rawToken,
        };
    }

    async getLatestActiveToken(
        ctx: RequestContext,
        sellerId: ID,
        purpose: VerificationTokenPurpose,
    ): Promise<SellerVerificationToken | null> {
        return this.connection.getRepository(ctx, SellerVerificationToken).findOne({
            where: {
                sellerId,
                purpose,
                consumedAt: IsNull(),
            },
            order: { createdAt: 'DESC' },
        });
    }

    async verifyAndConsumeEmailToken(
        ctx: RequestContext,
        rawToken: string,
    ): Promise<SellerVerificationToken> {
        const trimmed = rawToken.trim();
        if (!trimmed) {
            throw new UserInputError('Verification token is invalid or has expired.');
        }

        const candidateHash = this.hashToken(trimmed);
        const now = new Date();
        const repo = this.connection.getRepository(ctx, SellerVerificationToken);
        // Claim only tokens that are unconsumed, unexpired, and within attempt limits at read time.
        const token = await repo.findOne({
            where: {
                tokenHash: candidateHash,
                purpose: VerificationTokenPurpose.EMAIL_VERIFICATION,
                consumedAt: IsNull(),
                expiresAt: MoreThan(now),
            },
        });

        if (!token || !this.constantTimeHashEquals(token.tokenHash, candidateHash)) {
            throw new UserInputError('Verification token is invalid or has expired.');
        }
        if (token.consumedAt) {
            throw new UserInputError('Verification token has already been used.');
        }
        if (token.expiresAt.getTime() <= now.getTime()) {
            throw new UserInputError('Verification token has expired.');
        }
        if (token.attemptCount >= token.maxAttempts) {
            throw new UserInputError('Verification token exceeded maximum attempts.');
        }

        // Atomic single-use claim guarded on consumedAt IS NULL and still-unexpired.
        const updateResult = await repo.update(
            {
                id: token.id,
                consumedAt: IsNull(),
                expiresAt: MoreThan(now),
            },
            {
                consumedAt: now,
                lastAttemptAt: now,
            },
        );

        if (!updateResult.affected) {
            throw new UserInputError('Verification token has already been used or expired.');
        }

        token.consumedAt = now;
        token.lastAttemptAt = now;
        return token;
    }

    async verifyAndConsumeScopedOtp(
        ctx: RequestContext,
        sellerId: ID,
        otp: string,
    ): Promise<VerifyTokenResult> {
        const trimmed = otp.trim();
        const now = new Date();
        const scopeSalt = `${String(sellerId)}:${VerificationTokenPurpose.PHONE_OTP}`;
        const candidateHash = this.hashToken(trimmed, scopeSalt);

        // Pessimistic row lock serializes concurrent attempts against the same token so the
        // database enforces the maximum attempt count even under simultaneous requests.
        return this.connection.withTransaction(ctx, async txCtx => {
            const repo = this.connection.getRepository(txCtx, SellerVerificationToken);
            const activeToken = await repo.findOne({
                where: {
                    sellerId,
                    purpose: VerificationTokenPurpose.PHONE_OTP,
                    consumedAt: IsNull(),
                },
                order: { createdAt: 'DESC' },
                lock: { mode: 'pessimistic_write' },
            });

            if (!activeToken) {
                return { valid: false, reason: 'INVALID' };
            }
            if (activeToken.consumedAt) {
                return { valid: false, reason: 'CONSUMED' };
            }
            if (activeToken.expiresAt.getTime() <= now.getTime()) {
                return { valid: false, reason: 'EXPIRED' };
            }
            if (activeToken.attemptCount >= activeToken.maxAttempts) {
                return { valid: false, reason: 'MAX_ATTEMPTS' };
            }

            const matches = this.constantTimeHashEquals(activeToken.tokenHash, candidateHash);

            if (!matches) {
                const nextAttempts = activeToken.attemptCount + 1;
                // Conditional increment: only apply if the row is still unconsumed and the
                // attempt count has not changed since we read it (defense in depth).
                const updateResult = await repo.update(
                    {
                        id: activeToken.id,
                        consumedAt: IsNull(),
                        attemptCount: activeToken.attemptCount,
                    },
                    {
                        attemptCount: nextAttempts,
                        lastAttemptAt: now,
                        ...(nextAttempts >= activeToken.maxAttempts
                            ? { consumedAt: now }
                            : {}),
                    },
                );
                if (!updateResult.affected) {
                    return { valid: false, reason: 'CONSUMED' };
                }
                return {
                    valid: false,
                    reason: nextAttempts >= activeToken.maxAttempts ? 'MAX_ATTEMPTS' : 'INVALID',
                };
            }

            const updateResult = await repo.update(
                {
                    id: activeToken.id,
                    consumedAt: IsNull(),
                    attemptCount: activeToken.attemptCount,
                },
                {
                    consumedAt: now,
                    lastAttemptAt: now,
                    attemptCount: activeToken.attemptCount + 1,
                },
            );

            if (!updateResult.affected) {
                return { valid: false, reason: 'CONSUMED' };
            }

            activeToken.consumedAt = now;
            activeToken.lastAttemptAt = now;
            return { valid: true, tokenEntity: activeToken };
        });
    }
}

import { Injectable } from '@nestjs/common';
import { ID, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';
import crypto from 'crypto';
import { IsNull } from 'typeorm';

import { VerificationTokenPurpose } from '../catalogue/service-classification';
import { SellerVerificationToken } from '../entities/seller-verification-token.entity';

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
    constructor(private readonly connection: TransactionalConnection) {}

    generateOpaqueToken(byteLength = 32): string {
        return crypto.randomBytes(byteLength).toString('hex');
    }

    hashToken(rawToken: string, scopeSalt?: string): string {
        const material = scopeSalt ? `${scopeSalt}:${rawToken}` : rawToken;
        return crypto.createHash('sha256').update(material, 'utf8').digest('hex');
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
        const repo = this.connection.getRepository(ctx, SellerVerificationToken);
        const token = await repo.findOne({
            where: {
                tokenHash: candidateHash,
                purpose: VerificationTokenPurpose.EMAIL_VERIFICATION,
            },
        });

        if (!token || !this.constantTimeHashEquals(token.tokenHash, candidateHash)) {
            throw new UserInputError('Verification token is invalid or has expired.');
        }

        const now = new Date();
        if (token.consumedAt) {
            throw new UserInputError('Verification token has already been used.');
        }
        if (token.expiresAt.getTime() <= now.getTime()) {
            throw new UserInputError('Verification token has expired.');
        }
        if (token.attemptCount >= token.maxAttempts) {
            throw new UserInputError('Verification token exceeded maximum attempts.');
        }

        // Atomic single-use claim guarded on consumedAt IS NULL.
        const updateResult = await repo.update(
            {
                id: token.id,
                consumedAt: IsNull(),
            },
            {
                consumedAt: now,
                lastAttemptAt: now,
            },
        );

        if (!updateResult.affected) {
            throw new UserInputError('Verification token has already been used.');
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
        const activeToken = await this.getLatestActiveToken(
            ctx,
            sellerId,
            VerificationTokenPurpose.PHONE_OTP,
        );

        if (!activeToken) {
            return { valid: false, reason: 'INVALID' };
        }

        const now = new Date();
        if (activeToken.consumedAt) {
            return { valid: false, reason: 'CONSUMED' };
        }
        if (activeToken.expiresAt.getTime() <= now.getTime()) {
            return { valid: false, reason: 'EXPIRED' };
        }
        if (activeToken.attemptCount >= activeToken.maxAttempts) {
            return { valid: false, reason: 'MAX_ATTEMPTS' };
        }

        const scopeSalt = `${String(sellerId)}:${VerificationTokenPurpose.PHONE_OTP}`;
        const candidateHash = this.hashToken(otp.trim(), scopeSalt);
        const matches = this.constantTimeHashEquals(activeToken.tokenHash, candidateHash);
        const repo = this.connection.getRepository(ctx, SellerVerificationToken);

        if (!matches) {
            const nextAttempts = activeToken.attemptCount + 1;
            await repo.update(
                { id: activeToken.id, consumedAt: IsNull() },
                {
                    attemptCount: nextAttempts,
                    lastAttemptAt: now,
                    ...(nextAttempts >= activeToken.maxAttempts ? { consumedAt: now } : {}),
                },
            );
            return {
                valid: false,
                reason: nextAttempts >= activeToken.maxAttempts ? 'MAX_ATTEMPTS' : 'INVALID',
            };
        }

        const updateResult = await repo.update(
            { id: activeToken.id, consumedAt: IsNull() },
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
    }
}

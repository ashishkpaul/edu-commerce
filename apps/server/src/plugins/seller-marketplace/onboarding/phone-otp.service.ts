import { Inject, Injectable } from '@nestjs/common';
import { ID, Logger, RequestContext, UserInputError } from '@vendure/core';
import crypto from 'crypto';

import { VerificationTokenPurpose } from '../catalogue/service-classification';
import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../constants';
import { ResolvedSellerMarketplacePluginOptions } from '../seller-marketplace.options';
import { ContactTokenService } from './contact-token.service';

const loggerCtx = 'PhoneOtpService';

@Injectable()
export class PhoneOtpService {
    constructor(
        private readonly contactTokenService: ContactTokenService,
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options: ResolvedSellerMarketplacePluginOptions,
    ) {}

    generateOtpCode(): string {
        return crypto.randomInt(100_000, 1_000_000).toString();
    }

    async sendPhoneOtp(
        ctx: RequestContext,
        sellerId: ID,
        phoneNumber: string,
        sellerName?: string,
    ): Promise<{ expiresAt: Date }> {
        const normalizedPhone = phoneNumber.trim();
        if (!normalizedPhone) {
            throw new UserInputError('A valid phone number is required to send an OTP.');
        }

        const existing = await this.contactTokenService.getLatestActiveToken(
            ctx,
            sellerId,
            VerificationTokenPurpose.PHONE_OTP,
        );

        if (existing) {
            const cooldownMs = this.options.phoneOtpResendCooldownSeconds * 1000;
            const elapsedMs = Date.now() - existing.createdAt.getTime();
            if (elapsedMs < cooldownMs) {
                const waitSeconds = Math.ceil((cooldownMs - elapsedMs) / 1000);
                throw new UserInputError(
                    `Please wait ${waitSeconds}s before requesting another phone OTP.`,
                );
            }
        }

        const otpCode = this.generateOtpCode();
        const issued = await this.contactTokenService.issueToken(ctx, {
            sellerId,
            purpose: VerificationTokenPurpose.PHONE_OTP,
            targetIdentifier: normalizedPhone,
            ttlMinutes: this.options.phoneOtpTtlMinutes,
            maxAttempts: this.options.phoneOtpMaxAttempts,
            rawTokenOverride: otpCode,
        });

        await this.dispatchPhoneOtp(sellerId, normalizedPhone, otpCode, issued.entity.expiresAt, sellerName);

        return { expiresAt: issued.entity.expiresAt };
    }

    async verifyPhoneOtp(
        ctx: RequestContext,
        sellerId: ID,
        otpCode: string,
    ): Promise<{ targetPhone: string }> {
        const result = await this.contactTokenService.verifyAndConsumeScopedOtp(
            ctx,
            sellerId,
            otpCode,
        );

        if (!result.valid || !result.tokenEntity) {
            switch (result.reason) {
                case 'EXPIRED':
                    throw new UserInputError('Phone OTP has expired. Please request a new code.');
                case 'MAX_ATTEMPTS':
                    throw new UserInputError(
                        'Maximum OTP attempts exceeded. Please request a new code.',
                    );
                case 'CONSUMED':
                    throw new UserInputError('Phone OTP has already been used.');
                default:
                    throw new UserInputError('Invalid phone OTP.');
            }
        }

        return {
            targetPhone: result.tokenEntity.targetIdentifier,
        };
    }

    private async dispatchPhoneOtp(
        sellerId: ID,
        recipient: string,
        otpCode: string,
        expiresAt: Date,
        sellerName?: string,
    ): Promise<void> {
        if (this.options.notificationDispatcher) {
            await this.options.notificationDispatcher({
                type: 'PHONE_OTP',
                recipient,
                tokenOrOtp: otpCode,
                sellerName,
                expiresAt,
            });
            return;
        }

        // Never log raw OTPs or recipient details at info/debug level in production logs.
        Logger.verbose(
            `Phone OTP issued for sellerId=${String(sellerId)} (no notificationDispatcher configured)`,
            loggerCtx,
        );
    }
}

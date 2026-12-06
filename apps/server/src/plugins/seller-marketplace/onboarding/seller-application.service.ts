import { Inject, Injectable } from '@nestjs/common';
import {
    EventBus,
    ID,
    RequestContext,
    TransactionalConnection,
    UserInputError,
    Logger,
} from '@vendure/core';
import bcrypt from 'bcryptjs';

import { SellerApplicationStatus } from '../catalogue/service-classification';
import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../constants';
import { SellerApplication } from '../entities/seller-application.entity';
import { MarketplaceRateLimitGuard } from '../guards/marketplace-rate-limit.guard';
import { ResolvedSellerMarketplacePluginOptions } from '../seller-marketplace.options';
import { ContactTokenService } from './contact-token.service';
import { SellerApplicationOtpEvent } from '../../../contracts/events/seller-events';
import { SellerProvisioningService } from './seller-provisioning.service';

const loggerCtx = 'SellerApplicationService';

/** OTP is a 6-digit numeric code. */
const OTP_LENGTH = 6;
const OTP_DEFAULT_TTL_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN_SECONDS = 60;

export interface StartApplicationInput {
    businessName: string;
    emailAddress: string;
    phone?: string;
    password: string;
    captchaToken: string;
}

export interface ApplicationResult {
    applicationId: ID;
    status: SellerApplicationStatus;
    provisionedChannelCode: string | null;
    otpExpiresAt: Date | null;
}

@Injectable()
export class SellerApplicationService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly tokenService: ContactTokenService,
        private readonly rateLimitGuard: MarketplaceRateLimitGuard,
        private readonly eventBus: EventBus,
        private readonly provisioningService: SellerProvisioningService,
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options: ResolvedSellerMarketplacePluginOptions,
    ) {}

    // ─────────────────────────────────────────────────────────────────────────
    // startSellerApplication
    // ─────────────────────────────────────────────────────────────────────────

    async startApplication(
        ctx: RequestContext,
        input: StartApplicationInput,
    ): Promise<ApplicationResult> {
        const ip = ctx.req?.ip ?? 'unknown';
        const email = input.emailAddress.trim().toLowerCase();

        // 1. Rate limit: per-IP and per-email
        this.rateLimitGuard.assertAllowed(
            'seller-application-start',
            `${ip}:${email}`,
            this.options.rateLimits.sellerRegistration,
        );

        // 2. reCAPTCHA v3 — verify server-side before any DB work
        await this.verifyCaptcha(input.captchaToken);

        // 3. Disposable domain blocklist
        this.assertNotDisposableDomain(email);

        const repo = this.connection.getRepository(ctx, SellerApplication);

        // 4. Check for an existing active (non-expired/rejected) application
        const existing = await repo.findOne({
            where: [
                { email, status: SellerApplicationStatus.PENDING_OTP },
                { email, status: SellerApplicationStatus.EMAIL_VERIFIED },
                { email, status: SellerApplicationStatus.PROVISIONED },
            ],
        });
        if (existing) {
            if (existing.status === SellerApplicationStatus.PROVISIONED) {
                throw new UserInputError(
                    'An account with this email address already exists.',
                );
            }
            // Re-use the existing application and re-send OTP
            return this.issueOtpAndSave(ctx, existing);
        }

        // 5. Hash password
        const passwordHash = await bcrypt.hash(input.password, 12);

        // 6. Create application
        const application = repo.create({
            businessName: input.businessName,
            email,
            phone: input.phone ?? null,
            passwordHash,
            status: SellerApplicationStatus.PENDING_OTP,
            otpAttempts: 0,
        });
        const saved = await repo.save(application);

        Logger.info(
            `New seller application ${String(saved.id)} for ${email}`,
            loggerCtx,
        );

        return this.issueOtpAndSave(ctx, saved);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // verifySellerApplicationOtp
    // ─────────────────────────────────────────────────────────────────────────

    async verifyOtp(
        ctx: RequestContext,
        code: string,
        applicationId: ID,
    ): Promise<ApplicationResult> {
        const ip = ctx.req?.ip ?? 'unknown';

        this.rateLimitGuard.assertAllowed(
            'seller-application-verify',
            `${ip}:${String(applicationId)}`,
            this.options.rateLimits.otpAttempt ??
                this.options.rateLimits.verificationInitiation,
        );

        const repo = this.connection.getRepository(ctx, SellerApplication);
        const application = await repo.findOne({
            where: { id: applicationId as number },
        });

        if (!application) {
            throw new UserInputError('Application not found.');
        }
        if (application.status === SellerApplicationStatus.PROVISIONED) {
            throw new UserInputError('This application has already been provisioned.');
        }
        if (application.status === SellerApplicationStatus.EXPIRED) {
            throw new UserInputError('This application has expired. Please start a new application.');
        }
        if (application.status === SellerApplicationStatus.REJECTED) {
            throw new UserInputError('This application has been rejected.');
        }
        if (!application.otpHash || !application.otpExpiresAt) {
            throw new UserInputError('No OTP has been issued for this application.');
        }
        if (application.otpExpiresAt < new Date()) {
            application.status = SellerApplicationStatus.EXPIRED;
            await repo.save(application);
            throw new UserInputError('The OTP has expired. Please request a new one.');
        }
        if (application.otpAttempts >= OTP_MAX_ATTEMPTS) {
            throw new UserInputError(
                'Maximum OTP attempts reached. Please request a new code.',
            );
        }

        // Verify: hash the submitted code and compare
        const submittedHash = this.tokenService.hashToken(
            code.trim(),
            `${String(applicationId)}:EMAIL_OTP`,
        );
        const valid = this.tokenService.constantTimeHashEquals(
            application.otpHash,
            submittedHash,
        );

        if (!valid) {
            application.otpAttempts += 1;
            await repo.save(application);
            const remaining = OTP_MAX_ATTEMPTS - application.otpAttempts;
            throw new UserInputError(
                `Invalid OTP. ${remaining} attempt(s) remaining.`,
            );
        }

        // OTP accepted — transition to EMAIL_VERIFIED, then auto-provision
        application.status = SellerApplicationStatus.EMAIL_VERIFIED;
        application.otpHash = null;      // consumed; don't allow re-use
        application.otpAttempts = 0;
        await repo.save(application);

        Logger.info(
            `Application ${String(application.id)} email verified for ${application.email} — auto-provisioning`,
            loggerCtx,
        );

        // Auto-provision in one transaction (ADR-008 §5)
        const provisioned = await this.provisioningService.provisionFromApplication(ctx, application);

        // Reload the updated application record
        const updated = await repo.findOne({ where: { id: application.id as number } });

        return this.toResult(
            updated ?? application,
            provisioned.channel.code,
        );
    }

    // ─────────────────────────────────────────────────────────────────────────
    // resendSellerApplicationOtp
    // ─────────────────────────────────────────────────────────────────────────

    async resendOtp(
        ctx: RequestContext,
        applicationId: ID,
    ): Promise<ApplicationResult> {
        const ip = ctx.req?.ip ?? 'unknown';

        this.rateLimitGuard.assertAllowed(
            'seller-application-resend',
            `${ip}:${String(applicationId)}`,
            this.options.rateLimits.verificationInitiation,
        );

        const repo = this.connection.getRepository(ctx, SellerApplication);
        const application = await repo.findOne({
            where: { id: applicationId as number },
        });
        if (!application || application.status !== SellerApplicationStatus.PENDING_OTP) {
            throw new UserInputError('No pending application found.');
        }

        // Enforce resend cooldown
        if (application.otpSentAt) {
            const secondsSinceSent =
                (Date.now() - application.otpSentAt.getTime()) / 1000;
            if (secondsSinceSent < OTP_RESEND_COOLDOWN_SECONDS) {
                const wait = Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - secondsSinceSent);
                throw new UserInputError(
                    `Please wait ${wait} seconds before requesting a new code.`,
                );
            }
        }

        return this.issueOtpAndSave(ctx, application);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // sellerApplicationStatus (query — authenticated by session cookie)
    // ─────────────────────────────────────────────────────────────────────────

    async getStatus(
        ctx: RequestContext,
        applicationId: ID,
    ): Promise<ApplicationResult | null> {
        const repo = this.connection.getRepository(ctx, SellerApplication);
        const application = await repo.findOne({
            where: { id: applicationId as number },
        });
        if (!application) return null;
        return this.toResult(application, null);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Helpers
    // ─────────────────────────────────────────────────────────────────────────

    private async issueOtpAndSave(
        ctx: RequestContext,
        application: SellerApplication,
    ): Promise<ApplicationResult> {
        const rawOtp = this.generateNumericOtp(OTP_LENGTH);
        const scopeSalt = `${String(application.id)}:EMAIL_OTP`;
        const otpHash = this.tokenService.hashToken(rawOtp, scopeSalt);
        const ttl = this.options.emailVerificationTtlMinutes ?? OTP_DEFAULT_TTL_MINUTES;
        const otpExpiresAt = new Date(Date.now() + ttl * 60 * 1000);

        application.otpHash = otpHash;
        application.otpExpiresAt = otpExpiresAt;
        application.otpAttempts = 0;
        application.otpSentAt = new Date();
        application.status = SellerApplicationStatus.PENDING_OTP;

        const repo = this.connection.getRepository(ctx, SellerApplication);
        const saved = await repo.save(application);

        // Emit the OTP for the email worker to send.
        // The raw OTP is passed only here and must only appear in the email body.
        Logger.verbose(
            `OTP issued for application ${String(saved.id)} (expires ${otpExpiresAt.toISOString()})`,
            loggerCtx,
        );

        // Emit the OTP event — the email handler picks it up via EventBus → JobQueue → worker.
        // The raw OTP only lives in this event payload; it is never stored in plaintext.
        const storefrontUrl = process.env.STOREFRONT_URL ?? 'https://storefront.saa9vi.com';
        this.eventBus.publish(
            new SellerApplicationOtpEvent(ctx, {
                applicationId: String(saved.id),
                businessName: saved.businessName,
                recipientEmail: saved.email,
                rawOtp,
                expiresAt: otpExpiresAt,
                storefrontUrl,
            }),
        );

        // Dev-only safety net: also log to terminal so the flow can be tested
        // without an email transport. Never printed in production.
        if (process.env.APP_ENV === 'dev') {
            Logger.warn(
                `[DEV ONLY] Application ${String(saved.id)} OTP: ${rawOtp}`,
                loggerCtx,
            );
        }

        return this.toResult(saved, otpExpiresAt);
    }

    private generateNumericOtp(length: number): string {
        let otp = '';
        for (let i = 0; i < length; i++) {
            otp += Math.floor(Math.random() * 10).toString();
        }
        return otp;
    }

    private async verifyCaptcha(token: string): Promise<void> {
        const secretKey = process.env.RECAPTCHA_SECRET_KEY;
        if (!secretKey) {
            if (process.env.APP_ENV === 'dev') {
                Logger.warn(
                    'RECAPTCHA_SECRET_KEY not set — skipping captcha verification in dev',
                    loggerCtx,
                );
                return;
            }
            throw new Error('RECAPTCHA_SECRET_KEY is required in production.');
        }

        const url = `https://www.google.com/recaptcha/api/siteverify?secret=${secretKey}&response=${token}`;
        let data: { success: boolean; score?: number; 'error-codes'?: string[] };
        try {
            const res = await fetch(url, { method: 'POST' });
            data = await res.json() as typeof data;
        } catch (err) {
            throw new UserInputError('Could not verify captcha. Please try again.');
        }

        if (!data.success) {
            Logger.warn(
                `reCAPTCHA failed: ${(data['error-codes'] ?? []).join(', ')}`,
                loggerCtx,
            );
            throw new UserInputError('Captcha verification failed. Please try again.');
        }

        const minScore = 0.5;
        if (data.score !== undefined && data.score < minScore) {
            Logger.warn(
                `reCAPTCHA score ${data.score} below threshold ${minScore}`,
                loggerCtx,
            );
            throw new UserInputError('Captcha score too low. Please try again.');
        }
    }

    private assertNotDisposableDomain(email: string): void {
        const domain = email.split('@')[1]?.toLowerCase();
        if (!domain) throw new UserInputError('Invalid email address.');

        // Maintained blocklist — extend as needed.
        const DISPOSABLE_DOMAINS = new Set([
            'mailinator.com', 'guerrillamail.com', 'tempmail.com',
            'throwam.com', '10minutemail.com', 'trashmail.com',
            'yopmail.com', 'sharklasers.com', 'guerrillamailblock.com',
            'grr.la', 'guerrillamail.info', 'guerrillamail.biz',
            'guerrillamail.de', 'guerrillamail.net', 'guerrillamail.org',
            'spam4.me', 'maildrop.cc', 'dispostable.com',
            'fakeinbox.com', 'mailnull.com', 'spamgourmet.com',
            'spamgourmet.net', 'spamgourmet.org', 'spamgourmet.com',
            'mintemail.com', 'filzmail.com', 'discard.email',
            'spamhere.eu', 'binkmail.com', 'bobmail.info',
        ]);

        if (DISPOSABLE_DOMAINS.has(domain)) {
            throw new UserInputError(
                'Registration is not allowed from disposable email addresses.',
            );
        }
    }

    private toResult(
        application: SellerApplication,
        otpExpiresAtOrChannelCode: Date | string | null,
    ): ApplicationResult {
        const channelCode = application.status === SellerApplicationStatus.PROVISIONED
            ? (typeof otpExpiresAtOrChannelCode === 'string' ? otpExpiresAtOrChannelCode : null)
            : null;
        const otpExpiresAt = application.status === SellerApplicationStatus.PENDING_OTP
            ? (otpExpiresAtOrChannelCode instanceof Date ? otpExpiresAtOrChannelCode : application.otpExpiresAt)
            : null;
        return {
            applicationId: application.id,
            status: application.status,
            provisionedChannelCode: channelCode,
            otpExpiresAt,
        };
    }
}

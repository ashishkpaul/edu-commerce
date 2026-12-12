import { Inject, Injectable, Optional } from '@nestjs/common';
import {
    ConfigService,
    EventBus,
    ForbiddenError,
    Logger,
    RequestContext,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';
import crypto from 'crypto';

import { SellerCategoryService } from '../catalogue/seller-category.service';
import { SellerApplicationStatus } from '../catalogue/service-classification';
import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../constants';
import { SellerApplication } from '../entities/seller-application.entity';
import { MarketplaceRateLimitGuard } from '../guards/marketplace-rate-limit.guard';
import { ResolvedSellerMarketplacePluginOptions } from '../seller-marketplace.options';
import { ContactTokenService } from './contact-token.service';
import { SellerApplicationOtpEvent } from '../../../contracts/events/seller-events';
import { encryptVerificationToken } from '../../../email/configuration/email.token-encryption';
import { SellerProvisioningService } from './seller-provisioning.service';

const loggerCtx = 'SellerApplicationService';

/** OTP is a 6-digit numeric code. */
const OTP_LENGTH = 6;
const OTP_DEFAULT_TTL_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN_SECONDS = 60;
const CAPTCHA_TIMEOUT_MS = 5000;

const DISPOSABLE_DOMAINS = new Set([
    'mailinator.com',
    'guerrillamail.com',
    'tempmail.com',
    'temp-mail.org',
    'throwam.com',
    '10minutemail.com',
    '10minutemail.net',
    'trashmail.com',
    'trashmail.net',
    'yopmail.com',
    'yopmail.fr',
    'sharklasers.com',
    'guerrillamailblock.com',
    'grr.la',
    'guerrillamail.info',
    'guerrillamail.biz',
    'guerrillamail.de',
    'guerrillamail.net',
    'guerrillamail.org',
    'spam4.me',
    'maildrop.cc',
    'dispostable.com',
    'fakeinbox.com',
    'mailnull.com',
    'spamgourmet.com',
    'spamgourmet.net',
    'spamgourmet.org',
    'mintemail.com',
    'filzmail.com',
    'discard.email',
    'spamhere.eu',
    'binkmail.com',
    'bobmail.info',
    'getnada.com',
    'mohmal.com',
    'tempmailo.com',
    'burnermail.io',
    'mailnesia.com',
]);

export interface StartApplicationInput {
    businessName: string;
    emailAddress: string;
    phone?: string;
    categoryCodes?: string[];
    captchaToken: string;
}

export interface ApplicationResult {
    applicationId: string | number;
    publicToken: string | null;
    status: SellerApplicationStatus;
    provisionedChannelCode: string | null;
    otpExpiresAt: Date | null;
}

@Injectable()
export class SellerApplicationService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly configService: ConfigService,
        private readonly tokenService: ContactTokenService,
        private readonly rateLimitGuard: MarketplaceRateLimitGuard,
        private readonly eventBus: EventBus,
        private readonly provisioningService: SellerProvisioningService,
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options: ResolvedSellerMarketplacePluginOptions,
        @Optional()
        private readonly categoryService?: SellerCategoryService,
    ) {}

    // ─────────────────────────────────────────────────────────────────────────
    // startSellerApplication
    // ─────────────────────────────────────────────────────────────────────────

    async startApplication(
        ctx: RequestContext,
        input: StartApplicationInput,
    ): Promise<ApplicationResult> {
        if (!this.options.enableSellerApplications) {
            throw new ForbiddenError();
        }

        const ip = ctx.req?.ip ?? 'unknown';
        const businessName = input.businessName.trim();
        const email = input.emailAddress.trim().toLowerCase();
        const phone = input.phone?.trim() || null;

        if (businessName.length < 2) {
            throw new UserInputError('Business name must be at least 2 characters.');
        }

        // 1. Rate limit: separate per-IP and per-email buckets
        this.rateLimitGuard.assertAllowed(
            'seller-application-start:ip',
            ip,
            this.options.rateLimits.sellerRegistration,
        );
        this.rateLimitGuard.assertAllowed(
            'seller-application-start:email',
            email,
            this.options.rateLimits.sellerRegistration,
        );

        // 2. reCAPTCHA v3 — verify server-side before any DB work
        await this.verifyCaptcha(input.captchaToken, ip);

        // 3. Disposable domain blocklist
        this.assertNotDisposableDomain(email);

        // 3b. Validate optional seller category codes (ADR-012)
        const validatedCategories =
            input.categoryCodes?.length && this.categoryService
                ? await this.categoryService.validateCategoryCodes(ctx, input.categoryCodes)
                : { normalizedCodes: [] as string[] };
        const categoryCodes = validatedCategories.normalizedCodes.length
            ? validatedCategories.normalizedCodes
            : null;

        const repo = this.connection.rawConnection.getRepository(SellerApplication);

        // 4. Generate a fresh opaque 256-bit public session token for every start
        const rawPublicToken = this.tokenService.generateOpaqueToken(32);
        const publicTokenHash = this.tokenService.hmacHash(rawPublicToken, 'PUBLIC_TOKEN');

        // 5. Check for an existing active application
        const existing = await repo.findOne({
            where: [
                { email, status: SellerApplicationStatus.PENDING_OTP },
                { email, status: SellerApplicationStatus.EMAIL_VERIFIED },
                { email, status: SellerApplicationStatus.PROVISIONING },
                { email, status: SellerApplicationStatus.PROVISIONED },
                { email, status: SellerApplicationStatus.PROVISIONING_FAILED },
            ],
        });

        if (existing) {
            if (existing.status === SellerApplicationStatus.PROVISIONED) {
                throw new UserInputError(
                    'An account with this email address already exists.',
                );
            }
            if (
                existing.status === SellerApplicationStatus.PROVISIONING ||
                existing.status === SellerApplicationStatus.EMAIL_VERIFIED
            ) {
                throw new UserInputError(
                    'This application is already verified and being activated. Please wait a moment.',
                );
            }

            // Overwrite applicant metadata & rotate session token on reuse (blocks pre-hijack)
            existing.businessName = businessName;
            existing.phone = phone;
            existing.categoryCodes = categoryCodes;
            existing.passwordHash = null;
            existing.publicTokenHash = publicTokenHash;
            existing.rejectionReason = null;
            const savedExisting = await repo.save(existing);
            return this.issueOtpAndSave(ctx, savedExisting, rawPublicToken);
        }

        // 6. Create application without storing any password
        const application = repo.create({
            businessName,
            email,
            phone,
            categoryCodes,
            passwordHash: null,
            publicTokenHash,
            status: SellerApplicationStatus.PENDING_OTP,
            otpAttempts: 0,
        });

        let saved: SellerApplication;
        try {
            saved = await repo.save(application);
        } catch (err) {
            const code = (err as { code?: string })?.code;
            if (code === '23505' || code === 'SQLITE_CONSTRAINT_UNIQUE' || code === 'SQLITE_CONSTRAINT') {
                throw new UserInputError(
                    'An active application with this email already exists. Please check your inbox or try again shortly.',
                );
            }
            throw err;
        }

        Logger.info(
            `New seller application ${String(saved.id)} for ${email}`,
            loggerCtx,
        );

        return this.issueOtpAndSave(ctx, saved, rawPublicToken);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // verifySellerApplicationOtp
    // ─────────────────────────────────────────────────────────────────────────

    async verifyOtp(
        ctx: RequestContext,
        code: string,
        publicToken: string,
        password: string,
    ): Promise<ApplicationResult> {
        if (!this.options.enableSellerApplications) {
            throw new ForbiddenError();
        }

        const ip = ctx.req?.ip ?? 'unknown';
        const trimmedToken = publicToken?.trim();
        if (!trimmedToken) {
            throw new UserInputError('Application session is invalid or has expired.');
        }

        const publicTokenHash = this.tokenService.hmacHash(trimmedToken, 'PUBLIC_TOKEN');

        // Separate per-IP and per-token buckets
        const otpRule =
            this.options.rateLimits.otpAttempt ??
            this.options.rateLimits.verificationInitiation;
        this.rateLimitGuard.assertAllowed('seller-application-verify:ip', ip, otpRule);
        this.rateLimitGuard.assertAllowed(
            'seller-application-verify:token',
            publicTokenHash,
            otpRule,
        );

        // Enforce server-side password policy before mutating OTP state
        await this.assertValidPassword(ctx, password);

        const maxAttempts = this.options.otpMaxAttempts ?? OTP_MAX_ATTEMPTS;

        type ClaimOutcome =
            | { ok: true; application: SellerApplication }
            | { ok: false; error: string };

        // Executed on rawConnection so attempt increments, burn, and EXPIRED transitions
        // commit independently and are never rolled back when throwing UserInputError.
        const outcome: ClaimOutcome =
            await this.connection.rawConnection.transaction(async manager => {
                const appRepo = manager.getRepository(SellerApplication);
                const application = await appRepo.findOne({
                    where: { publicTokenHash },
                });

                if (!application) {
                    return {
                        ok: false,
                        error: 'Application session not found. Please start a new application.',
                    };
                }
                if (application.status === SellerApplicationStatus.PROVISIONED) {
                    return {
                        ok: false,
                        error: 'This application has already been provisioned.',
                    };
                }
                if (application.status === SellerApplicationStatus.PROVISIONING) {
                    return {
                        ok: false,
                        error: 'Account setup is already in progress. Please wait a moment.',
                    };
                }
                if (application.status === SellerApplicationStatus.EXPIRED) {
                    return {
                        ok: false,
                        error: 'This application has expired. Please start a new application.',
                    };
                }
                if (application.status === SellerApplicationStatus.REJECTED) {
                    return {
                        ok: false,
                        error: 'This application has been rejected.',
                    };
                }
                if (!application.otpHash || !application.otpExpiresAt) {
                    return {
                        ok: false,
                        error: 'No active OTP found for this application. Please request a new code.',
                    };
                }

                const now = new Date();
                if (application.otpExpiresAt.getTime() < now.getTime()) {
                    await appRepo.update(
                        {
                            id: application.id as number,
                            status: SellerApplicationStatus.PENDING_OTP,
                        },
                        {
                            status: SellerApplicationStatus.EXPIRED,
                            otpHash: null,
                        },
                    );
                    return {
                        ok: false,
                        error: 'The OTP has expired. Please request a new code.',
                    };
                }

                if (application.otpAttempts >= maxAttempts) {
                    await appRepo.update(
                        { id: application.id as number },
                        { otpHash: null },
                    );
                    return {
                        ok: false,
                        error: 'Maximum OTP attempts reached. Please request a new code.',
                    };
                }

                const submittedHash = this.tokenService.hmacHash(
                    code.trim(),
                    `${String(application.id)}:EMAIL_OTP`,
                );
                const valid = this.tokenService.constantTimeHashEquals(
                    application.otpHash,
                    submittedHash,
                );

                if (!valid) {
                    const nextAttempts = application.otpAttempts + 1;
                    const burned = nextAttempts >= maxAttempts;
                    const upd = await appRepo
                        .createQueryBuilder()
                        .update(SellerApplication)
                        .set({
                            otpAttempts: () => '"otpAttempts" + 1',
                            ...(burned ? { otpHash: null } : {}),
                        })
                        .where('id = :id', { id: application.id })
                        .andWhere('status = :status', {
                            status: SellerApplicationStatus.PENDING_OTP,
                        })
                        .andWhere('otpAttempts < :max', { max: maxAttempts })
                        .execute();

                    if (!upd.affected) {
                        return {
                            ok: false,
                            error: 'Maximum OTP attempts reached. Please request a new code.',
                        };
                    }

                    const remaining = Math.max(0, maxAttempts - nextAttempts);
                    return {
                        ok: false,
                        error: burned
                            ? 'Maximum OTP attempts reached. Please request a new code.'
                            : `Invalid OTP. ${remaining} attempt(s) remaining.`,
                    };
                }

                // Atomic single-use OTP claim & transition to PROVISIONING
                const claim = await appRepo.update(
                    {
                        id: application.id as number,
                        status: SellerApplicationStatus.PENDING_OTP,
                        otpHash: application.otpHash,
                    },
                    {
                        status: SellerApplicationStatus.PROVISIONING,
                        otpHash: null,
                        otpAttempts: 0,
                    },
                );

                if (!claim.affected) {
                    return {
                        ok: false,
                        error: 'Verification code is no longer valid. Please request a new code.',
                    };
                }

                application.status = SellerApplicationStatus.PROVISIONING;
                application.otpHash = null;
                application.otpAttempts = 0;

                return { ok: true, application };
            });

        if (!outcome.ok) {
            throw new UserInputError(outcome.error);
        }

        Logger.info(
            `Application ${String(outcome.application.id)} email verified for ${outcome.application.email} — auto-provisioning`,
            loggerCtx,
        );

        const provisioned = await this.provisioningService.provisionFromApplication(
            ctx,
            outcome.application,
            password,
        );

        return this.toResult(provisioned.application, provisioned.channel.code, null);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // resendSellerApplicationOtp
    // ─────────────────────────────────────────────────────────────────────────

    async resendOtp(
        ctx: RequestContext,
        publicToken: string,
    ): Promise<ApplicationResult> {
        if (!this.options.enableSellerApplications) {
            throw new ForbiddenError();
        }

        const ip = ctx.req?.ip ?? 'unknown';
        const trimmedToken = publicToken?.trim();
        if (!trimmedToken) {
            throw new UserInputError('Application session is invalid or has expired.');
        }

        const publicTokenHash = this.tokenService.hmacHash(trimmedToken, 'PUBLIC_TOKEN');

        this.rateLimitGuard.assertAllowed(
            'seller-application-resend:ip',
            ip,
            this.options.rateLimits.verificationInitiation,
        );
        this.rateLimitGuard.assertAllowed(
            'seller-application-resend:token',
            publicTokenHash,
            this.options.rateLimits.verificationInitiation,
        );

        const repo = this.connection.rawConnection.getRepository(SellerApplication);
        const application = await repo.findOne({
            where: { publicTokenHash },
        });
        if (
            !application ||
            (application.status !== SellerApplicationStatus.PENDING_OTP &&
                application.status !== SellerApplicationStatus.EXPIRED)
        ) {
            throw new UserInputError('No pending application found.');
        }

        const cooldownSeconds =
            this.options.otpResendCooldownSeconds ?? OTP_RESEND_COOLDOWN_SECONDS;
        if (application.otpSentAt) {
            const secondsSinceSent =
                (Date.now() - application.otpSentAt.getTime()) / 1000;
            if (secondsSinceSent < cooldownSeconds) {
                const wait = Math.ceil(cooldownSeconds - secondsSinceSent);
                throw new UserInputError(
                    `Please wait ${wait} seconds before requesting a new code.`,
                );
            }
        }

        return this.issueOtpAndSave(ctx, application, null);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // sellerApplicationStatus (authenticated via opaque publicToken)
    // ─────────────────────────────────────────────────────────────────────────

    async getStatus(
        _ctx: RequestContext,
        publicToken: string,
    ): Promise<ApplicationResult | null> {
        const trimmedToken = publicToken?.trim();
        if (!trimmedToken) return null;
        const publicTokenHash = this.tokenService.hmacHash(trimmedToken, 'PUBLIC_TOKEN');
        const repo = this.connection.rawConnection.getRepository(SellerApplication);
        const application = await repo.findOne({
            where: { publicTokenHash },
        });
        if (!application) return null;
        return this.toResult(application, null, null);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Helpers
    // ─────────────────────────────────────────────────────────────────────────

    private async issueOtpAndSave(
        ctx: RequestContext,
        application: SellerApplication,
        publicTokenToReturn: string | null,
    ): Promise<ApplicationResult> {
        const rawOtp = this.generateNumericOtp(OTP_LENGTH);
        const scopeSalt = `${String(application.id)}:EMAIL_OTP`;
        const otpHash = this.tokenService.hmacHash(rawOtp, scopeSalt);
        const ttlMinutes = this.options.otpTtlMinutes ?? OTP_DEFAULT_TTL_MINUTES;
        const otpExpiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

        application.otpHash = otpHash;
        application.otpExpiresAt = otpExpiresAt;
        application.otpAttempts = 0;
        application.otpSentAt = new Date();
        application.status = SellerApplicationStatus.PENDING_OTP;

        const repo = this.connection.rawConnection.getRepository(SellerApplication);
        const saved = await repo.save(application);

        Logger.verbose(
            `OTP issued for application ${String(saved.id)} (expires ${otpExpiresAt.toISOString()})`,
            loggerCtx,
        );

        const encryptedOtp = await encryptVerificationToken(rawOtp);
        const storefrontUrl = this.options.storefrontUrl;
        this.eventBus.publish(
            new SellerApplicationOtpEvent(ctx, {
                applicationId: String(saved.id),
                businessName: saved.businessName,
                recipientEmail: saved.email,
                encryptedOtp,
                expiresAt: otpExpiresAt,
                storefrontUrl,
            }),
        );

        if (this.options.isDev) {
            Logger.warn(
                `[DEV ONLY] Application ${String(saved.id)} OTP: ${rawOtp}`,
                loggerCtx,
            );
        }

        return this.toResult(saved, otpExpiresAt, publicTokenToReturn);
    }

    private async assertValidPassword(
        ctx: RequestContext,
        password: string,
    ): Promise<void> {
        if (!password || password.length < 8) {
            throw new UserInputError(
                'Password must be at least 8 characters long and include a letter and a number.',
            );
        }
        const strategy = this.configService?.authOptions?.passwordValidationStrategy;
        if (strategy) {
            const result = await strategy.validate(ctx, password);
            if (result !== true) {
                throw new UserInputError(
                    typeof result === 'string' && result.trim()
                        ? result
                        : 'Password does not meet security requirements.',
                );
            }
        }
    }

    private generateNumericOtp(length: number): string {
        const max = 10 ** length;
        return crypto.randomInt(0, max).toString().padStart(length, '0');
    }

    private async verifyCaptcha(token: string, remoteIp: string): Promise<void> {
        const secretKey = this.options.recaptchaSecretKey;
        if (!secretKey) {
            if (this.options.isDev) {
                Logger.warn(
                    'RECAPTCHA_SECRET_KEY not set — skipping captcha verification in dev',
                    loggerCtx,
                );
                return;
            }
            Logger.error('RECAPTCHA_SECRET_KEY is not configured in production', loggerCtx);
            throw new UserInputError(
                'Security verification is temporarily unavailable. Please try again later.',
            );
        }

        const body = new URLSearchParams({
            secret: secretKey,
            response: token,
        });
        if (remoteIp && remoteIp !== 'unknown') {
            body.set('remoteip', remoteIp);
        }

        let data: {
            success: boolean;
            score?: number;
            action?: string;
            hostname?: string;
            'error-codes'?: string[];
        };
        try {
            const res = await fetch('https://www.google.com/recaptcha/api/siteverify', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
                body: body.toString(),
                signal: AbortSignal.timeout(CAPTCHA_TIMEOUT_MS),
            });
            data = (await res.json()) as typeof data;
        } catch {
            throw new UserInputError('Could not verify captcha. Please try again.');
        }

        if (!data.success) {
            Logger.warn(
                `reCAPTCHA failed: ${(data['error-codes'] ?? []).join(', ')}`,
                loggerCtx,
            );
            throw new UserInputError('Captcha verification failed. Please try again.');
        }

        if (data.action && data.action !== 'seller_register') {
            Logger.warn(`reCAPTCHA action mismatch: ${data.action}`, loggerCtx);
            throw new UserInputError('Captcha verification failed. Please try again.');
        }

        const allowedHostnames = this.options.recaptchaAllowedHostnames;
        if (
            allowedHostnames.length &&
            (!data.hostname || !allowedHostnames.includes(data.hostname.toLowerCase()))
        ) {
            Logger.warn(`reCAPTCHA hostname mismatch: ${data.hostname ?? 'none'}`, loggerCtx);
            throw new UserInputError('Captcha verification failed. Please try again.');
        }

        const minScore = this.options.recaptchaMinScore ?? 0.5;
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

        if (DISPOSABLE_DOMAINS.has(domain)) {
            throw new UserInputError(
                'Registration is not allowed from disposable email addresses.',
            );
        }
    }

    private toResult(
        application: SellerApplication,
        otpExpiresAtOrChannelCode: Date | string | null,
        publicToken: string | null,
    ): ApplicationResult {
        const channelCode =
            application.status === SellerApplicationStatus.PROVISIONED
                ? typeof otpExpiresAtOrChannelCode === 'string'
                    ? otpExpiresAtOrChannelCode
                    : null
                : null;
        const otpExpiresAt =
            application.status === SellerApplicationStatus.PENDING_OTP
                ? otpExpiresAtOrChannelCode instanceof Date
                    ? otpExpiresAtOrChannelCode
                    : application.otpExpiresAt
                : null;
        return {
            applicationId: application.id,
            publicToken,
            status: application.status,
            provisionedChannelCode: channelCode,
            otpExpiresAt,
        };
    }
}

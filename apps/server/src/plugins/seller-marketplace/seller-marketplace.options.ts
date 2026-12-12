export interface MarketplaceRateLimitRule {
    windowMs: number;
    maxAttempts: number;
}

export interface SellerMarketplaceNotificationPayload {
    type: 'EMAIL_VERIFICATION' | 'PHONE_OTP' | 'ENQUIRY_CREATED' | 'COMPLETION_CONFIRMATION';
    recipient: string;
    subject?: string;
    tokenOrOtp?: string;
    enquiryCode?: string;
    sellerName?: string;
    expiresAt?: Date;
}

export type MarketplaceNotificationDispatcher = (
    payload: SellerMarketplaceNotificationPayload,
) => Promise<void> | void;

export interface SellerMarketplacePluginOptions {
    /**
     * Allow public Shop API seller self-registration on the legacy endpoint.
     * Defaults to false; use the ADR-008 OTP application flow instead.
     */
    enableSelfRegistration?: boolean;
    /**
     * Explicit switch for legacy `registerMarketplaceSeller` & `verifySellerEmailToken`.
     * Defaults to false per ADR-008 / security assessment P0-7.
     */
    enableLegacySellerRegistration?: boolean;
    /**
     * Operational kill switch for Phase 2 ADR-008 seller applications
     * (`startSellerApplication`, `verifySellerApplicationOtp`, `resendSellerApplicationOtp`).
     * Defaults to true.
     */
    enableSellerApplications?: boolean;
    /**
     * When true, phone verification is required before publishing listings or
     * accepting enquiries/payments. Defaults to false (ADR-008 email-verified auto-provisioning).
     */
    requirePhoneVerification?: boolean;
    /**
     * When true, legacy contact-verified sellers enter PENDING_REVIEW
     * and require explicit portal activation before becoming ACTIVE.
     */
    requireManualReviewBeforeActive?: boolean;
    /**
     * Enables Release 1.1 postpaid completion report & buyer confirmation flow.
     * Can be disabled for Release 1.0 launch without dropping schema/records.
     */
    enablePostpaidCompletionWorkflow?: boolean;
    /** Token/OTP lifetimes and limits */
    emailVerificationTtlMinutes?: number;
    otpTtlMinutes?: number;
    otpMaxAttempts?: number;
    otpResendCooldownSeconds?: number;
    phoneOtpTtlMinutes?: number;
    phoneOtpMaxAttempts?: number;
    phoneOtpResendCooldownSeconds?: number;
    buyerConfirmationTtlDays?: number;
    applicationRetentionDays?: number;
    /** Minimum reCAPTCHA v3 score (default 0.5) */
    recaptchaMinScore?: number;
    /** Development mode flag sourced from vendure-config.ts */
    isDev?: boolean;
    /** Storefront base URL sourced from vendure-config.ts */
    storefrontUrl?: string;
    /** Dashboard base URL sourced from vendure-config.ts */
    dashboardUrl?: string;
    /** Server-side Google reCAPTCHA v3 secret key sourced from vendure-config.ts */
    recaptchaSecretKey?: string;
    /** Allowed reCAPTCHA v3 hostnames sourced from vendure-config.ts */
    recaptchaAllowedHostnames?: string[];
    /** Operations notification recipients sourced from vendure-config.ts (ADR-009) */
    sellerNotificationRecipients?: string[];
    /** Maximum categories a seller can select at registration or update (ADR-012) */
    maxSellerCategories?: number;
    /** HMAC secret for contact tokens / OTPs sourced from vendure-config.ts */
    otpHmacSecret?: string;
    /** Per-endpoint rate limits (independent from HardenPlugin) */
    rateLimits?: {
        sellerRegistration?: MarketplaceRateLimitRule;
        verificationInitiation?: MarketplaceRateLimitRule;
        otpAttempt?: MarketplaceRateLimitRule;
        enquirySubmission?: MarketplaceRateLimitRule;
        confirmationAttempt?: MarketplaceRateLimitRule;
        loginAttempt?: MarketplaceRateLimitRule;
    };
    /** Optional notification transport hook (email/SMS adapter) */
    notificationDispatcher?: MarketplaceNotificationDispatcher;
}

export interface ResolvedSellerMarketplacePluginOptions {
    enableSelfRegistration: boolean;
    enableLegacySellerRegistration: boolean;
    enableSellerApplications: boolean;
    requirePhoneVerification: boolean;
    requireManualReviewBeforeActive: boolean;
    enablePostpaidCompletionWorkflow: boolean;
    emailVerificationTtlMinutes: number;
    otpTtlMinutes: number;
    otpMaxAttempts: number;
    otpResendCooldownSeconds: number;
    phoneOtpTtlMinutes: number;
    phoneOtpMaxAttempts: number;
    phoneOtpResendCooldownSeconds: number;
    buyerConfirmationTtlDays: number;
    applicationRetentionDays: number;
    recaptchaMinScore: number;
    isDev: boolean;
    storefrontUrl: string;
    dashboardUrl: string;
    recaptchaSecretKey?: string;
    recaptchaAllowedHostnames: string[];
    sellerNotificationRecipients: string[];
    maxSellerCategories: number;
    otpHmacSecret?: string;
    rateLimits: {
        sellerRegistration: MarketplaceRateLimitRule;
        verificationInitiation: MarketplaceRateLimitRule;
        otpAttempt: MarketplaceRateLimitRule;
        enquirySubmission: MarketplaceRateLimitRule;
        confirmationAttempt: MarketplaceRateLimitRule;
        loginAttempt: MarketplaceRateLimitRule;
    };
    notificationDispatcher?: MarketplaceNotificationDispatcher;
}

export function resolveSellerMarketplaceOptions(
    options?: SellerMarketplacePluginOptions,
): ResolvedSellerMarketplacePluginOptions {
    const parsedMinScore = Number(options?.recaptchaMinScore ?? 0.5);
    const recaptchaMinScore = Number.isFinite(parsedMinScore) ? parsedMinScore : 0.5;
    const storefrontUrl = (options?.storefrontUrl?.trim() || 'http://localhost:3001').replace(/\/+$/, '');
    const dashboardUrl = (options?.dashboardUrl?.trim() || 'http://localhost:3000/dashboard').replace(/\/+$/, '');
    return {
        enableSelfRegistration: options?.enableSelfRegistration ?? true,
        enableLegacySellerRegistration: options?.enableLegacySellerRegistration ?? false,
        enableSellerApplications: options?.enableSellerApplications ?? true,
        requirePhoneVerification: options?.requirePhoneVerification ?? false,
        requireManualReviewBeforeActive: options?.requireManualReviewBeforeActive ?? true,
        enablePostpaidCompletionWorkflow: options?.enablePostpaidCompletionWorkflow ?? false,
        emailVerificationTtlMinutes: options?.emailVerificationTtlMinutes ?? 60 * 24,
        otpTtlMinutes: options?.otpTtlMinutes ?? 10,
        otpMaxAttempts: options?.otpMaxAttempts ?? 5,
        otpResendCooldownSeconds: options?.otpResendCooldownSeconds ?? 60,
        phoneOtpTtlMinutes: options?.phoneOtpTtlMinutes ?? 10,
        phoneOtpMaxAttempts: options?.phoneOtpMaxAttempts ?? 5,
        phoneOtpResendCooldownSeconds: options?.phoneOtpResendCooldownSeconds ?? 60,
        buyerConfirmationTtlDays: options?.buyerConfirmationTtlDays ?? 30,
        applicationRetentionDays: options?.applicationRetentionDays ?? 30,
        recaptchaMinScore,
        isDev: options?.isDev ?? false,
        storefrontUrl,
        dashboardUrl,
        recaptchaSecretKey: options?.recaptchaSecretKey?.trim() || undefined,
        recaptchaAllowedHostnames: (options?.recaptchaAllowedHostnames ?? [])
            .map(h => h.trim().toLowerCase())
            .filter(Boolean),
        sellerNotificationRecipients: (options?.sellerNotificationRecipients ?? [])
            .map(r => r.trim())
            .filter(Boolean),
        maxSellerCategories: Math.max(1, options?.maxSellerCategories ?? 3),
        otpHmacSecret: options?.otpHmacSecret?.trim() || undefined,
        rateLimits: {
            sellerRegistration: options?.rateLimits?.sellerRegistration ?? {
                windowMs: 15 * 60 * 1000,
                maxAttempts: 5,
            },
            verificationInitiation: options?.rateLimits?.verificationInitiation ?? {
                windowMs: 15 * 60 * 1000,
                maxAttempts: 5,
            },
            otpAttempt: options?.rateLimits?.otpAttempt ?? {
                windowMs: 15 * 60 * 1000,
                maxAttempts: 10,
            },
            enquirySubmission: options?.rateLimits?.enquirySubmission ?? {
                windowMs: 10 * 60 * 1000,
                maxAttempts: 10,
            },
            confirmationAttempt: options?.rateLimits?.confirmationAttempt ?? {
                windowMs: 15 * 60 * 1000,
                maxAttempts: 10,
            },
            loginAttempt: options?.rateLimits?.loginAttempt ?? {
                windowMs: 15 * 60 * 1000,
                maxAttempts: 15,
            },
        },
        notificationDispatcher: options?.notificationDispatcher,
    };
}

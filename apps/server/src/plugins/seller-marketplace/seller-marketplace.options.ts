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
     * Allow public Shop API seller self-registration.
     * Defaults to true; set to false for staff-only provisioning.
     */
    enableSelfRegistration?: boolean;
    /**
     * When true (default), contact-verified sellers enter PENDING_REVIEW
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
    phoneOtpTtlMinutes?: number;
    phoneOtpMaxAttempts?: number;
    phoneOtpResendCooldownSeconds?: number;
    buyerConfirmationTtlDays?: number;
    /** Per-endpoint rate limits (independent from HardenPlugin) */
    rateLimits?: {
        sellerRegistration?: MarketplaceRateLimitRule;
        verificationInitiation?: MarketplaceRateLimitRule;
        otpAttempt?: MarketplaceRateLimitRule;
        enquirySubmission?: MarketplaceRateLimitRule;
        confirmationAttempt?: MarketplaceRateLimitRule;
    };
    /** Optional notification transport hook (email/SMS adapter) */
    notificationDispatcher?: MarketplaceNotificationDispatcher;
}

export interface ResolvedSellerMarketplacePluginOptions {
    enableSelfRegistration: boolean;
    requireManualReviewBeforeActive: boolean;
    enablePostpaidCompletionWorkflow: boolean;
    emailVerificationTtlMinutes: number;
    phoneOtpTtlMinutes: number;
    phoneOtpMaxAttempts: number;
    phoneOtpResendCooldownSeconds: number;
    buyerConfirmationTtlDays: number;
    rateLimits: {
        sellerRegistration: MarketplaceRateLimitRule;
        verificationInitiation: MarketplaceRateLimitRule;
        otpAttempt: MarketplaceRateLimitRule;
        enquirySubmission: MarketplaceRateLimitRule;
        confirmationAttempt: MarketplaceRateLimitRule;
    };
    notificationDispatcher?: MarketplaceNotificationDispatcher;
}

export function resolveSellerMarketplaceOptions(
    options?: SellerMarketplacePluginOptions,
): ResolvedSellerMarketplacePluginOptions {
    return {
        enableSelfRegistration: options?.enableSelfRegistration ?? true,
        requireManualReviewBeforeActive: options?.requireManualReviewBeforeActive ?? true,
        enablePostpaidCompletionWorkflow: options?.enablePostpaidCompletionWorkflow ?? false,
        emailVerificationTtlMinutes: options?.emailVerificationTtlMinutes ?? 60 * 24,
        phoneOtpTtlMinutes: options?.phoneOtpTtlMinutes ?? 10,
        phoneOtpMaxAttempts: options?.phoneOtpMaxAttempts ?? 5,
        phoneOtpResendCooldownSeconds: options?.phoneOtpResendCooldownSeconds ?? 60,
        buyerConfirmationTtlDays: options?.buyerConfirmationTtlDays ?? 30,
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
        },
        notificationDispatcher: options?.notificationDispatcher,
    };
}

export {};

// Here we declare the members of the process.env object, so that we
// can use them in our application code in a type-safe manner.
declare global {
    namespace NodeJS {
        interface ProcessEnv {
            APP_ENV: string;
            VENDURE_SERVER_PORT: string;
            PORT: string;
            COOKIE_SECRET: string;
            SUPERADMIN_USERNAME: string;
            SUPERADMIN_PASSWORD: string;
            CORS_ORIGINS?: string;
            /** Required outside dev (DEC-093); production checks live in infrastructure/production-env.ts. */
            OTP_HMAC_SECRET?: string;
            DASHBOARD_URL?: string;
            /** S3-compatible asset storage, required outside dev (DEC-096); checks live in infrastructure/asset-storage.config.ts. */
            S3_BUCKET?: string;
            S3_REGION?: string;
            S3_ACCESS_KEY_ID?: string;
            S3_SECRET_ACCESS_KEY?: string;
            /** https origin; needed for providers other than AWS. */
            S3_ENDPOINT?: string;
            /** `true` or `false`; unset means false. */
            S3_FORCE_PATH_STYLE?: string;
            EMAIL_FROM_ADDRESS?: string;
            SELLER_NOTIFICATION_RECIPIENTS?: string;
            /** Unset or blank means 1 (DEC-093). */
            TRUST_PROXY_HOPS?: string;
            /** `true` opens review submission. Unset or blank: open in dev, closed in production (DEC-074 item 3). */
            REVIEWS_SUBMISSION_OPEN?: string;
            DB_HOST: string;
            DB_PORT: number;
            DB_NAME: string;
            DB_USERNAME: string;
            DB_PASSWORD: string;
            DB_SCHEMA: string;
            /** BigBlueButton (DEC-077, DEC-078). The key is required outside dev; the rest fall back to defaults. */
            BBB_SERVER_SECRET_ENCRYPTION_KEY?: string;
            BBB_SERVER_SECRET_ENCRYPTION_KEY_PREVIOUS?: string;
            BBB_JOIN_GRACE_SECONDS?: string;
            BBB_POLL_INTERVAL_SECONDS?: string;
            BBB_END_BUFFER_SECONDS?: string;
            BBB_CALLBACK_BASE_URL?: string;
            /** ADR-014 per-order fee. Mode is `SHADOW` (default) or `NETTED`; amount is whole paise. Validated in infrastructure/razorpay-fee-config.ts. */
            RAZORPAY_PER_ORDER_FEE_MODE?: string;
            RAZORPAY_PER_ORDER_FEE_PAISE?: string;
        }
    }
}

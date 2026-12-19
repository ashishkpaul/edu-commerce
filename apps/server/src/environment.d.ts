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
        }
    }
}

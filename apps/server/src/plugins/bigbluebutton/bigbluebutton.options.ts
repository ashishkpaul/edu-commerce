export interface BigBlueButtonPluginOptions {
    /**
     * Master key for the stored BBB server secrets (AES-256-GCM, PLUGIN-ROADMAP B12). At least 32 characters.
     * Read from `BBB_SERVER_SECRET_ENCRYPTION_KEY` in `vendure-config.ts`. Without it no server secret can be
     * stored or used, and the plugin refuses to start in production.
     */
    serverSecretEncryptionKey?: string;
    /** Previous master key, kept while secrets are re-encrypted after a rotation. Read from `..._PREVIOUS`. */
    previousServerSecretEncryptionKey?: string;
    /** Development only: allow plain `http` BBB server URLs (a local test server). Production needs `https`. */
    allowInsecureServerUrls?: boolean;
}

export interface ResolvedBigBlueButtonPluginOptions {
    serverSecretEncryptionKey?: string;
    previousServerSecretEncryptionKey?: string;
    allowInsecureServerUrls: boolean;
}

export const MIN_ENCRYPTION_KEY_LENGTH = 32;

export function resolveBigBlueButtonOptions(
    options: BigBlueButtonPluginOptions = {},
): ResolvedBigBlueButtonPluginOptions {
    return {
        serverSecretEncryptionKey: options.serverSecretEncryptionKey?.trim() || undefined,
        previousServerSecretEncryptionKey: options.previousServerSecretEncryptionKey?.trim() || undefined,
        allowInsecureServerUrls: options.allowInsecureServerUrls === true,
    };
}

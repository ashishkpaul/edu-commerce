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
    /**
     * Seconds added to a meeting's `duration` so a buyer who joins a little late is not cut off before the
     * allowance runs out (ADR-005: duration covers cap + join grace + poll interval + end buffer). Default 300.
     */
    joinGraceSeconds?: number;
    /** How often a running meeting is polled (Task 14.5). Counted into `duration`. Default 60. */
    pollIntervalSeconds?: number;
    /** Extra time after the last poll before BBB force-ends the meeting. Default 120. */
    endBufferSeconds?: number;
    /** Timeout for one BBB API call. Default 10000 ms. */
    requestTimeoutMs?: number;
    /**
     * Where the invited person opens an invite: the link is this URL plus `/` plus the token. Read from the existing
     * `STOREFRONT_URL` in `vendure-config.ts`. The page behind it calls the Shop API (`bbbInviteAccess`,
     * `joinBbbRoomAsAttendee`). Without it the seller is given the token only.
     */
    inviteBaseUrl?: string;
    /** Create attempts for one meeting before it is marked failed and its reservation released. Default 3. */
    maxCreateAttempts?: number;
    /**
     * Public origin of this server, such as `https://api.example.com`, where BBB can reach the end-of-meeting
     * callback (Task 14.5). Read from `BBB_CALLBACK_BASE_URL` in `vendure-config.ts`. Optional: without it no
     * callback URL is sent and the reconciliation job alone closes finished meetings, up to a minute later.
     */
    callbackBaseUrl?: string;
}

export interface ResolvedBigBlueButtonPluginOptions {
    serverSecretEncryptionKey?: string;
    previousServerSecretEncryptionKey?: string;
    allowInsecureServerUrls: boolean;
    joinGraceSeconds: number;
    pollIntervalSeconds: number;
    endBufferSeconds: number;
    requestTimeoutMs: number;
    maxCreateAttempts: number;
    inviteBaseUrl?: string;
    callbackBaseUrl?: string;
}

function positiveInt(value: number | undefined, fallback: number, max: number): number {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= max ? value : fallback;
}

export const MIN_ENCRYPTION_KEY_LENGTH = 32;

export function resolveBigBlueButtonOptions(
    options: BigBlueButtonPluginOptions = {},
): ResolvedBigBlueButtonPluginOptions {
    return {
        serverSecretEncryptionKey: options.serverSecretEncryptionKey?.trim() || undefined,
        previousServerSecretEncryptionKey: options.previousServerSecretEncryptionKey?.trim() || undefined,
        allowInsecureServerUrls: options.allowInsecureServerUrls === true,
        joinGraceSeconds: positiveInt(options.joinGraceSeconds, 300, 3600),
        pollIntervalSeconds: positiveInt(options.pollIntervalSeconds, 60, 600),
        endBufferSeconds: positiveInt(options.endBufferSeconds, 120, 3600),
        requestTimeoutMs: positiveInt(options.requestTimeoutMs, 10_000, 60_000),
        maxCreateAttempts: positiveInt(options.maxCreateAttempts, 3, 10),
        inviteBaseUrl: options.inviteBaseUrl?.trim() || undefined,
        callbackBaseUrl: options.callbackBaseUrl?.trim().replace(/\/+$/, '') || undefined,
    };
}

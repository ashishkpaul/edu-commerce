import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Request and response signing for the dispatch provider boundary (PROVISIONAL scheme `v1`, to be frozen with
 * the driver platform). `signature = HMAC-SHA256(secret, "<timestamp>.<rawBody>")`, sent as `v1=<lowercase hex>`
 * with a Unix-seconds timestamp. The signature covers the exact bytes sent, so nothing is re-serialised.
 *
 * Pure functions, no clock of their own (the caller passes `nowSeconds`), no logging, and none of them throws on
 * attacker-controlled input: a bad header is a result, not an exception. There is deliberately no fallback key:
 * a missing or short secret is an error at construction time, never a silent random key.
 */

export const SIGNATURE_VERSION_PREFIX = 'v1=';
export const KEY_ID_HEADER = 'x-key-id';
export const TIMESTAMP_HEADER = 'x-timestamp';
export const SIGNATURE_HEADER = 'x-signature';
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';

/** How far a timestamp may differ from "now", in either direction. */
export const DEFAULT_TIMESTAMP_TOLERANCE_SECONDS = 300;
export const MIN_SIGNING_SECRET_LENGTH = 32;

const TIMESTAMP_PATTERN = /^[0-9]{10}$/;
const SIGNATURE_PATTERN = /^v1=[0-9a-f]{64}$/;

export function assertUsableSigningSecret(secret: unknown, label = 'signing secret'): asserts secret is string {
    if (typeof secret !== 'string' || secret.length < MIN_SIGNING_SECRET_LENGTH) {
        // Never include the value.
        throw new Error(`The ${label} must be at least ${MIN_SIGNING_SECRET_LENGTH} characters.`);
    }
}

export function signPayload(input: { secret: string; timestampSeconds: number; rawBody: string | Buffer }): string {
    assertUsableSigningSecret(input.secret);
    if (!Number.isInteger(input.timestampSeconds) || !TIMESTAMP_PATTERN.test(String(input.timestampSeconds))) {
        throw new Error('The timestamp must be a ten-digit Unix time in seconds.');
    }
    const body = typeof input.rawBody === 'string' ? Buffer.from(input.rawBody, 'utf8') : input.rawBody;
    const digest = createHmac('sha256', input.secret).update(`${input.timestampSeconds}.`).update(body).digest('hex');
    return `${SIGNATURE_VERSION_PREFIX}${digest}`;
}

export type SignatureFailure =
    | 'MISSING_HEADER'
    | 'BAD_TIMESTAMP'
    | 'STALE_TIMESTAMP'
    | 'BAD_SIGNATURE_FORMAT'
    | 'SIGNATURE_MISMATCH'
    | 'NO_SECRET';

export type VerifyResult = { ok: true; secretIndex: number } | { ok: false; reason: SignatureFailure };

/**
 * Checks a signature against one or more secrets (current first, then any previous one during rotation).
 * The result says which secret matched. Comparison is constant-time.
 */
export function verifySignature(input: {
    secrets: readonly string[];
    timestampHeader: string | null | undefined;
    signatureHeader: string | null | undefined;
    rawBody: string | Buffer;
    nowSeconds: number;
    toleranceSeconds?: number;
}): VerifyResult {
    const usable = input.secrets.filter(s => typeof s === 'string' && s.length >= MIN_SIGNING_SECRET_LENGTH);
    if (usable.length === 0) return { ok: false, reason: 'NO_SECRET' };
    if (!input.timestampHeader || !input.signatureHeader) return { ok: false, reason: 'MISSING_HEADER' };
    if (!TIMESTAMP_PATTERN.test(input.timestampHeader)) return { ok: false, reason: 'BAD_TIMESTAMP' };
    const timestamp = Number(input.timestampHeader);
    const tolerance = input.toleranceSeconds ?? DEFAULT_TIMESTAMP_TOLERANCE_SECONDS;
    if (Math.abs(input.nowSeconds - timestamp) > tolerance) return { ok: false, reason: 'STALE_TIMESTAMP' };
    if (!SIGNATURE_PATTERN.test(input.signatureHeader)) return { ok: false, reason: 'BAD_SIGNATURE_FORMAT' };

    const received = Buffer.from(input.signatureHeader.slice(SIGNATURE_VERSION_PREFIX.length), 'hex');
    for (const [index, secret] of input.secrets.entries()) {
        if (!usable.includes(secret)) continue;
        const expected = Buffer.from(signPayload({ secret, timestampSeconds: timestamp, rawBody: input.rawBody }).slice(SIGNATURE_VERSION_PREFIX.length), 'hex');
        if (expected.length === received.length && timingSafeEqual(expected, received)) return { ok: true, secretIndex: index };
    }
    return { ok: false, reason: 'SIGNATURE_MISMATCH' };
}

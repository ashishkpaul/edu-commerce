import {
    DispatchCreateRequestV1,
    parseDispatchReceipt,
    parseDispatchRefusal,
    validateDispatchCreateRequest,
} from '../../fulfilment-contracts';
import {
    assertUsableSigningSecret,
    IDEMPOTENCY_KEY_HEADER,
    KEY_ID_HEADER,
    SIGNATURE_HEADER,
    signPayload,
    TIMESTAMP_HEADER,
    verifySignature,
} from '../signing/hmac-signing';
import { DispatchCreateOutcome, DispatchProvider, UntrustedResponseReason } from './dispatch-provider';
import { normaliseProviderBaseUrl } from './provider-url';

export const LOCAL_HUB_PROVIDER_CODE = 'local-hub';
/** PROVISIONAL path, frozen with the driver platform later. */
export const LOCAL_HUB_CREATE_PATH = '/v1/dispatches';
export const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_REQUEST_BYTES = 64 * 1024;

/** All settings are passed in. This file never reads `process.env` (AGENTS.md). */
export interface LocalHubProviderConfig {
    baseUrl: string;
    keyId: string;
    signingSecret: string;
    /** Accepted for verifying responses only, during key rotation. Never used to sign. */
    previousSigningSecret?: string;
    /** Development and tests only. */
    allowInsecureHttp?: boolean;
    requestTimeoutMs?: number;
    maxResponseBytes?: number;
    /** Clock in milliseconds; defaults to `Date.now`. Injected by tests. */
    nowMs?: () => number;
}

/**
 * HTTP client for the `local-hub` provider (the driver platform). One signed, idempotent `POST` per call; it
 * never retries by itself (the job does, with the same `dispatchRequestId`). It refuses redirects and oversized
 * answers, applies a hard timeout, verifies the signature and timestamp of every answer it relies on, and
 * checks the answer is for the request it sent.
 *
 * Failure reporting is by reason code only: no outcome, error or log line contains the URL, a header, the
 * secret, the response body or any personal data.
 */
export class LocalHubProvider implements DispatchProvider {
    readonly code = LOCAL_HUB_PROVIDER_CODE;
    private readonly createUrl: string;
    private readonly verifySecrets: string[];
    private readonly timeoutMs: number;
    private readonly maxResponseBytes: number;
    private readonly nowMs: () => number;

    constructor(private readonly config: LocalHubProviderConfig) {
        const url = normaliseProviderBaseUrl(config.baseUrl, { allowInsecure: config.allowInsecureHttp === true });
        if ('error' in url) throw new Error(url.error);
        if (typeof config.keyId !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(config.keyId)) {
            throw new Error('The provider key id is required: 1 to 64 letters, digits, ".", "-" or "_".');
        }
        assertUsableSigningSecret(config.signingSecret, 'provider signing secret');
        if (config.previousSigningSecret !== undefined) assertUsableSigningSecret(config.previousSigningSecret, 'previous provider signing secret');
        this.createUrl = `${url.url}${LOCAL_HUB_CREATE_PATH}`;
        this.verifySecrets = [config.signingSecret, ...(config.previousSigningSecret ? [config.previousSigningSecret] : [])];
        this.timeoutMs = config.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
        this.maxResponseBytes = config.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
        this.nowMs = config.nowMs ?? Date.now;
    }

    async createDispatch(request: DispatchCreateRequestV1, options: { signal?: AbortSignal } = {}): Promise<DispatchCreateOutcome> {
        const validation = validateDispatchCreateRequest(request);
        if (!validation.ok) return { kind: 'INVALID_REQUEST', errors: validation.errors };

        const rawBody = JSON.stringify(validation.value);
        if (Buffer.byteLength(rawBody, 'utf8') > MAX_REQUEST_BYTES) return { kind: 'INVALID_REQUEST', errors: ['request: too large'] };
        const timestampSeconds = Math.floor(this.nowMs() / 1000);
        const signature = signPayload({ secret: this.config.signingSecret, timestampSeconds, rawBody });

        let status: number;
        let headers: Headers;
        let text: string;
        try {
            const signals = [AbortSignal.timeout(this.timeoutMs), ...(options.signal ? [options.signal] : [])];
            const res = await fetch(this.createUrl, {
                method: 'POST',
                redirect: 'manual',
                signal: AbortSignal.any(signals),
                headers: {
                    'content-type': 'application/json',
                    accept: 'application/json',
                    [KEY_ID_HEADER]: this.config.keyId,
                    [TIMESTAMP_HEADER]: String(timestampSeconds),
                    [SIGNATURE_HEADER]: signature,
                    [IDEMPOTENCY_KEY_HEADER]: validation.value.dispatchRequestId,
                },
                body: rawBody,
            });
            status = res.status;
            headers = res.headers;
            if (status >= 300 && status < 400) {
                await res.body?.cancel();
                return { kind: 'UNTRUSTED_RESPONSE', reason: 'REDIRECT_REFUSED' };
            }
            const read = await this.readLimited(res);
            if (read === 'TOO_LARGE') return { kind: 'UNTRUSTED_RESPONSE', reason: 'RESPONSE_TOO_LARGE' };
            text = read;
        } catch (error) {
            const name = (error as Error)?.name;
            return { kind: 'RETRYABLE_FAILURE', reason: name === 'TimeoutError' || name === 'AbortError' ? 'TIMEOUT' : 'NETWORK' };
        }

        if (status >= 500) return { kind: 'RETRYABLE_FAILURE', reason: 'HTTP_5XX' };
        if (status === 429) return { kind: 'RETRYABLE_FAILURE', reason: 'RATE_LIMITED' };
        if (status === 408) return { kind: 'RETRYABLE_FAILURE', reason: 'REQUEST_TIMEOUT' };

        const trust = this.checkAnswerSignature(headers, text);
        if (status >= 200 && status < 300) {
            if (trust !== 'OK') return { kind: 'UNTRUSTED_RESPONSE', reason: trust };
            const json = parseJson(text);
            if (json === undefined) return { kind: 'UNTRUSTED_RESPONSE', reason: 'MALFORMED_RESPONSE' };
            const parsed = parseDispatchReceipt(json, validation.value.dispatchRequestId);
            if (!parsed.ok) return { kind: 'UNTRUSTED_RESPONSE', reason: parsed.reason === 'ID_MISMATCH' ? 'ID_MISMATCH' : 'MALFORMED_RESPONSE' };
            return { kind: 'RECEIVED', receipt: parsed.value };
        }
        if (status >= 400 && status < 500) {
            // Any 4xx means the request was not accepted. The stated reason is believed only if the refusal is
            // signed, valid and bound to the request that was sent. A signed refusal for another request is not an
            // answer to this one (`UNTRUSTED_RESPONSE`); one with no usable id is simply not believed.
            if (trust === 'OK') {
                const json = parseJson(text);
                const refusal = json === undefined ? undefined : parseDispatchRefusal(json, validation.value.dispatchRequestId);
                if (refusal?.ok) return { kind: 'REFUSED', code: refusal.value.code };
                if (refusal && refusal.reason === 'ID_MISMATCH') return { kind: 'UNTRUSTED_RESPONSE', reason: 'ID_MISMATCH' };
            }
            return { kind: 'REFUSED', code: 'UNVERIFIED_REJECTION' };
        }
        return { kind: 'UNTRUSTED_RESPONSE', reason: 'UNEXPECTED_STATUS' };
    }

    private checkAnswerSignature(headers: Headers, rawBody: string): 'OK' | UntrustedResponseReason {
        const result = verifySignature({
            secrets: this.verifySecrets,
            timestampHeader: headers.get(TIMESTAMP_HEADER),
            signatureHeader: headers.get(SIGNATURE_HEADER),
            rawBody,
            nowSeconds: Math.floor(this.nowMs() / 1000),
        });
        if (result.ok) return 'OK';
        if (result.reason === 'MISSING_HEADER') return 'MISSING_SIGNATURE';
        if (result.reason === 'STALE_TIMESTAMP') return 'STALE_TIMESTAMP';
        return 'BAD_SIGNATURE';
    }

    private async readLimited(res: Response): Promise<string | 'TOO_LARGE'> {
        const declared = Number(res.headers.get('content-length'));
        if (Number.isFinite(declared) && declared > this.maxResponseBytes) {
            await res.body?.cancel();
            return 'TOO_LARGE';
        }
        const reader = res.body?.getReader();
        if (!reader) return '';
        const chunks: Uint8Array[] = [];
        let total = 0;
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.length;
            if (total > this.maxResponseBytes) {
                await reader.cancel();
                return 'TOO_LARGE';
            }
            chunks.push(value);
        }
        return Buffer.concat(chunks).toString('utf8');
    }
}

function parseJson(text: string): unknown | undefined {
    try {
        return JSON.parse(text);
    } catch {
        return undefined;
    }
}

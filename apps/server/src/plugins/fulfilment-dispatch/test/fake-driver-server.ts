import { createHash } from 'crypto';
import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import { AddressInfo } from 'net';

import {
    DISPATCH_RECEIPT_CONTRACT_VERSION,
    DISPATCH_REFUSAL_CONTRACT_VERSION,
    DispatchRefusalCode,
    validateDispatchCreateRequest,
} from '../../fulfilment-contracts';
import {
    IDEMPOTENCY_KEY_HEADER,
    KEY_ID_HEADER,
    SIGNATURE_HEADER,
    signPayload,
    TIMESTAMP_HEADER,
    verifySignature,
} from '../signing/hmac-signing';
import { LOCAL_HUB_CREATE_PATH } from '../provider/local-hub-provider';

export type FakeDriverMode =
    | 'ok'
    | 'out-of-range'
    | 'unavailable'
    | 'rate-limited'
    | 'slow'
    | 'garbage'
    | 'unsigned'
    | 'bad-signature'
    | 'stale-timestamp'
    | 'wrong-id'
    | 'refusal-wrong-id'
    | 'refusal-no-id'
    | 'redirect'
    | 'huge'
    | 'unsigned-rejection';

/**
 * A stand-in for the driver platform's dispatch-create endpoint (same idea as `fake-bbb-server.ts`). TEST ONLY:
 * an architecture spec forbids production code from importing it. It verifies the request signature, timestamp,
 * key id and contract exactly as a real provider must, de-duplicates by `dispatchRequestId` (so a retry never
 * makes a second delivery), signs its answers, and can misbehave in the ways a real service does.
 *
 * It answers with a durable-receipt only. It never produces rider-assignment information (DEC-106).
 */
export class FakeDriverServer {
    mode: FakeDriverMode = 'ok';
    /** Drop the connection (after recording the dispatch) for this many upcoming requests: the response is lost. */
    dropAfterAccept = 0;
    /** Delay used by `slow` mode, in ms. */
    slowMs = 1000;
    readonly calls: Array<{ idempotencyKey: string | undefined; keyId: string | undefined; outcome: string }> = [];
    private readonly dispatches = new Map<string, { bodyHash: string; providerReference: string; receivedAt: string }>();
    private server!: Server;
    private seq = 0;

    constructor(
        readonly keyId: string,
        /** Secrets the server accepts for requests; the first one also signs its answers. */
        readonly secrets: string[],
        private readonly nowMs: () => number = Date.now,
    ) {}

    get baseUrl(): string {
        return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    }

    /** How many distinct deliveries exist: one per `dispatchRequestId`, however many times it was sent. */
    get distinctDispatches(): number {
        return this.dispatches.size;
    }

    reset(): void {
        this.mode = 'ok';
        this.dropAfterAccept = 0;
        this.slowMs = 1000;
        this.calls.length = 0;
        this.dispatches.clear();
        this.seq = 0;
    }

    async start(): Promise<void> {
        this.server = createServer((req, res) => {
            this.handle(req, res).catch(() => {
                if (!res.headersSent) res.writeHead(500);
                res.end();
            });
        });
        await new Promise<void>(resolve => this.server.listen(0, '127.0.0.1', resolve));
    }

    async stop(): Promise<void> {
        this.server.closeAllConnections();
        await new Promise<void>(resolve => this.server.close(() => resolve()));
    }

    private signedJson(res: ServerResponse, status: number, payload: unknown, tweak: { timestampSkewSeconds?: number; badSignature?: boolean; unsigned?: boolean } = {}): void {
        const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
        const headers: Record<string, string | number> = { 'content-type': 'application/json' };
        if (!tweak.unsigned) {
            const ts = Math.floor(this.nowMs() / 1000) + (tweak.timestampSkewSeconds ?? 0);
            headers[TIMESTAMP_HEADER] = String(ts);
            headers[SIGNATURE_HEADER] = tweak.badSignature
                ? signPayload({ secret: `${this.secrets[0]}-not-the-key`, timestampSeconds: ts, rawBody: body })
                : signPayload({ secret: this.secrets[0], timestampSeconds: ts, rawBody: body });
        }
        res.writeHead(status, headers);
        res.end(body);
    }

    private refuse(res: ServerResponse, status: number, code: DispatchRefusalCode, dispatchRequestId?: string, signed = true): void {
        this.signedJson(res, status, { contractVersion: DISPATCH_REFUSAL_CONTRACT_VERSION, code, dispatchRequestId }, { unsigned: !signed });
    }

    private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const raw = Buffer.concat(chunks);
        const idempotencyKey = req.headers[IDEMPOTENCY_KEY_HEADER] as string | undefined;
        const keyId = req.headers[KEY_ID_HEADER] as string | undefined;
        const record = (outcome: string) => this.calls.push({ idempotencyKey, keyId, outcome });

        if (req.method !== 'POST' || req.url !== LOCAL_HUB_CREATE_PATH) {
            record('not-found');
            res.writeHead(404);
            res.end();
            return;
        }
        // Authentication first, exactly as a real provider: unknown key, then signature and timestamp over the raw bytes.
        if (keyId !== this.keyId) {
            record('unknown-key');
            return this.refuse(res, 401, 'UNAUTHORISED', undefined, false);
        }
        const verified = verifySignature({
            secrets: this.secrets,
            timestampHeader: req.headers[TIMESTAMP_HEADER] as string | undefined,
            signatureHeader: req.headers[SIGNATURE_HEADER] as string | undefined,
            rawBody: raw,
            nowSeconds: Math.floor(this.nowMs() / 1000),
        });
        if (!verified.ok) {
            record(`auth-${verified.reason}`);
            return this.refuse(res, 401, 'UNAUTHORISED', undefined, false);
        }

        let parsed: unknown;
        try {
            parsed = JSON.parse(raw.toString('utf8'));
        } catch {
            record('malformed-request');
            return this.refuse(res, 422, 'VALIDATION_FAILED');
        }
        const validation = validateDispatchCreateRequest(parsed);
        if (!validation.ok) {
            record('invalid-request');
            return this.refuse(res, 422, 'VALIDATION_FAILED');
        }
        const request = validation.value;
        if (idempotencyKey !== request.dispatchRequestId) {
            record('idempotency-header-mismatch');
            return this.refuse(res, 422, 'VALIDATION_FAILED', request.dispatchRequestId);
        }

        switch (this.mode) {
            case 'unavailable':
                record('unavailable');
                res.writeHead(503);
                res.end();
                return;
            case 'rate-limited':
                record('rate-limited');
                res.writeHead(429);
                res.end();
                return;
            case 'out-of-range':
                record('out-of-range');
                return this.refuse(res, 422, 'OUT_OF_RANGE', request.dispatchRequestId);
            case 'refusal-wrong-id':
                record('refusal-wrong-id');
                return this.refuse(res, 422, 'OUT_OF_RANGE', 'some-other-request-id');
            case 'refusal-no-id':
                record('refusal-no-id');
                return this.refuse(res, 422, 'OUT_OF_RANGE');
            case 'unsigned-rejection':
                record('unsigned-rejection');
                return this.refuse(res, 403, 'NOT_SERVICEABLE', request.dispatchRequestId, false);
            case 'redirect':
                record('redirect');
                res.writeHead(302, { location: 'http://127.0.0.1:1/elsewhere' });
                res.end();
                return;
            case 'slow':
                await new Promise(r => setTimeout(r, this.slowMs));
                break;
            default:
                break;
        }

        // De-duplicate by the idempotency key. Same key and same body replays; same key and a different body conflicts.
        const bodyHash = createHash('sha256').update(raw).digest('hex');
        const existing = this.dispatches.get(request.dispatchRequestId);
        if (existing && existing.bodyHash !== bodyHash) {
            record('idempotency-conflict');
            return this.refuse(res, 409, 'IDEMPOTENCY_CONFLICT', request.dispatchRequestId);
        }
        const entry =
            existing ??
            (() => {
                this.seq += 1;
                const created = { bodyHash, providerReference: `FAKE-DRV-${this.seq}`, receivedAt: new Date(this.nowMs()).toISOString() };
                this.dispatches.set(request.dispatchRequestId, created);
                return created;
            })();

        if (this.dropAfterAccept > 0) {
            // The dispatch is durably recorded, but the answer never arrives: the caller cannot know.
            this.dropAfterAccept -= 1;
            record('accepted-answer-dropped');
            req.socket.destroy();
            return;
        }

        const receipt = {
            contractVersion: DISPATCH_RECEIPT_CONTRACT_VERSION,
            dispatchRequestId: this.mode === 'wrong-id' ? 'some-other-request-id' : request.dispatchRequestId,
            providerReference: entry.providerReference,
            receivedAt: entry.receivedAt,
            duplicate: existing !== undefined,
        };
        record(existing ? 'replayed' : 'accepted');
        switch (this.mode) {
            case 'garbage':
                return this.signedJson(res, 200, 'this is not json');
            case 'unsigned':
                return this.signedJson(res, 200, receipt, { unsigned: true });
            case 'bad-signature':
                return this.signedJson(res, 200, receipt, { badSignature: true });
            case 'stale-timestamp':
                return this.signedJson(res, 200, receipt, { timestampSkewSeconds: -3600 });
            case 'huge':
                return this.signedJson(res, 200, JSON.stringify({ ...receipt, padding: 'x'.repeat(200_000) }));
            default:
                return this.signedJson(res, existing ? 200 : 201, receipt);
        }
    }
}

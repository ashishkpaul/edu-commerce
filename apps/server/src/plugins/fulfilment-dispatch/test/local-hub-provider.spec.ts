import { createServer, IncomingHttpHeaders, Server } from 'http';
import { AddressInfo } from 'net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DISPATCH_RECEIPT_CONTRACT_VERSION } from '../../fulfilment-contracts';
import { LOCAL_HUB_CREATE_PATH, LocalHubProvider, LocalHubProviderConfig } from '../provider/local-hub-provider';
import { signPayload, SIGNATURE_HEADER, TIMESTAMP_HEADER } from '../signing/hmac-signing';
import { TEST_KEY_ID, TEST_PREVIOUS_SECRET, TEST_SECRET, validRequest } from './dispatch-fixtures';
import { FakeDriverServer } from './fake-driver-server';

const fake = new FakeDriverServer(TEST_KEY_ID, [TEST_SECRET, TEST_PREVIOUS_SECRET]);

function provider(over: Partial<LocalHubProviderConfig> = {}) {
    return new LocalHubProvider({
        baseUrl: fake.baseUrl,
        keyId: TEST_KEY_ID,
        signingSecret: TEST_SECRET,
        allowInsecureHttp: true,
        requestTimeoutMs: 2000,
        ...over,
    });
}

beforeAll(() => fake.start());
afterAll(() => fake.stop());
beforeEach(() => fake.reset());

describe('LocalHubProvider against the fake driver (PR C1)', () => {
    describe('success and idempotency', () => {
        it('receives a durable receipt: the provider accepted the request, no rider is involved', async () => {
            const outcome = await provider().createDispatch(validRequest());
            expect(outcome.kind).toBe('RECEIVED');
            if (outcome.kind !== 'RECEIVED') return;
            expect(outcome.receipt).toMatchObject({
                contractVersion: DISPATCH_RECEIPT_CONTRACT_VERSION,
                dispatchRequestId: 'dr_0123456789abcdef',
                providerReference: 'FAKE-DRV-1',
                duplicate: false,
            });
            expect(Object.keys(outcome.receipt).sort()).toEqual(['contractVersion', 'dispatchRequestId', 'duplicate', 'providerReference', 'receivedAt']);
            expect(fake.distinctDispatches).toBe(1);
            expect(fake.calls).toEqual([{ idempotencyKey: 'dr_0123456789abcdef', keyId: TEST_KEY_ID, outcome: 'accepted' }]);
        });

        it('sending the same request again replays: same reference, flagged duplicate, still one delivery', async () => {
            const p = provider();
            const first = await p.createDispatch(validRequest());
            const second = await p.createDispatch(validRequest());
            expect(first.kind === 'RECEIVED' && second.kind === 'RECEIVED').toBe(true);
            if (first.kind !== 'RECEIVED' || second.kind !== 'RECEIVED') return;
            expect(second.receipt.providerReference).toBe(first.receipt.providerReference);
            expect(second.receipt.duplicate).toBe(true);
            expect(fake.distinctDispatches).toBe(1);
        });

        it('two different requests are two deliveries', async () => {
            const p = provider();
            await p.createDispatch(validRequest());
            await p.createDispatch(validRequest({ dispatchRequestId: 'dr_fedcba9876543210' }));
            expect(fake.distinctDispatches).toBe(2);
        });

        it('the same id with a different body is refused as an idempotency conflict, and no second delivery exists', async () => {
            const p = provider();
            await p.createDispatch(validRequest());
            const outcome = await p.createDispatch(validRequest({ itemCount: 5 }));
            expect(outcome).toEqual({ kind: 'REFUSED', code: 'IDEMPOTENCY_CONFLICT' });
            expect(fake.distinctDispatches).toBe(1);
        });

        it('the answer is lost after the provider accepted: reported as retryable, and the retry yields one delivery', async () => {
            const p = provider();
            fake.dropAfterAccept = 1;
            const lost = await p.createDispatch(validRequest());
            expect(lost).toEqual({ kind: 'RETRYABLE_FAILURE', reason: 'NETWORK' });
            expect(fake.distinctDispatches).toBe(1); // accepted, although the caller could not know
            const retry = await p.createDispatch(validRequest());
            expect(retry.kind).toBe('RECEIVED');
            expect(retry.kind === 'RECEIVED' && retry.receipt.duplicate).toBe(true);
            expect(fake.distinctDispatches).toBe(1);
        });

        it('a timeout while the provider still accepts: reported as retryable, and the retry yields one delivery', async () => {
            fake.mode = 'slow';
            fake.slowMs = 400;
            const timedOut = await provider({ requestTimeoutMs: 100 }).createDispatch(validRequest());
            expect(timedOut).toEqual({ kind: 'RETRYABLE_FAILURE', reason: 'TIMEOUT' });
            await new Promise(r => setTimeout(r, 600)); // the server finishes the request the caller gave up on
            expect(fake.distinctDispatches).toBe(1);
            fake.mode = 'ok';
            const retry = await provider().createDispatch(validRequest());
            expect(retry.kind === 'RECEIVED' && retry.receipt.duplicate).toBe(true);
            expect(fake.distinctDispatches).toBe(1);
        });

        it('a caller-supplied abort is reported as retryable', async () => {
            fake.mode = 'slow';
            fake.slowMs = 400;
            const controller = new AbortController();
            setTimeout(() => controller.abort(), 50);
            const outcome = await provider().createDispatch(validRequest(), { signal: controller.signal });
            expect(outcome.kind).toBe('RETRYABLE_FAILURE');
            await new Promise(r => setTimeout(r, 500));
        });
    });

    describe('refusals and retryable failures', () => {
        it('maps a verified provider refusal to its code', async () => {
            fake.mode = 'out-of-range';
            expect(await provider().createDispatch(validRequest())).toEqual({ kind: 'REFUSED', code: 'OUT_OF_RANGE' });
            expect(fake.distinctDispatches).toBe(0);
        });

        it('treats a rejection it cannot verify as unverified, never as the stated reason', async () => {
            fake.mode = 'unsigned-rejection';
            expect(await provider().createDispatch(validRequest())).toEqual({ kind: 'REFUSED', code: 'UNVERIFIED_REJECTION' });
        });

        it('does not believe a signed refusal that carries no request id: the stated reason is dropped', async () => {
            fake.mode = 'refusal-no-id';
            expect(await provider().createDispatch(validRequest())).toEqual({ kind: 'REFUSED', code: 'UNVERIFIED_REJECTION' });
        });

        it('treats a signed refusal for a different request as an untrusted answer, never as this request\'s refusal', async () => {
            fake.mode = 'refusal-wrong-id';
            expect(await provider().createDispatch(validRequest())).toEqual({ kind: 'UNTRUSTED_RESPONSE', reason: 'ID_MISMATCH' });
        });

        it('treats 503 as retryable', async () => {
            fake.mode = 'unavailable';
            expect(await provider().createDispatch(validRequest())).toEqual({ kind: 'RETRYABLE_FAILURE', reason: 'HTTP_5XX' });
        });

        it('treats 429 as retryable', async () => {
            fake.mode = 'rate-limited';
            expect(await provider().createDispatch(validRequest())).toEqual({ kind: 'RETRYABLE_FAILURE', reason: 'RATE_LIMITED' });
        });

        it('treats a refused connection as retryable', async () => {
            const dead = new FakeDriverServer(TEST_KEY_ID, [TEST_SECRET]);
            await dead.start();
            const url = dead.baseUrl;
            await dead.stop();
            expect(await provider({ baseUrl: url }).createDispatch(validRequest())).toEqual({ kind: 'RETRYABLE_FAILURE', reason: 'NETWORK' });
        });

        it('a request that fails the contract is never sent', async () => {
            const outcome = await provider().createDispatch(validRequest({ itemCount: 0 }));
            expect(outcome.kind).toBe('INVALID_REQUEST');
            expect(fake.calls).toHaveLength(0);
            const missingCoordinates = validRequest();
            (missingCoordinates.drop as { coordSource: string }).coordSource = 'MISSING';
            expect((await provider().createDispatch(missingCoordinates)).kind).toBe('INVALID_REQUEST');
            expect(fake.calls).toHaveLength(0);
        });
    });

    describe('answers that cannot be trusted (not retryable)', () => {
        it.each([
            ['unsigned', 'MISSING_SIGNATURE'],
            ['bad-signature', 'BAD_SIGNATURE'],
            ['stale-timestamp', 'STALE_TIMESTAMP'],
            ['garbage', 'MALFORMED_RESPONSE'],
            ['wrong-id', 'ID_MISMATCH'],
            ['redirect', 'REDIRECT_REFUSED'],
        ] as const)('%s answer gives %s', async (mode, reason) => {
            fake.mode = mode;
            expect(await provider({ requestTimeoutMs: 2000 }).createDispatch(validRequest())).toEqual({ kind: 'UNTRUSTED_RESPONSE', reason });
        });

        it('refuses an oversized answer by streamed length', async () => {
            fake.mode = 'huge';
            expect(await provider({ maxResponseBytes: 1024 }).createDispatch(validRequest())).toEqual({ kind: 'UNTRUSTED_RESPONSE', reason: 'RESPONSE_TOO_LARGE' });
        });

        it('refuses an answer that declares an oversized content-length, without reading it', async () => {
            const declaring = createServer((_req, res) => {
                res.writeHead(200, { 'content-length': '10000000', 'content-type': 'application/json' });
                res.write('{');
            });
            await new Promise<void>(r => declaring.listen(0, '127.0.0.1', r));
            try {
                const url = `http://127.0.0.1:${(declaring.address() as AddressInfo).port}`;
                expect(await provider({ baseUrl: url, maxResponseBytes: 1024 }).createDispatch(validRequest())).toEqual({ kind: 'UNTRUSTED_RESPONSE', reason: 'RESPONSE_TOO_LARGE' });
            } finally {
                declaring.closeAllConnections();
                await new Promise<void>(r => declaring.close(() => r()));
            }
        });

        it('does not follow a redirect', async () => {
            fake.mode = 'redirect';
            await provider().createDispatch(validRequest());
            expect(fake.calls.filter(c => c.outcome === 'redirect')).toHaveLength(1);
            expect(fake.calls).toHaveLength(1);
        });
    });

    describe('key rotation', () => {
        it('verifies an answer signed with the previous secret when it is configured, and not otherwise', async () => {
            const rotating = new FakeDriverServer(TEST_KEY_ID, [TEST_PREVIOUS_SECRET, TEST_SECRET]); // signs answers with the old secret
            await rotating.start();
            try {
                const withPrevious = await new LocalHubProvider({
                    baseUrl: rotating.baseUrl,
                    keyId: TEST_KEY_ID,
                    signingSecret: TEST_SECRET,
                    previousSigningSecret: TEST_PREVIOUS_SECRET,
                    allowInsecureHttp: true,
                }).createDispatch(validRequest());
                expect(withPrevious.kind).toBe('RECEIVED');
                const without = await new LocalHubProvider({ baseUrl: rotating.baseUrl, keyId: TEST_KEY_ID, signingSecret: TEST_SECRET, allowInsecureHttp: true }).createDispatch(
                    validRequest({ dispatchRequestId: 'dr_fedcba9876543210' }),
                );
                expect(without).toEqual({ kind: 'UNTRUSTED_RESPONSE', reason: 'BAD_SIGNATURE' });
            } finally {
                await rotating.stop();
            }
        });
    });

    describe('the fake enforces what a real provider must (so the client is proved against a real boundary)', () => {
        const post = async (headers: Record<string, string>, body: string) =>
            fetch(`${fake.baseUrl}${LOCAL_HUB_CREATE_PATH}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
        const now = () => Math.floor(Date.now() / 1000);
        const body = () => JSON.stringify(validRequest());
        const signed = (over: { secret?: string; ts?: number; body?: string } = {}) => {
            const ts = over.ts ?? now();
            return {
                'x-key-id': TEST_KEY_ID,
                [TIMESTAMP_HEADER]: String(ts),
                [SIGNATURE_HEADER]: signPayload({ secret: over.secret ?? TEST_SECRET, timestampSeconds: ts, rawBody: over.body ?? body() }),
                'idempotency-key': 'dr_0123456789abcdef',
            };
        };

        it('accepts a correctly signed request (control)', async () => {
            expect((await post(signed(), body())).status).toBe(201);
        });

        it('rejects a tampered body, a wrong secret, a stale timestamp, an unknown key id and a missing signature', async () => {
            expect((await post(signed(), body().replace('"itemCount":2', '"itemCount":3'))).status).toBe(401);
            expect((await post(signed({ secret: 'some-other-secret-0123456789abcdef-xyz-1' }), body())).status).toBe(401);
            expect((await post(signed({ ts: now() - 3600 }), body())).status).toBe(401);
            expect((await post({ ...signed(), 'x-key-id': 'someone-else' }, body())).status).toBe(401);
            const { [SIGNATURE_HEADER]: _drop, ...unsigned } = signed();
            expect((await post(unsigned, body())).status).toBe(401);
            expect(fake.distinctDispatches).toBe(0);
        });

        it('rejects an Idempotency-Key header that differs from the body id', async () => {
            expect((await post({ ...signed(), 'idempotency-key': 'dr_other_request_id' }, body())).status).toBe(422);
            expect(fake.distinctDispatches).toBe(0);
        });
    });

    describe('what the client sends and reveals', () => {
        let capture: Server;
        let captured: { headers: IncomingHttpHeaders; body: string } | undefined;
        beforeAll(async () => {
            capture = createServer((req, res) => {
                const chunks: Buffer[] = [];
                req.on('data', c => chunks.push(c));
                req.on('end', () => {
                    captured = { headers: req.headers, body: Buffer.concat(chunks).toString('utf8') };
                    res.writeHead(500);
                    res.end();
                });
            });
            await new Promise<void>(r => capture.listen(0, '127.0.0.1', r));
        });
        afterAll(() => new Promise<void>(r => capture.close(() => r())));

        it('never puts a property outside the contract on the wire, at any level', async () => {
            const url = `http://127.0.0.1:${(capture.address() as AddressInfo).port}`;
            const input = validRequest() as unknown as Record<string, any>;
            input.customerEmail = 'x@example.invalid';
            input.pickup.landlineNote = 'extra';
            input.drop.aadhaar = 'extra';
            captured = undefined;
            await provider({ baseUrl: url }).createDispatch(input as any);
            expect(captured).toBeDefined();
            for (const stray of ['customerEmail', 'landlineNote', 'aadhaar', 'x@example.invalid']) expect(captured!.body).not.toContain(stray);
            expect(JSON.parse(captured!.body)).toEqual(validRequest());
        });

        it('sends one signed JSON POST that carries the key id and idempotency key, and never the secret', async () => {
            const url = `http://127.0.0.1:${(capture.address() as AddressInfo).port}`;
            await provider({ baseUrl: url }).createDispatch(validRequest());
            expect(captured).toBeDefined();
            const { headers, body } = captured!;
            expect(headers['content-type']).toBe('application/json');
            expect(headers['x-key-id']).toBe(TEST_KEY_ID);
            expect(headers['idempotency-key']).toBe('dr_0123456789abcdef');
            expect(headers['x-signature']).toBe(signPayload({ secret: TEST_SECRET, timestampSeconds: Number(headers['x-timestamp']), rawBody: body }));
            expect(JSON.stringify(headers) + body).not.toContain(TEST_SECRET);
            expect(JSON.stringify(headers) + body).not.toContain(TEST_PREVIOUS_SECRET);
            expect(JSON.parse(body).dispatchRequestId).toBe('dr_0123456789abcdef');
        });

        it('no outcome contains the URL, a secret or personal data', async () => {
            const outcomes = [];
            for (const mode of ['ok', 'out-of-range', 'unavailable', 'garbage', 'bad-signature', 'wrong-id'] as const) {
                fake.reset();
                fake.mode = mode;
                outcomes.push(await provider().createDispatch(validRequest()));
            }
            outcomes.push(await provider().createDispatch(validRequest({ itemCount: 0 })));
            const text = JSON.stringify(outcomes);
            for (const forbidden of [fake.baseUrl, '127.0.0.1', TEST_SECRET, TEST_PREVIOUS_SECRET, 'Test Buyer', 'Test Seller', '+910000000002', '2 Sample Road']) {
                expect(text).not.toContain(forbidden);
            }
        });
    });

    describe('construction', () => {
        it('refuses plain http unless allowed, a missing or short secret, and a bad key id, without echoing them', () => {
            const base = { baseUrl: 'https://driver.example.test', keyId: TEST_KEY_ID, signingSecret: TEST_SECRET };
            expect(() => new LocalHubProvider(base)).not.toThrow();
            expect(() => new LocalHubProvider({ ...base, baseUrl: 'http://driver.example.test' })).toThrow(/https/);
            expect(() => new LocalHubProvider({ ...base, signingSecret: '' })).toThrow(/at least/);
            expect(() => new LocalHubProvider({ ...base, signingSecret: 'SHORT-SENTINEL' })).toThrow(/at least/);
            expect(() => new LocalHubProvider({ ...base, previousSigningSecret: 'short' })).toThrow(/previous/);
            expect(() => new LocalHubProvider({ ...base, keyId: 'bad key!' })).toThrow(/key id/);
            try {
                new LocalHubProvider({ ...base, signingSecret: 'SHORT-SENTINEL' });
            } catch (e) {
                expect((e as Error).message).not.toContain('SHORT-SENTINEL');
            }
        });
    });
});

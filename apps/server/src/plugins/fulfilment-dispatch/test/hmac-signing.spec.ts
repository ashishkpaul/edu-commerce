import { createHmac } from 'crypto';
import { describe, expect, it } from 'vitest';

import {
    assertUsableSigningSecret,
    MIN_SIGNING_SECRET_LENGTH,
    signPayload,
    verifySignature,
} from '../signing/hmac-signing';
import { TEST_PREVIOUS_SECRET, TEST_SECRET } from './dispatch-fixtures';

const NOW = 1_700_000_000;
const BODY = '{"a":1}';
const sign = (over: Partial<Parameters<typeof signPayload>[0]> = {}) => signPayload({ secret: TEST_SECRET, timestampSeconds: NOW, rawBody: BODY, ...over });
const verify = (over: Partial<Parameters<typeof verifySignature>[0]> = {}) =>
    verifySignature({ secrets: [TEST_SECRET], timestampHeader: String(NOW), signatureHeader: sign(), rawBody: BODY, nowSeconds: NOW, ...over });

describe('HMAC signing (provisional scheme v1)', () => {
    it('matches an independently computed known answer', () => {
        // Computed outside this code base with Node crypto: HMAC-SHA256(secret, "1700000000." + body), lowercase hex.
        expect(sign()).toBe('v1=6d994067ce2ccaeebf243fe874d13ac5b374f91ecad61c1f5be160ddc25c1418');
        expect(sign()).toBe(`v1=${createHmac('sha256', TEST_SECRET).update(`${NOW}.${BODY}`).digest('hex')}`);
    });

    it('signs the same bytes whether given as a string or a Buffer', () => {
        expect(sign({ rawBody: Buffer.from(BODY, 'utf8') })).toBe(sign());
    });

    it('verifies a correct signature and reports which secret matched', () => {
        expect(verify()).toEqual({ ok: true, secretIndex: 0 });
    });

    it('accepts the previous secret during rotation, and says it was the second one', () => {
        const signed = sign({ secret: TEST_PREVIOUS_SECRET });
        expect(verify({ secrets: [TEST_SECRET, TEST_PREVIOUS_SECRET], signatureHeader: signed })).toEqual({ ok: true, secretIndex: 1 });
        expect(verify({ secrets: [TEST_SECRET], signatureHeader: signed })).toEqual({ ok: false, reason: 'SIGNATURE_MISMATCH' });
    });

    it('rejects a tampered body, a tampered timestamp and a wrong secret', () => {
        expect(verify({ rawBody: '{"a":2}' })).toEqual({ ok: false, reason: 'SIGNATURE_MISMATCH' });
        expect(verify({ timestampHeader: String(NOW + 1) })).toEqual({ ok: false, reason: 'SIGNATURE_MISMATCH' });
        expect(verify({ secrets: [TEST_PREVIOUS_SECRET] })).toEqual({ ok: false, reason: 'SIGNATURE_MISMATCH' });
    });

    it('rejects a timestamp outside the window in either direction, and accepts the edge', () => {
        expect(verify({ nowSeconds: NOW + 301 })).toEqual({ ok: false, reason: 'STALE_TIMESTAMP' });
        expect(verify({ nowSeconds: NOW - 301 })).toEqual({ ok: false, reason: 'STALE_TIMESTAMP' });
        expect(verify({ nowSeconds: NOW + 300 }).ok).toBe(true);
        expect(verify({ nowSeconds: NOW + 61, toleranceSeconds: 60 })).toEqual({ ok: false, reason: 'STALE_TIMESTAMP' });
    });

    it.each([
        ['missing signature', { signatureHeader: undefined }, 'MISSING_HEADER'],
        ['missing timestamp', { timestampHeader: null }, 'MISSING_HEADER'],
        ['timestamp with letters', { timestampHeader: '17000000zz' }, 'BAD_TIMESTAMP'],
        ['short timestamp', { timestampHeader: '123' }, 'BAD_TIMESTAMP'],
        ['negative timestamp', { timestampHeader: '-170000000' }, 'BAD_TIMESTAMP'],
        ['no version prefix', { signatureHeader: sign().slice(3) }, 'BAD_SIGNATURE_FORMAT'],
        ['upper-case hex', { signatureHeader: sign().toUpperCase().replace('V1=', 'v1=') }, 'BAD_SIGNATURE_FORMAT'],
        ['short hex', { signatureHeader: 'v1=abcd' }, 'BAD_SIGNATURE_FORMAT'],
        ['non-hex', { signatureHeader: `v1=${'z'.repeat(64)}` }, 'BAD_SIGNATURE_FORMAT'],
    ])('returns a result, not an exception, for %s', (_label, over, reason) => {
        expect(verify(over as never)).toEqual({ ok: false, reason });
    });

    it('refuses to verify with no usable secret, never with an empty or short one', () => {
        expect(verify({ secrets: [] })).toEqual({ ok: false, reason: 'NO_SECRET' });
        expect(verify({ secrets: [''] })).toEqual({ ok: false, reason: 'NO_SECRET' });
        expect(verify({ secrets: ['short'] })).toEqual({ ok: false, reason: 'NO_SECRET' });
    });

    it('refuses to sign with a missing or short secret and never echoes it', () => {
        for (const bad of ['', 'short', 'x'.repeat(MIN_SIGNING_SECRET_LENGTH - 1), undefined, 5]) {
            let message = '';
            try {
                assertUsableSigningSecret(bad);
            } catch (e) {
                message = (e as Error).message;
            }
            expect(message).toContain(`at least ${MIN_SIGNING_SECRET_LENGTH}`);
            if (typeof bad === 'string' && bad.length > 0) expect(message).not.toContain(bad);
        }
        expect(() => signPayload({ secret: 'short', timestampSeconds: NOW, rawBody: BODY })).toThrow();
    });

    it('refuses a timestamp that is not a ten-digit Unix time', () => {
        expect(() => sign({ timestampSeconds: 1.5 })).toThrow();
        expect(() => sign({ timestampSeconds: 123 })).toThrow();
    });
});

import { describe, expect, it } from 'vitest';

import { resolveBigBlueButtonOptions } from '../bigbluebutton.options';
import { normaliseBbbApiUrl } from '../bbb-server-url';
import { BbbSecretCipherService } from '../services/bbb-secret-cipher.service';

const KEY = 'k'.repeat(40);
const OTHER_KEY = 'o'.repeat(40);
const cipher = (key?: string, previous?: string) =>
    new BbbSecretCipherService(
        resolveBigBlueButtonOptions({ serverSecretEncryptionKey: key, previousServerSecretEncryptionKey: previous }),
    );

describe('BbbSecretCipherService (PLUGIN-ROADMAP B12)', () => {
    it('round-trips a secret and never stores it in the clear', () => {
        const c = cipher(KEY);
        const secret = 'bbb-shared-secret-1234567890';
        const stored = c.encrypt(secret);
        expect(stored.startsWith('v1:')).toBe(true);
        expect(stored).not.toContain(secret);
        expect(c.decrypt(stored)).toEqual({ plaintext: secret, usedPreviousKey: false });
    });

    it('uses a fresh salt and IV each time, so the same secret never encrypts the same way twice', () => {
        const c = cipher(KEY);
        expect(c.encrypt('same-secret-value-12345')).not.toBe(c.encrypt('same-secret-value-12345'));
    });

    it('rejects a tampered value without leaking anything', () => {
        const c = cipher(KEY);
        const stored = c.encrypt('bbb-shared-secret-1234567890');
        const raw = Buffer.from(stored.slice(3), 'base64');
        raw[raw.length - 1] ^= 0x01;
        const tampered = `v1:${raw.toString('base64')}`;
        expect(() => c.decrypt(tampered)).toThrow('Unable to decrypt the stored BigBlueButton server secret.');
    });

    it('cannot decrypt with a different key, and the error names no key or secret', () => {
        const stored = cipher(KEY).encrypt('bbb-shared-secret-1234567890');
        try {
            cipher(OTHER_KEY).decrypt(stored);
            throw new Error('should not decrypt');
        } catch (error) {
            const message = (error as Error).message;
            expect(message).toBe('Unable to decrypt the stored BigBlueButton server secret.');
            expect(message).not.toContain(KEY);
            expect(message).not.toContain('bbb-shared-secret');
        }
    });

    it('reads a value written with the previous key after a rotation and flags it for re-encryption', () => {
        const old = cipher(OTHER_KEY).encrypt('bbb-shared-secret-1234567890');
        const rotated = cipher(KEY, OTHER_KEY);
        expect(rotated.decrypt(old)).toEqual({ plaintext: 'bbb-shared-secret-1234567890', usedPreviousKey: true });
        expect(rotated.needsReEncryption(old)).toBe(true);
        expect(rotated.needsReEncryption(rotated.encrypt('bbb-shared-secret-1234567890'))).toBe(false);
    });

    it('refuses to encrypt or decrypt without a key of at least 32 characters', () => {
        expect(cipher(undefined).isConfigured()).toBe(false);
        expect(cipher('short').isConfigured()).toBe(false);
        expect(() => cipher(undefined).encrypt('bbb-shared-secret-1234567890')).toThrow('BBB_SERVER_SECRET_ENCRYPTION_KEY');
        expect(() => cipher('short').decrypt('v1:AAAA')).toThrow('BBB_SERVER_SECRET_ENCRYPTION_KEY');
        expect(cipher(KEY).isConfigured()).toBe(true);
    });

    it('rejects garbage and truncated input', () => {
        const c = cipher(KEY);
        expect(() => c.decrypt('v1:not-base64-at-all')).toThrow('Unable to decrypt');
        expect(() => c.decrypt('v1:')).toThrow('Unable to decrypt');
    });
});

describe('normaliseBbbApiUrl', () => {
    const rules = { allowInsecure: false };

    it('accepts an https URL and removes the trailing slash', () => {
        expect(normaliseBbbApiUrl('https://bbb.example.com/bigbluebutton/api/', rules)).toEqual({
            url: 'https://bbb.example.com/bigbluebutton/api',
        });
        expect(normaliseBbbApiUrl('  https://bbb.example.com:8443/bigbluebutton/api  ', rules)).toEqual({
            url: 'https://bbb.example.com:8443/bigbluebutton/api',
        });
    });

    it('rejects plain http unless development allows it', () => {
        expect(normaliseBbbApiUrl('http://localhost:8090/bigbluebutton/api', rules)).toEqual({
            error: 'The BigBlueButton API URL must use https.',
        });
        expect(normaliseBbbApiUrl('http://localhost:8090/bigbluebutton/api', { allowInsecure: true })).toEqual({
            url: 'http://localhost:8090/bigbluebutton/api',
        });
    });

    it('rejects other schemes, credentials, query strings and fragments', () => {
        for (const bad of [
            'ftp://bbb.example.com/api',
            'javascript:alert(1)',
            'https://user:pass@bbb.example.com/bigbluebutton/api',
            'https://bbb.example.com/bigbluebutton/api?checksum=abc',
            'https://bbb.example.com/bigbluebutton/api#frag',
            'not a url',
            '',
            `https://bbb.example.com/${'a'.repeat(600)}`,
        ]) {
            expect('error' in normaliseBbbApiUrl(bad, { allowInsecure: true }), bad.slice(0, 40)).toBe(true);
        }
    });
});
